// @ts-nocheck -- throwaway e2e proof
import * as Http from "node:http"; import * as Https from "node:https"; import * as Net from "node:net"; import * as Tls from "node:tls"; import { sleep } from "./e2eSrv.ts";
/** A TCP front that only delays or drops: `hold` keeps answers of one path back until release(). */
export async function proxy(target, host = "127.0.0.1") {
  const u = new URL(target), tls = u.protocol === "https:", port = Number(u.port || (tls ? 443 : 80)), socks = new Set(), p = { hold: null, onNew: null, refuse: false, held: [], log: [] };
  const heads = (h) => ({ ...h, ...(tls ? { host: u.host } : {}) }); const gate = (path, status, go) => { if (p.hold && path === p.hold) p.held.push({ path, status, go }); else go(); };
  const s = Http.createServer((q, r) => { if (p.refuse) return q.socket.destroy(); const path = q.url.split("?")[0], t = Date.now(), entry = { t, what: `${q.method} ${path}` }; p.log.push(entry);
    const x = (tls ? Https : Http).request({ host: u.hostname, port, path: q.url, method: q.method, headers: heads(q.headers) }, (a) => { const b = []; a.on("data", (d) => b.push(d)).on("end", async () => { entry.what += ` ${a.statusCode}`; if (p.onNew && path === "/.well-known/t3/environment" && /"orchestrationProtocolVersion":\s*2/.test(Buffer.concat(b).toString())) { const f = p.onNew; p.onNew = null; f(); await sleep(100); } gate(path, a.statusCode, () => { if (r.destroyed) return; const h = { ...a.headers }; delete h["transfer-encoding"]; r.writeHead(a.statusCode, h); r.end(Buffer.concat(b)); }); }); }); x.on("error", () => { entry.what += " ERR"; gate(path, "ERR", () => r.destroy()); }); q.pipe(x); });
  s.on("connection", (c) => { if (p.refuse) return c.destroy(); socks.add(c); c.on("close", () => socks.delete(c)); c.on("error", () => {}); });
  s.on("upgrade", (q, c, head) => { if (p.refuse) return c.destroy(); const path = q.url.split("?")[0]; p.log.push({ t: Date.now(), what: `ws ${path}` }); const o = tls ? Tls.connect({ host: u.hostname, port, servername: u.hostname, ALPNProtocols: ["http/1.1"] }) : Net.connect(port, u.hostname);
    o.on(tls ? "secureConnect" : "connect", () => { const h = heads(q.headers); o.write(`GET ${q.url} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`); if (head.length) o.write(head); c.pipe(o); gate("/ws" === path ? path : path, "ws", () => o.pipe(c)); }); o.on("error", () => c.destroy()); c.on("error", () => o.destroy()); c.on("close", () => o.destroy()); o.on("close", () => c.destroy()); });
  await new Promise((r) => s.listen(0, host, r)); p.url = `http://${host}:${s.address().port}`; p.release = () => { for (const h of p.held.splice(0)) h.go(); }; p.drop = () => { p.held.length = 0; for (const c of socks) c.destroy(); }; p.close = () => { p.drop(); s.close(); }; return p;
}
/** The Environments page as a list, not as the map. */
export async function list(page) { const t = page.getByRole("button", { name: "List", exact: true }).filter({ visible: true }); if (await t.count()) await t.first().click(); await sleep(500); }
/** Adds a machine, or a route when the dialog is already open. */
export async function add(page, link, open = true) {
  if (open) await page.getByRole("button", { name: "Add environment" }).first().click(); const f = page.getByPlaceholder("backend.example.com").filter({ visible: true }).last(); await f.waitFor(); await f.fill(link); await sleep(700);
  const d = page.getByRole("dialog").filter({ has: page.getByPlaceholder("backend.example.com") }).last(), go = d.getByRole("button", { name: /^(Add environment|Add route|Add|Connect|Pair)$/ }).last(); await go.click();
  await f.waitFor({ state: "hidden", timeout: 30_000 }).catch(async () => { throw new Error("dialog stayed: " + (await d.innerText()).replace(/\n+/g, " / ").slice(-600)); });
}
