// @ts-nocheck -- throwaway e2e proof
import * as CP from "node:child_process"; import * as FS from "node:fs"; import * as P from "node:path"; import { it } from "vite-plus/test";
import { out, sleep } from "./e2eSrv.ts"; import * as D from "./e2eDesk.ts"; import * as K from "./e2eKit.ts"; import * as M from "./e2eMore.ts"; import * as O from "./e2eOai.ts"; import * as W from "./e2eWs.ts";
const L = K.LABEL;
it("a message sent as a turn ends after a sign-in change", async () => {
  D.os();
  // Holds the release that follows a turn's end while the file exists, so the window can be hit on purpose. Same on both versions.
  const f = P.join(D.server, "src/orchestration-v2/ProviderSessionManager.ts"), src = FS.readFileSync(f, "utf8"), at = "        releaseIfMarkedAndIdle(providerSessionId).pipe(Effect.forkIn(layerScope), Effect.asVoid);";
  if (src.split(at).length !== 2) throw new Error("anchor"); FS.writeFileSync(f, src.replace(at, () => `        Effect.suspend(() => (process.env.E2E_HOLD && process.getBuiltinModule("node:fs").existsSync(process.env.E2E_HOLD) ? Effect.sleep("8 seconds") : Effect.void)).pipe(Effect.andThen(releaseIfMarkedAndIdle(providerSessionId)), Effect.forkIn(layerScope), Effect.asVoid);`));
  const [exe] = await Promise.all([K.codexExe(), Promise.resolve().then(() => D.build(L))]); const root = K.tmp("end"), hold = P.join(root, "hold");
  const gates = new Set(), finals = new Map();
  const api = await O.oai({ shell: (last) => { const g = /Gate (\S+)/.exec(last)?.[1]; if (!g) return null; if (gates.has(g)) { finals.set(g, Date.now()); return null; } return "Start-Sleep -Milliseconds 700"; } });
  const ch = api.home(root, "model-a"), a = await D.launch(root, { providerInstances: O.codexInst(exe, ch, ["model-a"]) }, { E2E_HOLD: hold }), { page } = a;
  const runs = (id) => W.recs(a.home, "runs", id).sort((x, y) => (x.ordinal ?? 0) - (y.ordinal ?? 0)).map((r) => r.status);
  const errs = (id) => W.recs(a.home, "turn_items", id).filter((x) => x.failure || x.type === "error").map((x) => (x.failure?.message ?? x.message ?? "").slice(0, 160));
  const keys = (m) => [...new Set(api.reqs.filter((r) => r.agent && r.last.includes(m)).map((r) => r.key.replace("sk-made-up-", "")))].join(" ") || "none";
  const ended = (id, n, ms = 60_000) => K.until(() => { const r = runs(id); return r.length >= n && !/running|starting|queued|pending|waiting/.test(r[n - 1]); }, ms);
  const terminal = async (key) => { const r = CP.spawnSync(exe, ["login", "--with-api-key"], { input: `${key}\n`, encoding: "utf8", env: D.cleanEnv({ CODEX_HOME: ch }), timeout: 60_000 }); if (r.status) throw new Error(`login ${r.stderr}`); await sleep(1500); };
  const settings = async (key) => { await a.go("#/settings/providers?instanceId=codex"); await sleep(2500); await page.getByRole("combobox", { name: "Sign-in method" }).filter({ visible: true }).first().click(); await page.getByRole("option", { name: "API key" }).click(); await page.getByRole("button", { name: "Change account" }).filter({ visible: true }).first().click(); const i = page.getByLabel("OpenAI API key").filter({ visible: true }).first(); await i.waitFor({ timeout: 20_000 }); await i.fill(key); await i.press("Enter"); await K.until(() => FS.readFileSync(P.join(ch, "auth.json"), "utf8").includes(key), 20_000, "key saved"); await sleep(1500); };
  const type = async (t) => { const e = page.locator('[contenteditable="true"]').filter({ visible: true }).last(); await e.click(); await page.keyboard.insertText(t); await sleep(500); };
  const begin = async (name) => { const proj = K.repo(P.join(root, name)); K.must(a.home, ["project", "add", proj]); const id = await K.start(a.home, proj, `Gate ${name}`, "codex", "model-a", "--title", name); await K.until(() => api.reqs.some((r) => r.agent && r.last.includes(`Gate ${name}`)), 60_000, "first request"); return id; };
  let n = 0; const next = () => `sk-made-up-${++n}`;
  // offset null: Enter once the database says the turn ended, with its release held back. Otherwise Enter that long after the model's last answer.
  const one = async (name, change, offset) => {
    await K.part(page, name, async () => {
      const before = JSON.parse(FS.readFileSync(P.join(ch, "auth.json"), "utf8")).OPENAI_API_KEY.replace("sk-made-up-", ""), key = next(), held = offset === null; const id = await begin(name); await change(key); await a.go(`#/${a.environmentId}/${id}`); await sleep(1500); const msg = held ? `Gate ${name}-second` : `Say ${name}-second`; await type(msg); const during = runs(id)[0]; if (held) FS.writeFileSync(hold, ""); gates.add(name);
      if (held) { while (!/completed|failed|cancelled|interrupted/.test(runs(id)[0])) await sleep(40); } else { while (!finals.has(name)) await sleep(5); await sleep(offset); }
      const first = runs(id)[0]; await page.keyboard.press("Enter"); await sleep(held ? 11_000 : 0); const mid = runs(id)[1]; gates.add(`${name}-second`); await ended(id, 2); FS.rmSync(hold, { force: true });
      out(`${L} RESULT ${name}: turn 1 ${during} at the change, ${first} at Enter, ${runs(id)[0]} in the end on key [${keys(`Gate ${name}`)}] (key before ${before}); message at the turn's end: run ${runs(id)[1] ?? "none"}${held ? ` (11 s later ${mid})` : ""} on key [${keys(msg)}], wanted ${n}; errors ${JSON.stringify(errs(id))}`); await sleep(500); await K.shot(page, name);
      const c = runs(id).length; await type(`Say ${name}-third`); await page.keyboard.press("Enter"); await ended(id, c + 1, 40_000); out(`${L} RESULT ${name}, one more message: run ${runs(id)[c]} on key [${keys(`Say ${name}-third`)}]`);
    });
    FS.rmSync(hold, { force: true }); gates.add(name); gates.add(`${name}-second`);
  };
  try {
    await a.onboarded(); await K.size(a, 1300, 850); await sleep(3000);
    await one("held-settings", settings, null); await one("held-terminal", terminal, null);
    for (const [i, ms] of [0, 60, 200, 600].entries()) await one(`plain-${ms}`, i % 2 ? terminal : settings, ms);
    await K.part(page, "two", async () => { const idle = await begin("idle"); gates.add("idle"); await ended(idle, 1); const busy = await begin("busy"); await terminal(next()); await a.go(`#/${a.environmentId}/${idle}`); await sleep(1500); await type("Say idle-while-busy"); await page.keyboard.press("Enter"); await ended(idle, 2, 30_000); out(`${L} RESULT other thread while a turn runs: run ${runs(idle)[1]} on key [${keys("Say idle-while-busy")}], wanted ${n}, busy turn ${runs(busy)[0]}; errors ${JSON.stringify(errs(idle))}`); gates.add("busy"); await ended(busy, 1); out(`${L} RESULT the running turn: ${runs(busy)[0]} on key [${keys("Gate busy")}]; errors ${JSON.stringify(errs(busy))}`); });
  } finally { await a.close(); api.close(); }
}, 1_500_000);
