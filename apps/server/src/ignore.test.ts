// @ts-nocheck -- throwaway e2e proof
import * as FS from "node:fs"; import * as P from "node:path"; import { DatabaseSync } from "node:sqlite"; import { it } from "vite-plus/test";
import { out, sleep } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts"; import * as K from "./e2eKit.ts"; import * as O from "./e2eOai.ts"; import * as W from "./e2eWs.ts";
const L = K.LABEL;
// Sits between T3 Code and the real codex.exe. It only turns the answer to one turn/start into an error, 3 s later, and can drop turn/interrupt.
const PROXY = `import CP from "node:child_process"; import FS from "node:fs"; import RL from "node:readline"; import P from "node:path";
const dir = process.env.E2E_DIR, log = (o) => FS.appendFileSync(P.join(dir, "proxy.log"), JSON.stringify({ t: Date.now(), ...o }) + "\\n"), mode = () => { try { return FS.readFileSync(P.join(dir, "mode"), "utf8").trim(); } catch { return ""; } };
const c = CP.spawn(process.env.E2E_CODEX, process.argv.slice(2), { stdio: ["pipe", "pipe", "inherit"] }), bad = new Set();
if (!process.argv.includes("app-server")) { process.stdin.pipe(c.stdin); c.stdout.pipe(process.stdout); }
else {
  RL.createInterface({ input: process.stdin }).on("line", (l) => { let m = {}; try { m = JSON.parse(l); } catch {}
    if (m.method === "turn/start" && l.includes("Rename the notes")) { bad.add(m.id); log({ e: "turn/start" }); }
    if (m.method === "turn/interrupt") { log({ e: "turn/interrupt", dropped: mode() === "drop" }); if (mode() === "drop") return; if (mode() === "slow") { setTimeout(() => { log({ e: "interrupt passed on" }); c.stdin.write(l + "\\n"); }, 20000); return; } }
    c.stdin.write(l + "\\n"); }).on("close", () => c.stdin.end());
  RL.createInterface({ input: c.stdout }).on("line", (l) => { let m = {}; try { m = JSON.parse(l); } catch {}
    if (m.method === "turn/started" || m.method === "turn/completed") log({ e: m.method, status: m.params?.turn?.status });
    if (m.method === undefined && bad.has(m.id)) { bad.delete(m.id); setTimeout(() => { log({ e: "error sent" }); process.stdout.write(JSON.stringify({ id: m.id, error: { code: -32603, message: "the turn could not be started" } }) + "\\n"); }, 3000); return; }
    process.stdout.write(l + "\\n"); });
}
c.on("exit", (x) => process.exit(x ?? 1)); process.on("exit", () => c.kill());`;
it("a turn that fails to start is stopped", async () => {
  D.os(); const [exe] = await Promise.all([K.codexExe(), Promise.resolve().then(() => D.build(L))]);
  const root = K.tmp("fst"), stub = P.join(root, "stub"); FS.mkdirSync(stub); FS.writeFileSync(P.join(stub, "proxy.mjs"), PROXY);
  FS.writeFileSync(P.join(stub, "c.cs"), `using System; using System.Diagnostics; class C { static string Q(string a) { return "\\"" + a.Replace("\\\\\\"", "\\\\\\\\\\"").Replace("\\"", "\\\\\\"") + "\\""; } static int Main(string[] a) { var s = "\\"${P.join(stub, "proxy.mjs").replaceAll("\\", "\\\\")}\\""; foreach (var x in a) s += " " + Q(x); var p = Process.Start(new ProcessStartInfo(@"${process.execPath}", s) { UseShellExecute = false }); p.WaitForExit(); return p.ExitCode; } }`);
  const front = P.join(stub, "codex.exe"); D.sh("C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe", ["/nologo", `/out:${front}`, P.join(stub, "c.cs")]);
  let k = 0; const api = await O.oai({ shell: (last) => (/Rename the notes/.test(last) && k < 90 ? `Add-Content -Path notes.log -Value "note ${++k}"; Start-Sleep -Milliseconds 700` : null) });
  const ch = api.home(root, "model-a"), inst = { providerInstances: O.codexInst(front, ch, ["model-a"]) }, env = { OPENAI_API_KEY: "placeholder", CODEX_HOME: ch, E2E_DIR: stub, E2E_CODEX: exe };
  let a = await D.launch(root, inst, env); const page = () => a.page;
  const log = () => (FS.existsSync(P.join(stub, "proxy.log")) ? FS.readFileSync(P.join(stub, "proxy.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
  const rows = (id) => { const f = P.join(a.home, "userdata", "statev2.sqlite"); const db = new DatabaseSync(f, { readOnly: true }); try { return JSON.stringify({ turns: db.prepare("SELECT ordinal, status FROM orchestration_v2_projection_provider_turns WHERE thread_id = ? ORDER BY started_at").all(id), runs: db.prepare("SELECT status FROM orchestration_v2_projection_runs WHERE thread_id = ?").all(id).map((r) => r.status) }); } finally { db.close(); } };
  const fail = async (tag, dir) => { k = 0; const from = log().length, notes = () => { try { return FS.readFileSync(P.join(dir, "notes.log"), "utf8").trim().split("\n").length; } catch { return 0; } };
    const id = await K.start(a.home, dir, `Rename the notes in this folder. (${tag})`, "codex", "model-a"); await a.go(`#/${a.environmentId}/${id}`);
    const err = await K.until(() => log().slice(from).find((x) => x.e === "error sent"), 60_000, "start error"); await sleep(2500); const n1 = notes(); await sleep(8000); const n2 = notes();
    out(`${L} ${tag}: notes ${n1} then ${n2} after 8 s; since the error ${JSON.stringify(log().slice(from).map((x) => `${x.e}${x.status ? ` ${x.status}` : ""}${x.dropped ? " (dropped)" : ""} ${x.t - err.t} ms`))}; rows ${rows(id)}`); return { id, notes, from, err }; };
  try {
    const dirs = Object.fromEntries(["slow", "kill", "undo"].map((n) => [n, K.repo(P.join(root, n))])); for (const d of Object.values(dirs)) K.must(a.home, ["project", "add", d]); await a.onboarded(); await K.size(a); const mode = (m) => FS.writeFileSync(P.join(stub, "mode"), m);
    const reopen = async () => { await a.close(); await sleep(1500); mode(""); a = await D.launch(root, inst, env); await K.size(a); await sleep(5000); };
    await K.part(page(), "ignored", async () => { mode("drop"); const f = await fail("every stop ignored", dirs.slow); await K.say(page(), "Say hello while it runs"); const t0 = Date.now(), shown = await K.until(async () => /turn recovery failed/i.test(await K.text(page())), 90_000); out(`${L} RESULT recovery error on screen: ${shown ? `${Date.now() - t0} ms after sending` : "not within 90 s"}`); await sleep(1500); const started = log().slice(f.from).filter((x) => x.e === "turn/started").length; out(`${L} RESULT second message while the first agent ignores the stop: turns started ${started}, model got it ${api.reqs.some((r) => r.last.includes("Say hello while it runs"))}, rows ${rows(f.id)}, ${JSON.stringify(log().slice(f.from).map((x) => `${x.e}${x.dropped ? " dropped" : ""} ${x.status ?? ""} ${x.t - f.err.t} ms`))} screen ${await K.tail(page(), 420)}`); await K.shot(page(), "ignored"); await reopen(); out(`${L} RESULT ignored stop, after the restart: rows ${rows(f.id)}`); await a.go(`#/${a.environmentId}/${f.id}`); await K.say(page(), "Say hello after restart"); await K.until(() => api.reqs.some((r) => r.last.includes("Say hello after restart")), 30_000); await sleep(4000); out(`${L} RESULT ignored stop, message after the restart: rows ${rows(f.id)} screen ${await K.tail(page(), 200)}`); await K.shot(page(), "after-restart"); });
  } finally { await a.close(); api.close(); }
}, 900_000);
