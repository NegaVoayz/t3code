// @ts-nocheck -- throwaway e2e proof
import * as FS from "node:fs"; import * as P from "node:path"; import { it } from "vite-plus/test";
import { out, sleep } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts"; import * as K from "./e2eKit.ts"; import * as W from "./e2eWs.ts";
const L = K.LABEL, LOG = "/tmp/tmp-log", flags = ["gap1", "gap2", "go-latest", "go-page2"];
it("a full live buffer in the macOS desktop app", async () => {
  const flag = (f) => FS.writeFileSync(`/tmp/${f}`, ""), clear = () => flags.forEach((f) => FS.rmSync(`/tmp/${f}`, { force: true })); clear(); FS.writeFileSync(LOG, "");
  const log = () => FS.readFileSync(LOG, "utf8"), count = (r) => (log().match(r) ?? []).length;
  D.os(); D.build(L); const root = K.tmp("ovf"), proj = K.repo(P.join(root, "acme")); const a = await D.launch(root, { providerInstances: D.acp(null) }), { page } = a; out(`${L} server file: ${/TMP build \S+/.exec(log())?.[0]}`);
  const t0 = Date.now(), note = (s) => out(`${L} ${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`); const subs = new Map(); let socks = 0;
  await page.routeWebSocket(/.*/, (w) => { const s = w.connectToServer(), n = ++socks; note(`socket #${n}`);
    w.onMessage((m) => { try { for (const x of [JSON.parse(String(m))].flat()) if (x._tag === "Request" && /subscribe(Shell|Thread)$/.test(x.tag)) { subs.set(`${n}:${x.id}`, x.tag.split(".").at(-1)); note(`app subscribes ${x.tag.split(".").at(-1)} on socket #${n} after ${x.payload?.afterSequence ?? "nothing"}`); } } catch {} s.send(m); });
    s.onMessage((m) => { try { for (const x of [JSON.parse(String(m))].flat()) if (x._tag === "Exit" && subs.has(`${n}:${x.requestId}`)) note(`server ends ${subs.get(`${n}:${x.requestId}`)}: ${JSON.stringify(x.exit).slice(0, 200)}`); } catch {} w.send(m); }); });
  try {
    await a.onboarded(); await K.size(a, 1200, 800); K.must(a.home, ["project", "add", proj]); const ws = await W.connect(a.home, a.state().origin);
    const cmd = (p) => ws.call("orchestration.dispatchCommand", { commandId: W.uid(), ...p }), rename = (t, title) => cmd({ type: "thread.metadata.update", threadId: t, title });
    const burst = async (t, n) => { for (let i = 0; i < n; i += 200) await Promise.all(Array.from({ length: Math.min(200, n - i) }, (_, k) => rename(t, `Import step ${i + k + 1}`))); };
    const say = (t, text) => cmd({ type: "message.dispatch", createdBy: "user", creationSource: "web", threadId: t, messageId: W.uid(), text, attachments: [], modelSelection: { instanceId: "e2e", model: "reply-1" }, dispatchMode: { type: "start_immediately" } });
    const seen = (text, ms = 20_000) => { const t = Date.now(); return page.getByText(text, { exact: true }).first().waitFor({ timeout: ms }).then(() => Date.now() - t, () => null); };
    const full = () => { let n = 0; for (const f of FS.readdirSync(P.join(a.home, "userdata"), { recursive: true }).map(String)) if (/\.log$/.test(f)) n += (FS.readFileSync(P.join(a.home, "userdata", f), "utf8").match(/live event buffer is full/g) ?? []).length; return n + (a.log().match(/live event buffer is full/g) ?? []).length; };
    const load = await D.thread(a.home, proj, "Hello", "Import");
    for (const gap of ["gap1", "gap2"]) await K.part(page, gap, async () => {
      const first = `Weekly report ${gap}`, before = `${first} live`, after = `Final report ${gap}`, main = await D.thread(a.home, proj, "Hello", first); await a.go(`#/${a.environmentId}/${main}`); await sleep(2500); await rename(main, before); note(`${gap}: ordinary live rename shown after ${await seen(before)} ms`); const f0 = full();
      if (gap === "gap1") { const n = count(/TMP gap1 waiting/g); flag("gap1"); await rename(main, before + " 2"); await K.until(() => count(/TMP gap1 waiting/g) > n, 15_000, "pause between check and pull"); note("server paused between the check and the pull"); await burst(main, 1100); }
      else { flag("gap2"); await page.reload(); await K.until(() => count(/slow read latest/g) > 0, 25_000, "wait before the replay"); note("server waits before the replay"); await burst(load, 550); flag("go-latest"); await K.until(() => count(/slow read page2/g) > 0, 25_000, "wait for page 2"); note("server waits for replay page 2"); await burst(load, 560); }
      await sleep(600); clear(); flag("go-page2"); note(`${gap}: buffer full lines in the server log ${full() - f0}`); await rename(main, after); const [x, y] = await Promise.all([seen(after), (async () => { await say(main, `Ship note ${gap}`); return seen(`Ship note ${gap}`); })()]);
      out(`${L} RESULT ${gap}: new title ${x === null ? "MISSING after 20 s" : `after ${x} ms`}, new message ${y === null ? "MISSING after 20 s" : `after ${y} ms`}`); await K.shot(page, gap); if (x === null || y === null) { await page.reload(); note(`${gap}: after a reload the title is shown: ${(await seen(after)) !== null}`); } clear();
    });
    await K.part(page, "leave", async () => { const main = await D.thread(a.home, proj, "Hello", "Leave me"); for (let i = 0; i < 2; i++) { await a.go(`#/${a.environmentId}/${main}`); await sleep(1500); await a.go(`#/${a.environmentId}/${load}`); await sleep(1500); } await a.go(`#/${a.environmentId}/${main}`); await sleep(1500); await rename(main, "Came back"); const x = await seen("Came back"); await say(main, "Back again"); out(`${L} RESULT leave and return three times: new title after ${x} ms, new message after ${await seen("Back again")} ms`); });
    ws.close();
  } finally { clear(); flag("go-page2"); flag("go-latest"); await a.close(); }
}, 1_200_000);
