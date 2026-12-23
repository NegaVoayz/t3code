// @ts-nocheck -- throwaway e2e proof
import * as CP from "node:child_process"; import * as FS from "node:fs"; import * as P from "node:path"; import { it } from "vite-plus/test";
import { out, sleep, freePort } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts"; import * as K from "./e2eKit.ts"; import * as W from "./e2eWs.ts";
const L = K.LABEL, HAIKU = { instanceId: "claudeAgent", model: "claude-haiku-5-5" };
it("t3 thread show --json on macOS", async () => {
  D.os(); const root = K.tmp("show"), home = P.join(root, "home"), proj = K.repo(P.join(root, "acme")), npmDir = P.join(root, "old"), ctl = P.join(root, "ctl"); FS.mkdirSync(P.join(home, "userdata"), { recursive: true });
  const [exe] = await Promise.all([K.claudeExe(), new Promise((r, no) => CP.spawn("npm", ["install", "--no-audit", "--no-fund", "--prefix", npmDir, "t3@0.0.45"], { stdio: "ignore" }).on("exit", (c) => (c ? no(new Error("npm")) : r()))), (async () => D.build(L))()]);
  const api = await K.api(), env = D.cleanEnv(api.env(root)), t3old = P.join(npmDir, "node_modules/.bin/t3"), settings = { providerInstances: { ...K.claudeSettings(exe), ...D.acp("", ctl) } }; FS.writeFileSync(P.join(home, "userdata", "settings.json"), JSON.stringify({ providerInstances: K.claudeSettings(exe) }));
  // The old version makes the thread itself: real server, real Claude Code CLI on a local stand-in for the API.
  const port = await freePort(); let log = ""; const old = CP.spawn(t3old, ["serve", "--base-dir", home, "--host", "127.0.0.1", "--port", String(port)], { env, cwd: root, detached: true }); old.stdout.on("data", (d) => (log += d)); old.stderr.on("data", (d) => (log += d)); let origin; let oldId = W.uid();
  try {
    if (!(await K.until(async () => { try { origin = JSON.parse(FS.readFileSync(P.join(home, "userdata", "server-runtime.json"), "utf8")).origin; return (await fetch(`${origin}/.well-known/t3/environment`)).ok; } catch { return false; } }, 60_000))) throw new Error("old server does not answer"); out(`${L} old server asked for port ${port}, runs at ${origin}`); out(`${L} old server ${(await (await fetch(`${origin}/.well-known/t3/environment`)).json()).serverVersion}`);
    const p = CP.spawnSync(t3old, ["pair", "--base-dir", home], { encoding: "utf8", env, cwd: root }), ws = await W.connect(home, origin, p.stdout + p.stderr, "/ws"), at = () => new Date().toISOString(), send = (c) => ws.call("orchestration.dispatchCommand", { commandId: W.uid(), createdAt: at(), ...c }), projectId = W.uid();
    await send({ type: "project.create", projectId, title: "acme", workspaceRoot: proj }); await send({ type: "thread.create", threadId: oldId, projectId, title: "Made by 0.0.45", modelSelection: HAIKU, runtimeMode: "full-access", interactionMode: "default", branch: null, worktreePath: null });
    await send({ type: "thread.turn.start", threadId: oldId, message: { messageId: W.uid(), role: "user", text: "typed in the old app", attachments: [] }, modelSelection: HAIKU, runtimeMode: "full-access", interactionMode: "default" });
    await K.until(() => api.reqs.some((x) => /typed in the old app/.test(x.said)), 60_000, "old turn reaches the API"); await sleep(5000); ws.close(); out(`${L} old thread made, API calls ${api.reqs.length}`);
  } catch (e) { out(`${L} OLD STOPPED ${String(e.stack ?? e).slice(0, 900)} log ${log.replace(/[█▀▄ ]{4,}/g, "").replace(/\s+/g, " ").slice(-900)}`); } finally { try { process.kill(-old.pid, "SIGTERM"); } catch {} await sleep(3000); out(`${L} old databases ${FS.readdirSync(P.join(home, "userdata")).filter((f) => /sqlite$/.test(f))}`); }
  const a = await D.launch(root, settings, api.env(root)), { page } = a; const cli = (...x) => D.deskCli(home, x), short = (s) => s?.replace(/([0-9a-f]{8})[0-9a-f-]{20,}/g, "$1").slice(0, 60);
  const both = (name, id) => { const f = P.join(D.server, "src/cli/thread.ts"), keep = FS.readFileSync(f, "utf8"), run = () => ({ json: cli("thread", "show", id, "--json"), two: cli("thread", "show", id, "--messages", "2", "--json"), plain: cli("thread", "show", id) });
    const head = run(); let base; try { FS.writeFileSync(f, FS.readFileSync(P.join(import.meta.dirname, "e2eBaseThread.txt"), "utf8")); base = run(); } finally { FS.writeFileSync(f, keep); }
    const J = (r) => JSON.parse(r.stdout), drop = (o) => ({ ...o, messages: o.messages.map(({ createdBy, creationSource, senderThreadId, ...m }) => m) });
    for (const [n, r] of [["main", base], ["head", head]]) for (const m of J(r.json).messages) out(`${L} ${name} ${n}: ${JSON.stringify({ ...m, runId: undefined, senderThreadId: m.senderThreadId === undefined ? undefined : short(m.senderThreadId), text: m.text.slice(0, 70) }, (k, v) => v)}`);
    out(`${L} ${name}: plain identical ${head.plain.stdout === base.plain.stdout && head.plain.stdout.length > 0} (${head.plain.stdout.length} chars); json same without the new keys ${JSON.stringify(drop(J(head.json))) === JSON.stringify(J(base.json))}, with --messages 2 ${JSON.stringify(drop(J(head.two))) === JSON.stringify(J(base.two))} (${J(head.two).messages.length}); exit ${[head.json, head.two, head.plain].map((r) => r.status)}; main has the keys ${J(base.json).messages.some((m) => "createdBy" in m)}`); return J(head.json); };
  try {
    await a.onboarded(); await K.size(a, 1300, 850);
    await K.part(page, "imported", async () => { await a.go(`#/${a.environmentId}/${oldId}`); await K.until(async () => /typed in the old app/.test(await K.text(page)), 40_000, "imported thread on screen"); await K.shot(page, "imported"); both("imported from 0.0.45", oldId); });
    await K.part(page, "current", async () => {
      const target = await D.thread(home, proj, "hello from the t3 CLI", "Target"); await sleep(3000); const sender = await D.thread(home, proj, "HOLD", "Sender"), call = await D.agentCtl(ctl);
      const r = await call("t3_thread_send", { threadId: target, message: "status update from the sender thread", mode: "queue" }); out(`${L} t3_thread_send ${JSON.stringify(r).slice(0, 250)}`); await call("END"); await sleep(4000);
      await a.go(`#/${a.environmentId}/${target}`); await page.locator('[contenteditable="true"]').first().waitFor(); await K.say(page, "typed in the desktop app by a person"); await sleep(5000); await K.shot(page, "typed");
      const j = both("current thread", target); out(`${L} sender id matches ${j.messages.some((m) => m.senderThreadId === sender)}`); both("sender thread", sender);
    });
  } finally { await a.close(); api.close(); }
}, 900_000);
