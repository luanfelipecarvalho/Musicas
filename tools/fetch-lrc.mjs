#!/usr/bin/env node
/* Busca LRC no LRCLIB e só guarda se a duração e as linhas baterem com a música do app. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { alignSync } from "../app/js/sync.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "app", "data");
const OUT = path.join(DATA, "sync");
const UA = "Repertorio/1.0 (https://github.com/luanfelipecarvalho/Musicas)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const liveish = (s) => /\b(ao vivo|live|acustico|dvd)\b/.test(norm(s));

async function getJson(url) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url, { headers: { "User-Agent": UA, "Lrclib-Client": UA } });
    if (res.status === 429 || res.status === 503) {
      await sleep((Number(res.headers.get("retry-after") || 2) * 1000) + 500);
      continue;
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(url + " " + res.status);
    return res.json();
  }
  throw new Error("limite " + url);
}

async function deezerDuration(title, artist) {
  try {
    const data = await getJson("https://api.deezer.com/search?limit=8&q=" + encodeURIComponent(artist + " " + title));
    const rows = data?.data || [];
    const hit = rows.find((r) => titleScore(title, r.title) >= 0.7 && artistScore(artist, r.artist?.name) >= 0.5) || null;
    return hit?.duration || null;
  } catch {
    return null;
  }
}

function artistScore(want, got) {
  const words = norm(want).split(" ").filter((w) => w.length > 2 && !["part", "feat"].includes(w));
  const gotN = norm(got);
  if (!words.length) return 0;
  return words.filter((w) => gotN.includes(w)).length / words.length;
}
function titleScore(want, got) {
  const a = norm(want).replace(/\bpart\b.*$/, "").trim();
  const b = norm(got).replace(/\b(ao vivo|live)\b/g, "").trim();
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (b.includes(a) || a.includes(b)) return 0.88;
  const ta = new Set(a.split(" "));
  const tb = b.split(" ");
  return tb.filter((w) => ta.has(w)).length / Math.max(ta.size, tb.length);
}

function parseSynced(text) {
  const lines = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const m = raw.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
    if (!m) continue;
    const body = m[3].trim();
    if (!body) continue;
    const words = [];
    const re = /<(\d+):(\d+(?:\.\d+)?)>([^<]*)/g;
    let w;
    while ((w = re.exec(body))) {
      const piece = w[3].trim();
      if (piece) words.push({ t: Number(w[1]) * 60 + Number(w[2]), text: piece });
    }
    const plain = body.replace(/<\d+:\d+(?:\.\d+)?>/g, "").trim();
    if (plain) lines.push({ t: Number(m[1]) * 60 + Number(m[2]), text: plain, words });
  }
  for (let i = 0; i < lines.length; i++) lines[i].end = i + 1 < lines.length ? lines[i + 1].t : lines[i].t + 4;
  return lines;
}

function parseWords(yaml) {
  if (!yaml || !yaml.includes("words:")) return null;
  const lines = [];
  let cur = null;
  for (const raw of yaml.split(/\r?\n/)) {
    if (/^- text:/.test(raw)) {
      cur = { text: raw.replace(/^- text:\s*/, "").replace(/^['"]|['"]$/g, ""), start: null, end: null, words: [], inWord: false };
      lines.push(cur);
      continue;
    }
    if (!cur) continue;
    if (/^\s+- text:/.test(raw)) {
      cur.inWord = true;
      cur.words.push({ text: raw.replace(/^\s+- text:\s*/, "").replace(/^['"]|['"]$/g, ""), t: null });
      continue;
    }
    const ms = raw.match(/start_ms:\s*(\d+)/);
    const end = raw.match(/end_ms:\s*(\d+)/);
    if (ms && cur.inWord && cur.words.length) cur.words[cur.words.length - 1].t = Number(ms[1]) / 1000;
    else if (ms && cur.start == null) cur.start = Number(ms[1]) / 1000;
    if (end && !cur.inWord) cur.end = Number(end[1]) / 1000;
  }
  const out = lines.filter((l) => l.text && l.start != null).map((l) => ({
    t: l.start, end: l.end ?? l.start + 4, text: l.text, words: l.words.filter((w) => w.t != null && w.text),
  }));
  return out.some((l) => l.words.length >= 2) ? out : null;
}

function appLines(song) {
  const lines = [];
  for (const p of song.parts || []) for (const t of p.lyricsLines || []) if (String(t).trim()) lines.push(t.trim());
  return lines;
}

function matchRate(songLines, syncLines) {
  const aligned = alignSync(songLines, syncLines);
  const hit = aligned.filter(Boolean).length;
  return { hit, total: songLines.length, rate: songLines.length ? hit / songLines.length : 0 };
}

function candidates(rows, song, duration) {
  return rows.filter((r) => r.syncedLyrics && !r.instrumental && (r.duration || 0) >= 60).map((r) => {
    const artist = artistScore(song.artist, r.artistName);
    const title = titleScore(song.title, r.trackName);
    const durGap = duration && r.duration ? Math.abs(r.duration - duration) : null;
    let score = artist * 50 + title * 40;
    if (durGap != null) {
      if (durGap <= 4) score += 20;
      else if (durGap <= 12) score += 10;
      else if (durGap <= 25) score += 2;
      else score -= 25;
    }
    if (liveish(r.trackName) || liveish(r.albumName)) score -= 8;
    if (r.hasWordSync) score += 3;
    return { r, score, artist, title, durGap };
  }).filter((x) => x.artist >= 0.5 && x.title >= 0.62)
    .sort((a, b) => b.score - a.score);
}

function accept(songLines, lines, duration, recordDuration) {
  if (lines.length < 6) return { ok: false, reason: "poucas linhas" };
  const last = lines[lines.length - 1].t;
  const dur = recordDuration || duration;
  if (dur && last > dur + 8) return { ok: false, reason: "tempo passa da duração" };
  if (dur && last < dur * 0.45) return { ok: false, reason: "letra sincronizada curta demais" };
  const m = matchRate(songLines, lines);
  if (m.hit < 8 || m.rate < 0.55) return { ok: false, reason: "linhas não batem", match: m };
  return { ok: true, match: m };
}

fs.mkdirSync(OUT, { recursive: true });
const index = JSON.parse(fs.readFileSync(path.join(DATA, "index.json"), "utf8"));
const report = [];
for (let i = 0; i < index.songs.length; i++) {
  const meta = index.songs[i];
  const song = JSON.parse(fs.readFileSync(path.join(DATA, meta.file), "utf8"));
  const linesApp = appLines(song);
  process.stdout.write(`[${i + 1}/${index.songs.length}] ${meta.title} — ${meta.artist}\n`);
  try {
    const duration = await deezerDuration(meta.title, meta.artist);
    await sleep(200);
    let rows = await getJson("https://lrclib.net/api/search?" + new URLSearchParams({ track_name: meta.title, artist_name: meta.artist })) || [];
    await sleep(320);
    if (!rows.length) {
      rows = await getJson("https://lrclib.net/api/search?" + new URLSearchParams({ q: meta.artist + " " + meta.title })) || [];
      await sleep(320);
    }
    const ranked = candidates(rows, meta, duration);
    let saved = null;
    let reject = ranked.length ? "nenhum candidato passou na conferência" : "sem LRC do artista";
    for (const cand of ranked.slice(0, 5)) {
      if (duration && cand.durGap != null && cand.durGap > 25) { reject = "duração longe da gravação"; continue; }
      const wordLines = cand.r.hasWordSync ? parseWords(cand.r.lyricsfile) : null;
      const lines = wordLines || parseSynced(cand.r.syncedLyrics);
      const verdict = accept(linesApp, lines, duration, cand.r.duration);
      if (!verdict.ok) { reject = verdict.reason; continue; }
      saved = {
        id: meta.id,
        lrclibId: cand.r.id,
        artist: cand.r.artistName,
        track: cand.r.trackName,
        album: cand.r.albumName || "",
        duration: cand.r.duration || duration || null,
        wordSync: Boolean(wordLines),
        match: verdict.match,
        lines,
      };
      break;
    }
    const dest = path.join(OUT, meta.id + ".json");
    if (saved) {
      fs.writeFileSync(dest, JSON.stringify(saved) + "\n");
      report.push({ id: meta.id, title: meta.title, artist: meta.artist, ok: true, word: saved.wordSync, match: saved.match, track: saved.artist + " / " + saved.track, duration: saved.duration });
    } else {
      if (fs.existsSync(dest)) fs.unlinkSync(dest);
      report.push({ id: meta.id, title: meta.title, artist: meta.artist, ok: false, reason: reject });
    }
  } catch (e) {
    report.push({ id: meta.id, title: meta.title, artist: meta.artist, ok: false, reason: e.message });
  }
}
fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "scratch", "lrc-report.json"), JSON.stringify(report, null, 1));
const ok = report.filter((r) => r.ok);
console.log(`sincronizadas ${ok.length}/${report.length}; palavra ${ok.filter((r) => r.word).length}; linha ${ok.filter((r) => !r.word).length}; sem ${report.length - ok.length}`);
