// @ts-nocheck -- throwaway e2e proof
import * as FS from "node:fs"; import * as P from "node:path"; import { it } from "vite-plus/test";
import { out, sleep } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts"; import * as K from "./e2eKit.ts"; import * as X from "./e2eProxy.ts";
const L = K.LABEL;
// The old attempt ends on the old version right before the app sees the new one.
it("an old attempt that ends just before the update is noticed", async () => {
  D.os(); D.build(L); const cfg = JSON.parse(FS.readFileSync(P.join(import.meta.dirname, "e2eHosts.json"), "utf8")), root = K.tmp("race"), slots = L === "racehead" ? [4, 5, 6] : [7, 8, 9], gaps = [0, 3, 12];
  for (const [i, slot] of slots.entries()) { const name = `box ${slot}`, a = await D.launch(P.join(root, String(slot)), {}), { page } = a; let px; page.setDefaultTimeout(15_000); await a.onboarded(); await K.size(a, 1300, 850); await K.part(page, `slot-${slot}`, async () => {
    const ctl = async (c) => (await fetch(`https://${cfg.host}-4100.on.boat.dev/${cfg.secret}/${c}/${slot}`)).text(); await ctl("start");
    px = await X.proxy(`https://${cfg.host}-${4100 + slot}.on.boat.dev`); const desc = async () => (await fetch(`${px.url}/.well-known/t3/environment`)).json(); const before = await desc();
    const token = /#token=([^\s\x1b]+)/.exec(await (await fetch(`https://${cfg.host}-4100.on.boat.dev/${cfg.secret}/pair/${slot}`)).text())?.[1]; if (!token) throw new Error("no pairing token");
    await a.go("#/settings/connections"); await X.list(page); await X.add(page, `${px.url}/pair#token=${token}`);
    const sw = (on) => page.getByRole("switch", { name: new RegExp(`^Switch ${on ? "off" : "on"} `) }), any = page.getByRole("switch", { name: /^Switch (on|off) / }).first(); await any.waitFor({ timeout: 30_000 });
    const btn = any.locator('xpath=ancestor::*[.//button[normalize-space()="Update"]][1]').getByRole("button", { name: "Update", exact: true }).first(); await btn.click({ timeout: 30_000 }); const t0 = Date.now(), at = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`; await sleep(400);
    const confirm = page.getByRole("alertdialog").getByRole("button", { name: /Update/ }); if (await confirm.count()) await confirm.first().click();
    await K.until(async () => /Restarting/.test(await K.text(page)), 180_000, "Restarting"); const isNew = (b) => { try { return (JSON.parse(b).orchestrationProtocolVersion ?? 1) > (before.orchestrationProtocolVersion ?? 1); } catch { return false; } };
    px.hold = (path, body) => path === "/api/auth/websocket-ticket" || (path === "/.well-known/t3/environment" && isNew(body)); await sw(false).first().click(); out(`${L} ${name} ${at()} switch pressed while Restarting, host ${before.serverVersion}`);
    const tick = () => px.held.filter((h) => /ticket/.test(h.path)), news = () => px.held.filter((h) => /well-known/.test(h.path)); await K.until(() => news().length > 0, 120_000, "new version answer"); out(`${L} ${name} ${at()} held: ${tick().length} old sign-in answers (${tick().map((h) => h.status)}), ${news().length} new version answers`);
    const olds = tick(), fresh = news(); px.held.length = 0; px.hold = null; for (const h of olds) h.go(); await sleep(gaps[i]); for (const h of fresh) h.go(); await sleep(14_000);
    out(`${L} ${name} RESULT old answer ${gaps[i]} ms before the new version: switched on ${await sw(true).count()}, switched off ${await sw(false).count()}, not supported ${(await K.text(page)).match(/Client not supported/g)?.length ?? 0}, host now ${(await desc()).serverVersion}`); await K.shot(page, `slot-${slot}`);
  }); await a.close(); px?.close(); await fetch(`https://${cfg.host}-4100.on.boat.dev/${cfg.secret}/stop/${slot}`); await sleep(1500); }
}, 1_200_000);
