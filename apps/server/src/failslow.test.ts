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
    await K.part(page(), "slow", async () => { mode("slow"); const f = await fail("stop answered after 20 s", dirs.slow); await K.shot(page(), "slow-waiting"); await sleep(14_000); const n = f.notes(); await sleep(4000); out(`${L} RESULT slow stop, after it landed: rows ${rows(f.id)}, notes ${n} then ${f.notes()}, ${JSON.stringify(log().slice(f.from).map((x) => `${x.e} ${x.status ?? ""} ${x.t - f.err.t} ms`))}`); mode(""); await K.say(page(), "Say hello slow"); await K.until(() => api.reqs.some((r) => r.last.includes("Say hello slow")), 30_000); await sleep(4000); out(`${L} RESULT slow stop, next message: rows ${rows(f.id)}`); });
    await K.part(page(), "kill", async () => { mode("slow"); const f = await fail("app closed before the stop lands", dirs.kill); out(`${L} before closing: rows ${rows(f.id)}`); await reopen(); out(`${L} RESULT closed while stopping, after the restart: rows ${rows(f.id)}`); await a.go(`#/${a.environmentId}/${f.id}`); await K.say(page(), "Say hello kill"); await K.until(() => api.reqs.some((r) => r.last.includes("Say hello kill")), 30_000); await sleep(4000); out(`${L} RESULT closed while stopping, next message: rows ${rows(f.id)}`); });
    await K.part(page(), "undo", async () => { const id = await K.start(a.home, dirs.undo, "A normal first message", "codex", "model-a"); await K.until(() => /completed/.test(rows(id)), 30_000); await sleep(2000); mode("drop"); k = 0; const from = log().length; const sent = D.deskCli(a.home, ["thread", "send", id, "Rename the notes in this folder. (undo)"]); out(`${L} undo: sent ${sent.status}`); await K.until(() => log().slice(from).find((x) => x.e === "error sent"), 60_000, "start error"); await sleep(5000); out(`${L} undo: after the failure rows ${rows(id)}`);
      const ws = await W.connect(a.home, a.state().origin); try { const cps = W.recs(a.home, "checkpoints", id), c = cps.filter((x) => x.appRunOrdinal === 1).at(-1); out(`${L} undo checkpoints ${JSON.stringify(cps.map((x) => `${x.appRunOrdinal}:${x.status}`))}`); await ws.call("orchestration.dispatchCommand", { type: "checkpoint.rollback", restoreFiles: false, commandId: W.uid(), threadId: id, scopeId: c.scopeId, checkpointId: c.id }).then(() => out(`${L} undo: rewind accepted`), (e) => out(`${L} undo: rewind refused ${String(e).slice(0, 300)}`)); await K.until(() => /rolled_back/.test(rows(id)), 30_000); await sleep(2000); out(`${L} undo: after the rewind rows ${rows(id)}`); } finally { ws.close(); }
      await reopen(); out(`${L} RESULT rewound failed run, after the restart: rows ${rows(id)}`); await a.go(`#/${a.environmentId}/${id}`); await K.shot(page(), "undo-restart"); await K.say(page(), "Say hello undo"); await K.until(() => api.reqs.some((r) => r.last.includes("Say hello undo")), 30_000); await sleep(4000); out(`${L} RESULT rewound failed run, next message: rows ${rows(id)}`); });
  } finally { await a.close(); api.close(); }
}, 900_000);
