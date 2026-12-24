// Prova o karaokê com voz em português entrando como microfone falso.
// A letra só pode andar depois que o reconhecimento local ouvir o áudio.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "./serve.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE_PATH = "/Musicas";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "kara-voice-"));
const EDGE = "/home/ubuntu/.local/bin/edge-tts";

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(cmd + " falhou: " + (r.stderr || r.stdout));
}

async function makeWav(name, spoken) {
  const wav = path.join(TMP, name);
  if (!spoken) {
    run("ffmpeg", ["-y", "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "3", "-sample_fmt", "s16", wav]);
    return wav;
  }
  const mp3 = path.join(TMP, name + ".mp3");
  if (fs.existsSync(EDGE)) {
    run(EDGE, ["--voice", "pt-BR-AntonioNeural", "--text", spoken, "--write-media", mp3]);
    run("ffmpeg", ["-y", "-i", mp3, "-ac", "1", "-ar", "16000", "-sample_fmt", "s16", wav]);
  } else {
    run("espeak-ng", ["-v", "pt-br", "-s", "130", "-w", wav, spoken]);
    run("ffmpeg", ["-y", "-i", wav, "-ac", "1", "-ar", "16000", "-sample_fmt", "s16", wav]);
  }
  const padded = path.join(TMP, "pad-" + name);
  run("ffmpeg", ["-y", "-f", "lavfi", "-t", "8", "-i", "anullsrc=r=16000:cl=mono", "-i", wav, "-filter_complex", "[0][1]concat=n=2:v=0:a=1", "-ac", "1", "-ar", "16000", padded]);
  return padded;
}

const srv = createServer({ base: BASE_PATH });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const BASE = "http://127.0.0.1:" + srv.address().port + BASE_PATH + "/";

async function withMic(wav, fn) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome",
    args: [
      "--no-sandbox",
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--use-file-for-fake-audio-capture=" + wav,
    ],
  });
  const ctx = await browser.newContext({ viewport: { width: 820, height: 1180 }, permissions: ["microphone"] });
  const page = await ctx.newPage();
  try { await fn(page, ctx); }
  finally { await ctx.close(); await browser.close(); }
}

let failures = 0;
function ok(v, msg) { if (!v) throw new Error(msg); }

try {
  const silent = await makeWav("silence.wav", null);
  await withMic(silent, async (page) => {
    await page.goto(BASE + "#/song/boate-azul?mode=cifra");
    await page.waitForSelector(".kara-go");
    await page.click("[data-action='kara-toggle']");
    await page.waitForFunction(() => document.getElementById("kara-mic")?.textContent === "Não estou ouvindo", null, { timeout: 60000 });
    const before = await page.$eval(".kw.now", (e) => e.textContent);
    await page.waitForTimeout(2000);
    const after = await page.$eval(".kw.now", (e) => e.textContent);
    ok(before === after, "silêncio não pode avançar a letra");
    console.log("  ok   silêncio mostra Não estou ouvindo e a letra fica parada");
  });

  const voice = await makeWav("boate.wav", "Doente de amor procurei remédio na vida noturna");
  await withMic(voice, async (page, ctx) => {
    await page.goto(BASE + "#/song/boate-azul?mode=letra");
    await page.waitForSelector(".kara-go");
    await page.click("[data-action='kara-toggle']");
    await page.waitForFunction(() => {
      const mic = document.getElementById("kara-mic")?.textContent || "";
      return mic === "Ouvindo" || mic === "Não estou ouvindo";
    }, null, { timeout: 60000 });
    await ctx.setOffline(true);
    await page.waitForFunction(() => [...document.querySelectorAll(".kw.sung, .kw.now")].some((e) => /rem[eé]dio|noturna|procurei/i.test(e.textContent)), null, { timeout: 45000 });
    const painted = await page.$$eval(".kw.sung", (els) => els.map((e) => e.textContent));
    ok(painted.length >= 3, "poucas palavras pintadas: " + painted.join(" "));
    ok(await page.evaluate(() => navigator.onLine === false), "o reconhecimento precisa seguir sem rede");
    console.log("  ok   voz pintou sem rede: " + painted.join(" "));
  });
} catch (e) {
  failures++;
  console.log("  FAIL " + e.message);
}

srv.close();
console.log(failures ? "\n" + failures + " falha(s)" : "\nvoz ok");
process.exit(failures ? 1 : 0);
