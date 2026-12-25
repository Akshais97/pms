// Local stand-in for a TLS-terminating edge (Railway, a load balancer): HTTPS in, plain HTTP to the portal,
// with X-Forwarded-Proto/Host set the way the edge sets them. Used only by the HTTPS browser test.
//   npx tsx scripts/https-proxy.ts [listenPort=3443] [targetPort=3001]
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

const dir = path.resolve(__dirname, "..", ".data", "tls");
const [listen = "3443", target = "3001"] = process.argv.slice(2);
https
  .createServer({ key: fs.readFileSync(path.join(dir, "key.pem")), cert: fs.readFileSync(path.join(dir, "cert.pem")) }, (req, res) => {
    const up = http.request(
      { host: "127.0.0.1", port: Number(target), path: req.url, method: req.method, headers: { ...req.headers, "x-forwarded-proto": "https", "x-forwarded-host": req.headers.host ?? `localhost:${listen}` } },
      (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); },
    );
    up.on("error", () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  })
  .listen(Number(listen), () => console.log(`https proxy ready on https://localhost:${listen} -> http://127.0.0.1:${target}`));
