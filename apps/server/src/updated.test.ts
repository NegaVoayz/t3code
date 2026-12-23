// @ts-nocheck -- throwaway e2e proof
import * as FS from "node:fs"; import * as P from "node:path"; import { it } from "vite-plus/test";
import { out, sleep } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts"; import * as K from "./e2eKit.ts"; import * as X from "./e2eProxy.ts";
const L = K.LABEL;
it("an outdated machine is updated from the Windows desktop app", async () => {
  D.os(); D.build(L); const cfg = JSON.parse(FS.readFileSync(P.join(import.meta.dirname, "e2eHosts.json"), "utf8")), press = L !== "plain", slot = { base: 1, head: 2, plain: 3 }[L], root = K.tmp("upd");
  const px = await X.proxy(`https://${cfg.host}-${4100 + slot}.on.boat.dev`), ctl = async (c) => (await fetch(`https://${cfg.host}-4100.on.boat.dev/${cfg.secret}/${c}/${slot}`)).text();
  out(`${L} old machine started ${await ctl("start")}`);
  const a = await D.launch(root, {}), { page } = a; page.setDefaultTimeout(15_000);
  try {
    await a.onboarded(); await K.size(a, 1300, 850);
    const before = await (await fetch(`${px.url}/.well-known/t3/environment`)).json(); out(`${L} host before: ${before.serverVersion} protocol ${before.orchestrationProtocolVersion}`);
    await K.part(page, "pair", async () => { const token = /#token=([^\s\x1b]+)/.exec(await ctl("pair"))?.[1]; if (!token) throw new Error("no pairing token"); await a.go("#/settings/connections"); await X.list(page); await X.add(page, `${px.url}/pair#token=${token}`); });
    const row = () => page.evaluate(() => document.body.innerText); const line = async () => { const t = (await row()).split("\n"); return t.filter((l) => /not supported|Restarting|Connected|Switched off|Downloading|Connecting|Reconnecting|updated|update failed/i.test(l)).map((l) => l.slice(0, 90)).slice(0, 6); };
    await K.until(async () => /Client not supported/i.test(await row()), 30_000); out(`${L} row before the update ${JSON.stringify(await line())}`); await K.shot(page, "outdated");
    const btn = page.getByRole("button", { name: "Update", exact: true }).filter({ visible: true }); out(`${L} Update buttons ${await btn.count()}`); px.log.length = 0; const t0 = Date.now(), at = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`; await btn.first().click(); await sleep(400);
    const confirm = page.getByRole("alertdialog").getByRole("button", { name: /Update/ }); if (await confirm.count()) await confirm.first().click();
    const toast = page.getByText(/server updated$/).first(); const failed = page.getByText(/update failed/).first();
    if (press) {
      await K.until(async () => /Restarting/.test(await row()), 180_000, "Restarting"); px.hold = "/api/auth/websocket-ticket"; const sw = page.getByRole("switch", { name: /^Switch on / }).first(); await sw.click(); out(`${L} ${at()} switch pressed while the row says Restarting; held answers ${px.held.length}`);
      await K.until(() => px.held.length > 0, 20_000); out(`${L} ${at()} held sign-in answers ${px.held.length} status ${px.held.map((h) => h.status)}`);
    }
    await K.until(async () => (await toast.count()) || (await failed.count()), 240_000); out(`${L} ${at()} toast updated ${await toast.count()} failed ${await failed.count()}`); await sleep(press ? 250 : 0); const n = px.held.length; px.hold = null; px.release(); out(`${L} ${at()} released ${n} held answers`);
    await sleep(1500); out(`${L} ${at()} just after ${JSON.stringify(await line())}`); await K.shot(page, "after-toast"); await sleep(12_000);
    out(`${L} ${at()} END ${JSON.stringify(await line())}; switch on ${await page.getByRole("switch", { name: /^Switch off / }).count()} off ${await page.getByRole("switch", { name: /^Switch on / }).count()}; Update buttons ${await btn.count()}`); await K.shot(page, "end");
    const after = await (await fetch(`${px.url}/.well-known/t3/environment`)).json(); out(`${L} host after: ${after.serverVersion} protocol ${after.orchestrationProtocolVersion}`); out(`${L} requests ${px.log.map((x) => `${((x.t - t0) / 1000).toFixed(1)} ${x.what}`).join(" | ").slice(0, 3000)}`);
  } catch (e) { out(`${L} STOPPED ${String(e.stack ?? e).slice(0, 1200)}`); out(`${L} screen ${await K.tail(page, 900)}`); await K.shot(page, "stopped").catch(() => {}); } finally { await a.close(); px.close(); await ctl("stop"); }
}, 900_000);
