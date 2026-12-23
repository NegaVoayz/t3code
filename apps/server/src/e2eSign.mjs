// scripted ACP agent with a sign-in. argv: control folder, mode (browser|two|term), optional --login
import readline from "node:readline"; import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
const [ctl, mode, login] = process.argv.slice(2); const f = (n) => path.join(ctl, `${n}-${mode}`); const has = (n) => fs.existsSync(f(n)); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
if (login === "--login") {
  process.stdout.write("Demo sign-in\r\nCode: "); let b = ""; process.stdin.setRawMode?.(true); process.stdin.resume();
  process.stdin.on("data", (d) => { for (const c of String(d)) { if (c === "\r" || c === "\n") { if (b === "1234") { process.stdout.write("\r\nApproved\r\n"); fs.writeFileSync(f("signed"), ""); setTimeout(() => process.exit(0), 300); } else process.stdout.write(`\r\nWrong code ${b}\r\nCode: `); b = ""; } else if (c >= " ") { b += c; process.stdout.write(c); } } });
} else {
  const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n"); const wait = new Map(); let n = 0;
  const ask = (method, params) => new Promise((r) => { const id = `a${++n}`; wait.set(id, r); send({ id, method, params }); });
  const methods = mode === "term" ? [{ id: "term", name: "Terminal", type: "terminal", args: ["--login"] }] : mode === "two" ? [{ id: "web", name: "Browser" }, { id: "alt", name: "Work account" }] : [{ id: "web", name: "Browser" }];
  const err = (code, message) => Object.assign(new Error(message), { code });
  const handle = async (id, method, p = {}) => {
    if (method === "initialize") return { protocolVersion: 1, agentCapabilities: { loadSession: false, auth: { logout: {} } }, authMethods: methods, agentInfo: { name: "demo", version: "1.0.0" } };
    if (method === "authenticate") { fs.rmSync(f("go"), { force: true }); fs.appendFileSync(f("log"), `authenticate ${p.methodId}\n`); const r = await ask("elicitation/create", { mode: "url", url: fs.readFileSync(path.join(ctl, "url"), "utf8") + mode, elicitationId: crypto.randomUUID(), requestId: id, message: "Sign in" }); fs.appendFileSync(f("log"), `consent ${r?.action}\n`); if (r?.action !== "accept") throw err(-32000, "Sign-in was declined"); while (!has("go")) await sleep(100); if (fs.readFileSync(f("go"), "utf8") !== "ok") throw err(-32000, "The account was refused"); fs.writeFileSync(f("signed"), ""); return {}; }
    if (/logout$/.test(method)) { fs.appendFileSync(f("log"), `sign-out as ${method}, refused ${has("refuse-logout")}\n`); if (has("refuse-logout")) throw err(-32000, "The saved sign-in file is locked"); fs.rmSync(f("signed"), { force: true }); return {}; }
    if (method === "session/new") { if (!has("signed")) throw err(-32000, "Authentication required"); return { sessionId: crypto.randomUUID(), models: { currentModelId: "demo-1", availableModels: [{ modelId: "demo-1", name: "demo-1" }] } }; }
    return {};
  };
  readline.createInterface({ input: process.stdin }).on("line", (l) => { let m; try { m = JSON.parse(l); } catch { return; } if (m.method === undefined) { wait.get(m.id)?.(m.result); wait.delete(m.id); return; } if (m.id === undefined) return; handle(m.id, m.method, m.params).then((result) => send({ id: m.id, result }), (e) => send({ id: m.id, error: { code: e.code ?? -32603, message: e.message } })); });
}
