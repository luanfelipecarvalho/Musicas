#!/usr/bin/env node
/**
 * Importador do Repertório.
 *   node tools/import.mjs <url> [<url> ...]
 *   node tools/import.mjs --list urls.txt [--delay 5000] [--style raiz]
 *
 * - Cifra Club (cifraclub.com.br): tom, partes, acordes sobre a letra, intro e passagens. Tablaturas são descartadas.
 * - Letras.mus.br: só a letra (sem cifra, sem tom).
 * - Usa o Chrome headless (o Cifra Club responde 403 ao curl).
 * - Educado: uma requisição por vez, pausa entre elas (padrão 5 s + até 3 s aleatórios), para ao tomar 403/429 seguidos.
 * - Idempotente: músicas já importadas são puladas (use --force para refazer).
 * Arquivo de lista: uma URL por linha, opcionalmente seguida do estilo (raiz | universitario). Linhas com # são comentários.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import {
  slugify, normalizeStyle, normalizeKey, parseCifraText, partsFromStanzas, chorusFirstLine,
  parseTitleArtist, lyricsFromChordLines,
} from "./lib/parse.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = path.join(ROOT, "app", "data");
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function parseArgs(argv) {
  const o = { urls: [], delay: 5000, jitter: 3000, style: null, out: DEFAULT_OUT, force: false, dry: false, list: null, reindex: false, sourceUrl: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--list") o.list = next();
    else if (a === "--delay") o.delay = Number(next());
    else if (a === "--jitter") o.jitter = Number(next());
    else if (a === "--style") o.style = normalizeStyle(next());
    else if (a === "--out") o.out = path.resolve(next());
    else if (a === "--force") o.force = true;
    else if (a === "--dry-run") o.dry = true;
    else if (a === "--reindex") o.reindex = true;
    else if (a === "--source-url") o.sourceUrl = next();
    else if (a === "-h" || a === "--help") o.help = true;
    else if (a.startsWith("--")) throw new Error("Opção desconhecida: " + a);
    else o.urls.push({ url: a, style: null });
  }
  return o;
}

function readList(file) {
  return fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.replace(/#.*/, "").trim()).filter(Boolean).map((l) => {
    const [url, style, key] = l.split(/\s+/);
    // 3o campo opcional: tom padrao (defaultKey), ex.: "URL raiz D"
    return { url, style: normalizeStyle(style), defaultKey: key ? normalizeKey(key) : null };
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toLocaleTimeString("pt-BR"), ...a);

async function extractCifra(page) {
  await page.waitForSelector("pre", { timeout: 20000 });
  return page.evaluate(() => {
    const pre = document.querySelector("pre").cloneNode(true);
    pre.querySelectorAll(".tabs, span.tab").forEach((e) => e.remove()); // tablaturas fora
    pre.querySelectorAll("b[data-chord-name]").forEach((b) => b.replaceWith("\u0001" + b.textContent + "\u0002"));
    const toneEl = document.querySelector('[data-anchor="--chord-tone"], #cifra_tom, .cifra_tom');
    let tone = toneEl ? toneEl.textContent.trim() : "";
    if (!tone) { const m = document.body.innerText.match(/Tom:\s*([A-G][#b]?m?)/); if (m) tone = m[1]; }
    const h1 = document.querySelector("h1");
    return { text: pre.textContent, tone, docTitle: document.title, h1: h1 ? h1.textContent : "" };
  });
}

async function extractLetras(page) {
  await page.waitForSelector(".lyric-original p, .cnt-letra p", { timeout: 20000 });
  return page.evaluate(() => {
    const ps = [...document.querySelectorAll(".lyric-original p, .cnt-letra p")];
    const stanzas = ps.map((p) => p.innerText.split("\n"));
    const h1 = document.querySelector("h1");
    return { stanzas, docTitle: document.title, h1: h1 ? h1.textContent : "" };
  });
}

function urlSlugs(url) {
  const segs = new URL(url).pathname.split("/").filter(Boolean);
  return { artistSlug: segs[0] || "", songSlug: segs[1] || "" };
}

async function importOne(page, job, opts) {
  const { url } = job;
  const isCifra = /cifraclub\./.test(url) || /\.html?$/.test(url) && opts.sourceUrl && /cifraclub\./.test(opts.sourceUrl);
  const isLetras = /letras\.mus\.br/.test(url) || (opts.sourceUrl && /letras\.mus\.br/.test(opts.sourceUrl));
  if (!isCifra && !isLetras) throw new Error("URL não suportada (use cifraclub.com.br ou letras.mus.br): " + url);
  const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
  const status = resp ? resp.status() : 0;
  if (status === 403 || status === 429) { const e = new Error("HTTP " + status); e.blocked = true; throw e; }
  if (status >= 400) throw new Error("HTTP " + status);

  const srcUrl = opts.sourceUrl || url;
  const slugs = urlSlugs(srcUrl);
  let title, artist, key = null, parts, kind;
  if (/cifraclub\./.test(srcUrl)) {
    kind = "cifraclub";
    const d = await extractCifra(page);
    ({ title, artist } = parseTitleArtist(d.docTitle));
    if (d.h1) title = d.h1.replace(/\s*\((cifra[^)]*|[^)]*verificada[^)]*)\)\s*$/i, "").trim() || title;
    key = normalizeKey(d.tone);
    parts = parseCifraText(d.text);
    if (!parts.length) throw new Error("Cifra vazia (a página mudou de estrutura?)");
    if (!key) console.warn("  ! tom não encontrado; originalKey = null");
  } else {
    kind = "letras";
    const d = await extractLetras(page);
    ({ title, artist } = parseTitleArtist(d.docTitle));
    if (d.h1) title = d.h1.trim();
    parts = partsFromStanzas(d.stanzas);
    if (!parts.length) throw new Error("Letra vazia (a página mudou de estrutura?)");
  }
  if (!artist) artist = slugs.artistSlug.replace(/-/g, " ");
  return { kind, title, artist, key, parts, srcUrl, slugs };
}

function songPath(out, id) { return path.join(out, "songs", id + ".json"); }

function chooseId(out, title, artist, slugs) {
  let id = slugify(slugs.songSlug || title) || slugify(title);
  const f = songPath(out, id);
  if (fs.existsSync(f)) {
    const ex = JSON.parse(fs.readFileSync(f, "utf8"));
    if (slugify(ex.artist) !== slugify(artist)) id = slugify(artist) + "-" + id;
  }
  return id;
}

export function buildSongJson(res, job, opts, existing) {
  const id = existing?.id || chooseId(opts.out, res.title, res.artist, res.slugs);
  const style = job.style || opts.style || existing?.style || "raiz";
  const defaultKey = job.defaultKey || existing?.defaultKey || null;
  const styleConfirmed = Boolean(job.style || opts.style || existing?.styleConfirmed);
  const sourceUrls = { ...(existing?.sourceUrls || {}), [res.kind]: res.srcUrl };
  let parts = res.parts, key = res.key ?? existing?.originalKey ?? null, hasChords = res.kind === "cifraclub";
  if (res.kind === "letras" && existing?.hasChords) { parts = existing.parts; key = existing.originalKey; hasChords = true; }
  const lyricsOnly = res.kind === "letras" && !existing?.hasChords;
  return {
    id, title: existing?.title && res.kind === "letras" ? existing.title : res.title,
    artist: existing?.artist && res.kind === "letras" ? existing.artist : res.artist,
    style, styleConfirmed,
    originalKey: key,
    ...(defaultKey ? { defaultKey } : {}),
    chorusFirstLine: chorusFirstLine(parts) || existing?.chorusFirstLine || "",
    spotifyTrackId: existing?.spotifyTrackId ?? null,
    spotifyUrl: existing?.spotifyUrl ?? null,
    sourceUrls, hasChords, hasLyrics: true, placeholder: false,
    importedAt: new Date().toISOString(),
    parts: parts.map((p) => ({ name: p.name, lyricsLines: p.lyricsLines.length || !p.chordLines.length ? p.lyricsLines : lyricsFromChordLines(p.chordLines), chordLines: p.chordLines })),
    ...(lyricsOnly ? { note: "Só letra (Letras.mus.br); sem cifra nem tom." } : {}),
  };
}

export function writeIndex(out) {
  const dir = path.join(out, "songs");
  const songs = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => {
    const s = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    return {
      id: s.id, title: s.title, artist: s.artist, style: s.style, originalKey: s.originalKey ?? null,
      ...(s.defaultKey ? { defaultKey: s.defaultKey } : {}),
      chorusFirstLine: s.chorusFirstLine || "", placeholder: Boolean(s.placeholder),
      hasChords: Boolean(s.hasChords), spotifyTrackId: s.spotifyTrackId ?? null, spotifyUrl: s.spotifyUrl ?? null, file: "songs/" + f,
    };
  });
  fs.writeFileSync(path.join(out, "index.json"), JSON.stringify({ version: new Date().toISOString(), songs }, null, 1));
  return songs.length;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || (!opts.urls.length && !opts.list && !opts.reindex)) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n/, "").replace(/^\/\*\*?/, ""));
    return;
  }
  fs.mkdirSync(path.join(opts.out, "songs"), { recursive: true });
  if (opts.reindex && !opts.urls.length && !opts.list) { console.log("índice:", writeIndex(opts.out), "músicas"); return; }
  const jobs = [...opts.urls, ...(opts.list ? readList(opts.list) : [])];
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--disable-blink-features=AutomationControlled", "--no-sandbox"] });
  const ctx = await browser.newContext({ locale: "pt-BR", userAgent: UA, viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const summary = { ok: [], skipped: [], failed: [] };
  let blockedStreak = 0;
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    const slugs = urlSlugs(job.url.startsWith("file:") ? "https://x/" + (opts.sourceUrl || "x/x").split("/").slice(3).join("/") : job.url);
    const guessId = slugify(slugs.songSlug);
    if (!opts.force && !opts.dry && guessId && fs.existsSync(songPath(opts.out, guessId))) {
      const ex = JSON.parse(fs.readFileSync(songPath(opts.out, guessId), "utf8"));
      if (Object.values(ex.sourceUrls || {}).includes(job.url)) {
        // já importada: só atualiza estilo/tom padrão se a lista pedir algo diferente
        let changed = false;
        if (job.style && ex.style !== job.style) { ex.style = job.style; ex.styleConfirmed = true; changed = true; }
        if (job.defaultKey && ex.defaultKey !== job.defaultKey) { ex.defaultKey = job.defaultKey; changed = true; }
        if (changed) { fs.writeFileSync(songPath(opts.out, guessId), JSON.stringify(ex, null, 1)); summary.updated = (summary.updated || 0) + 1; }
        log(`[${i + 1}/${jobs.length}] já importada, pulando:`, ex.title, changed ? "(estilo/tom padrão atualizados)" : "");
        summary.skipped.push(job.url); continue;
      }
    }
    log(`[${i + 1}/${jobs.length}]`, job.url);
    let res = null, lastErr = null;
    for (let attempt = 1; attempt <= 2 && !res; attempt++) {
      try { res = await importOne(page, job, opts); blockedStreak = 0; }
      catch (e) {
        lastErr = e;
        if (e.blocked) blockedStreak++;
        console.warn(`  tentativa ${attempt} falhou: ${e.message}`);
        if (blockedStreak >= 2) break;
        if (attempt < 2) await sleep(10000);
      }
    }
    if (res) {
      const exFile = songPath(opts.out, chooseId(opts.out, res.title, res.artist, res.slugs));
      const existing = fs.existsSync(exFile) ? JSON.parse(fs.readFileSync(exFile, "utf8")) : null;
      const song = buildSongJson(res, job, opts, existing && !existing.placeholder ? existing : null);
      if (opts.dry) console.log(JSON.stringify(song, null, 1));
      else {
        fs.writeFileSync(songPath(opts.out, song.id), JSON.stringify(song, null, 1));
        log(`  ok: ${song.title} — ${song.artist} | tom ${song.originalKey ?? "?"} | ${song.parts.length} partes | estilo ${song.style}${song.styleConfirmed ? "" : " (assumido; confirme)"}`);
      }
      summary.ok.push(song.id);
    } else {
      summary.failed.push({ url: job.url, error: lastErr?.message });
      if (blockedStreak >= 2) { console.error("Bloqueio seguido (403/429). Parando o lote para não insistir; tente de novo mais tarde com --delay maior."); break; }
    }
    if (i < jobs.length - 1) await sleep(opts.delay + Math.random() * opts.jitter);
  }
  await browser.close();
  if (!opts.dry && (summary.ok.length || summary.updated)) log("índice atualizado:", writeIndex(opts.out), "músicas");
  console.log(`\nResumo: ${summary.ok.length} importadas, ${summary.skipped.length} puladas, ${summary.failed.length} com erro`);
  for (const f of summary.failed) console.log("  ERRO", f.url, "-", f.error);
  if (summary.failed.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { console.error(e); process.exit(1); });
