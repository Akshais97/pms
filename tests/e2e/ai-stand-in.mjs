// A stand-in for the OpenAI API, so browser tests can use the assistant without a key, a cost or real data.
//   node tests/e2e/ai-stand-in.mjs 4280      then start the portal with OPENAI_BASE_URL=http://127.0.0.1:4280/v1
// POST /script {match, output|text, hears} says how to answer the next request whose newest message contains `match`.
import http from "node:http";
const port = Number(process.argv[2] ?? 4280);
let scripts = [], hears = "";
const read = (req) => new Promise((done) => { const parts = []; req.on("data", (d) => parts.push(d)); req.on("end", () => done(Buffer.concat(parts))); });
const reply = (output, text = "") => ({ id: "resp_stand_in", object: "response", created_at: 0, status: "completed", model: "stand-in", output: text ? [{ type: "message", id: "m", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }] : output });
http.createServer(async (req, res) => {
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const raw = await read(req);
  if (req.url === "/script") { const s = JSON.parse(raw); if (s.reset) { scripts = []; hears = ""; } if (s.hears !== undefined) hears = s.hears; if (s.match) scripts.push(s); return send(200, { ok: true }); }
  if (req.url === "/v1/audio/transcriptions") return send(200, { text: hears });
  if (req.url === "/v1/responses") {
    const b = JSON.parse(raw);
    // Reading logos and report files isn't played here: those features show what they do without a model.
    if (!b.tools?.some((t) => t.name === "propose_changes")) return send(503, { error: { message: "stand-in" } });
    const said = [...b.input].reverse().find((m) => m.role === "user")?.content ?? "", i = scripts.findIndex((s) => said.includes(s.match));
    if (i < 0) return send(200, reply([], "I can look that up when I'm connected."));
    const [s] = scripts.splice(i, 1);
    return send(200, reply((s.output ?? []).map((c, n) => ({ type: "function_call", id: `fc_${n}`, call_id: `call_${Date.now()}_${n}`, name: c.name, arguments: JSON.stringify(c.arguments), status: "completed" })), s.text));
  }
  send(404, {});
}).listen(port, "127.0.0.1", () => console.log(`stand-in on ${port}`));
