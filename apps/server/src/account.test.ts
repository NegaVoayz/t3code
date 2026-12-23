// @ts-nocheck -- throwaway e2e proof
import * as CP from "node:child_process"; import * as FS from "node:fs"; import * as P from "node:path"; import { it } from "vite-plus/test";
import { out, sleep } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts"; import * as K from "./e2eKit.ts"; import * as M from "./e2eMore.ts"; import * as O from "./e2eOai.ts"; import * as W from "./e2eWs.ts";
const L = K.LABEL;
it("Codex account changes while a turn runs", async () => {
  D.os();
  const [exe] = await Promise.all([K.codexExe(), Promise.resolve().then(() => D.build(L))]); const root = K.tmp("acct");
  const api = await O.oai({ shell: (last, input) => { if (!/Long turn/.test(last)) return null; const from = input.findLastIndex((x) => x.role === "user"); return input.slice(from).filter((x) => x.type === "function_call_output").length < 3 ? "sleep 6" : null; } });
  const ch = api.home(root, "model-a"), a = await D.launch(root, { providerInstances: O.codexInst(exe, ch, ["model-a"]) }), { page } = a;
  const codex = (args, input) => { const r = CP.spawnSync(exe, args, { input, encoding: "utf8", env: D.cleanEnv({ CODEX_HOME: ch }), timeout: 60_000 }); out(`${L} terminal: codex ${args.join(" ")} -> ${r.status}`); };
  const runs = (id) => W.recs(a.home, "runs", id).sort((x, y) => (x.ordinal ?? 0) - (y.ordinal ?? 0)).map((r) => r.status);
  const errs = (id) => W.recs(a.home, "turn_items", id).filter((x) => x.failure || x.type === "error").map((x) => (x.failure?.message ?? x.message ?? "").slice(0, 120));
  const keys = (m) => api.reqs.filter((r) => r.agent && r.last.includes(m)).map((r) => r.key.replace("sk-made-up-", "")).join(" ");
  const done = (id, n, ms) => K.until(() => { const r = runs(id); return r.length >= n && !/running|starting|queued|pending|waiting/.test(r[n - 1]); }, ms);
  const during = async (n, change) => { const msg = `Long turn ${n}`, proj = K.repo(P.join(root, n)); K.must(a.home, ["project", "add", proj]); const id = await K.start(a.home, proj, msg, "codex", "model-a", "--title", msg); await a.go(`#/${a.environmentId}/${id}`); await K.until(() => api.reqs.some((r) => r.agent && r.last.includes(msg)), 60_000, "first request"); await sleep(2000); const t = Date.now(); await change(id); const t1 = Date.now(); const ok = await done(id, 1, 70_000);
    out(`${L} RESULT ${n}: run ${runs(id)[0]} ${ok ? `${Date.now() - t1} ms after the change was done, ${Date.now() - t} ms after it began` : "never ended"}; keys during the turn [${keys(msg)}]; errors ${JSON.stringify(errs(id))}`); await a.go(`#/${a.environmentId}/${id}`); await sleep(1500); await K.shot(page, n); return id; };
  const next = async (id, n) => { await sleep(4000); const r = await M.cliAsync(a.home, ["thread", "send", id, `Say hello ${n}`]); await done(id, 2, 45_000); out(`${L} RESULT ${n}, next message: sent ${r.code}, run ${runs(id)[1]}, key [${keys(`Say hello ${n}`)}]; errors ${JSON.stringify(errs(id))}`); };
  const ui = async (key) => { await a.go("#/settings/providers?instanceId=codex"); await sleep(2500); await page.getByRole("combobox", { name: "Sign-in method" }).filter({ visible: true }).first().click(); await page.getByRole("option", { name: "API key" }).click(); await page.getByRole("button", { name: "Change account" }).filter({ visible: true }).first().click(); const f = page.getByLabel("OpenAI API key").filter({ visible: true }).first(); await f.waitFor({ timeout: 20_000 }); await f.fill(key); await f.press("Enter"); await K.until(() => FS.readFileSync(P.join(ch, "auth.json"), "utf8").includes(key), 20_000, "key saved"); };
  try {
    await a.onboarded(); await K.size(a, 1300, 850); await sleep(3000);
    await K.part(page, "settings", async () => next(await during("settings key change", () => ui("sk-made-up-b")), "settings key change"));
    await K.part(page, "login", async () => next(await during("terminal login", () => codex(["login", "--with-api-key"], "sk-made-up-c\n")), "terminal login"));
    await K.part(page, "queued", async () => { const ws = await W.connect(a.home, a.state().origin); try { for (const n of [1, 2]) { const key = `sk-made-up-q${n}`; let sent = 0; const id = await during(`queued ${n}`, async (id) => { await ui(key); await ws.call("orchestration.dispatchCommand", { type: "message.dispatch", createdBy: "user", creationSource: "web", commandId: W.uid(), threadId: id, messageId: W.uid(), text: `Say queued ${n}`, attachments: [], modelSelection: { instanceId: "codex", model: "model-a" }, dispatchMode: { type: "queue_after_active" } }); sent = Date.now(); out(`${L} queued while run is ${runs(id)[0]}`); }); await done(id, 2, 60_000); out(`${L} RESULT message queued during the turn after a key change ${n}: runs ${runs(id)}, key [${keys(`Say queued ${n}`)}], errors ${JSON.stringify(errs(id))}`); } } finally { ws.close(); } });
    await K.part(page, "logout", async () => { await during("terminal logout", () => codex(["logout"])); codex(["login", "--with-api-key"], "sk-made-up-d\n"); await sleep(6000); });
    await K.part(page, "signout", async () => { const ws = await W.connect(a.home, a.state().origin); try { await during("settings sign-out", () => ws.call("provider.auth.logout", { instanceId: "codex" })); out(`${L} auth.json left after sign-out: ${FS.existsSync(P.join(ch, "auth.json"))}`); } finally { ws.close(); } });
  } finally { await a.close(); api.close(); }
}, 1_800_000);
