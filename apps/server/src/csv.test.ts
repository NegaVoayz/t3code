// @ts-nocheck -- throwaway e2e proof
import * as FS from "node:fs"; import * as P from "node:path"; import { it } from "vite-plus/test";
import { out, sleep } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts"; import * as K from "./e2eKit.ts";
const L = K.LABEL;
const FILES = { "prices.csv": "Name;Price;Note\nTea;1,5\nCoffee;2,50;hot\nMilk;0,99;cold\n", "prices-crlf.csv": "\ufeffName;Price;Note\r\nTea;1,5\r\nCoffee;2,50;hot\r\nMilk;0,99;cold\r\n", "contacts.csv": 'Contacts; Europe; 2026\nAlice,red;blue,12 Main St\nBob,green,"45 Park Rd\nLeeds"\n', "comma.csv": "Name,Price,Note\nTea,1;5\nCoffee,2,hot\nMilk,3,cold\n" };
it("csv previews in the macOS desktop app", async () => {
  D.os(); const root = K.tmp("csv"), proj = K.repo(P.join(root, "acme"), FILES), att = P.join(root, "att"); FS.mkdirSync(att);
  for (const [n, s] of Object.entries(FILES)) FS.writeFileSync(P.join(att, `sent-${n}`), s);
  const md = P.join(root, "reply.md"); FS.writeFileSync(md, Object.keys(FILES).map((n) => `- [${n}](${P.join(proj, n).replaceAll("\\", "/")})`).join("\n"));
  D.build(L); const a = await D.launch(root, { providerInstances: D.acp(md) }), { page } = a;
  try {
    const id = await D.startThread(a.home, proj, "Open the lists"); await a.onboarded(); await K.size(a, 1400, 850); await a.go(`#/${a.environmentId}/${id}`); await sleep(3000);
    const table = async (name) => { const t = page.locator(`[role="table"][aria-label$="${name}"]`).filter({ visible: true }).last(); await t.waitFor({ timeout: 20_000 }); await sleep(1200); return t.evaluate((e) => ({ columns: e.getAttribute("aria-colcount"), rows: [...e.querySelectorAll('[role="row"]')].map((r) => [...r.querySelectorAll('[role="columnheader"],[role="cell"]')].map((c) => c.textContent)) })); };
    for (const n of Object.keys(FILES)) await K.part(page, `file ${n}`, async () => { await page.getByRole("link", { name: n, exact: true }).or(page.getByRole("button", { name: n, exact: true })).filter({ visible: true }).first().click(); out(`${L} workspace file ${n} ${JSON.stringify(await table(n))}`); await K.shot(page, `file-${n}`); });
    await K.part(page, "attach", async () => { await page.locator('input[type="file"]').last().setInputFiles(Object.keys(FILES).map((n) => P.join(att, `sent-${n}`))); await sleep(3000); await K.say(page, "Here are the same lists"); await sleep(6000); });
    for (const n of Object.keys(FILES)) await K.part(page, `attachment ${n}`, async () => { await page.getByText(`sent-${n}`, { exact: true }).filter({ visible: true }).first().click(); out(`${L} attachment ${n} ${JSON.stringify(await table(`sent-${n}`))}`); await K.shot(page, `sent-${n}`); });
  } finally { await a.close(); }
}, 1_200_000);
