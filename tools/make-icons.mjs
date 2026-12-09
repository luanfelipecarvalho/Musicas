// Gera os PNGs dos ícones a partir de app/icons/icon.svg (Chrome headless).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../app/icons");
const svg = fs.readFileSync(path.join(dir, "icon.svg"), "utf8");
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
for (const [name, size] of [["icon-192.png", 192], ["icon-512.png", 512], ["apple-touch-icon.png", 180]]) {
  const p = await b.newPage({ viewport: { width: size, height: size } });
  await p.setContent("<style>html,body{margin:0}svg{display:block;width:" + size + "px;height:" + size + "px}</style>" + svg);
  await p.screenshot({ path: path.join(dir, name), omitBackground: false });
  await p.close();
}
await b.close();
console.log("ícones ok");
