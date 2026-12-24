#!/usr/bin/env node
/* Servidor estático mínimo para o app (sem dependências).
   node tools/serve.mjs [--port 8080] [--host 127.0.0.1] [--dir app]
   Para abrir pelo iPad na mesma rede: --host 0.0.0.0 (mas PWA/offline no iPad exige HTTPS; veja o README). */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : d; };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", opt("dir", "app"));
const port = Number(opt("port", process.env.PORT || 8080));
const host = opt("host", "127.0.0.1");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".woff": "font/woff", ".woff2": "font/woff2", ".ico": "image/x-icon", ".gz": "application/gzip", ".txt": "text/plain; charset=utf-8" };
// dataDir (opcional): serve /data/* de outra pasta (os testes usam dados fixos em tools/test-fixtures/data)
// base (opcional): publica o app num subcaminho (os testes usam /Musicas/, como o GitHub Pages).
export function createServer({ dataDir, base: mount = "" } = {}) {
  const prefix = String(mount || "").replace(/\/$/, "");
  return http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (prefix) {
      if (p === prefix) { res.writeHead(308, { location: prefix + "/", "content-type": "text/plain" }).end("redirect"); return; }
      if (!p.startsWith(prefix + "/")) { res.writeHead(404, { "content-type": "text/plain" }).end("not found"); return; }
      p = p.slice(prefix.length) || "/";
    }
    if (p.endsWith("/")) p += "index.html";
    let fileRoot = root;
    if (dataDir && p.startsWith("/data/")) { fileRoot = path.resolve(dataDir); p = p.slice("/data".length); }
    const file = path.join(fileRoot, path.normalize(p));
    if (!file.startsWith(fileRoot)) { res.writeHead(403).end("forbidden"); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { "content-type": "text/plain" }).end("not found"); return; }
      res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "cache-control": "no-cache" });
      res.end(req.method === "HEAD" ? undefined : buf);
    });
  });
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  createServer().listen(port, host, () => console.log("Repertório em http://" + host + ":" + port + "/  (pasta " + root + ")"));
}
