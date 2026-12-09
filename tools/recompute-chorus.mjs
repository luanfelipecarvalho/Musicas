// Recalcula chorusFirstLine de todas as músicas já salvas (sem rede), útil após melhorar o parser.
//   node tools/recompute-chorus.mjs [--dry-run]
import fs from "node:fs";
import path from "node:path";
import { chorusFirstLine } from "./lib/parse.mjs";
import { writeIndex } from "./import.mjs";
const out = path.resolve("app/data");
const dry = process.argv.includes("--dry-run");
let n = 0;
for (const f of fs.readdirSync(path.join(out, "songs")).filter((x) => x.endsWith(".json"))) {
  const fp = path.join(out, "songs", f);
  const s = JSON.parse(fs.readFileSync(fp, "utf8"));
  if (s.placeholder) continue;
  const c = chorusFirstLine(s.parts);
  if (c && c !== s.chorusFirstLine) { console.log(s.id, ":", JSON.stringify(s.chorusFirstLine), "->", JSON.stringify(c)); s.chorusFirstLine = c; n++; if (!dry) fs.writeFileSync(fp, JSON.stringify(s, null, 1)); }
}
if (!dry) writeIndex(out);
console.log(n, "alteradas");
