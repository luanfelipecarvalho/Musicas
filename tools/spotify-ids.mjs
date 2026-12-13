#!/usr/bin/env node
/**
 * Resolve o spotifyTrackId oficial de cada música em app/data.
 *
 * Não precisa de conta nem de client id. O embed público do Spotify entrega um
 * token anônimo (https://open.spotify.com/embed-podcast/api/token) que a Web API
 * aceita. A gravação é escolhida pelo ISRC da Deezer (api.deezer.com, sem chave)
 * e conferida na busca do Spotify; se o ISRC não casar, usa a busca por texto.
 *
 *   node tools/spotify-ids.mjs                 grava ids novos
 *   node tools/spotify-ids.mjs --dry           só imprime o casamento
 *   node tools/spotify-ids.mjs --force         refaz quem já tem id
 *   node tools/spotify-ids.mjs --id boate-azul só essa música
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "app", "data");
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
const ACCEPT = 78;
const STOP = new Set(["e", "de", "da", "do", "das", "dos", "a", "o", "os", "as", "part", "feat", "ft", "com", "the"]);

function parseArgs(argv) {
  const o = { dry: false, force: false, ids: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry") o.dry = true;
    else if (a === "--force") o.force = true;
    else if (a === "--id") o.ids.push(argv[++i]);
    else if (a === "-h" || a === "--help") o.help = true;
    else throw new Error("Opção desconhecida: " + a);
  }
  return o;
}

const norm = (s) => String(s ?? "")
  .normalize("NFD").replace(/\p{M}/gu, "")
  .toLowerCase()
  .replace(/&/g, " e ")
  .replace(/[^a-z0-9]+/g, " ")
  .replace(/\s+/g, " ")
  .trim();

const tokens = (s) => norm(s).split(" ").filter((t) => t && !STOP.has(t));
const isMedley = (title) => /\/|pot-pourri|pout-pourri|medley/i.test(title);
const badEdition = (title) => /\b(karaoke|cover|tribute|playback|instrumental|remix)\b/.test(norm(title));

function coreTitle(title) {
  return norm(title)
    .replace(/\b(ao vivo|live|acustico|deluxe|remaster|remastered|bonus track|bonus)\b/g, " ")
    .replace(/\bpart\b.*$/, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Quanto o candidato parece a música pedida. >= ACCEPT grava. */
export function scoreMatch(queryTitle, queryArtist, candTitle, candArtist, candAlbum = "") {
  const qt = norm(queryTitle);
  const ct = norm(candTitle);
  const qCore = coreTitle(queryTitle);
  const cCore = coreTitle(candTitle);
  const qa = tokens(queryArtist);
  const ca = new Set(tokens(candArtist));
  let score = 0;
  if (ct === qt || (qCore && qCore === cCore)) score += 62;
  else if (qCore && (cCore.startsWith(qCore) || qCore.startsWith(cCore))) score += 48;
  else if (qCore && (cCore.includes(qCore) || qCore.includes(cCore))) score += 32;
  else {
    const qtks = new Set(tokens(qCore));
    const ctks = tokens(cCore);
    const hit = ctks.filter((t) => qtks.has(t)).length;
    score += Math.round(40 * hit / Math.max(qtks.size, 1));
  }
  const artistHit = qa.filter((t) => ca.has(t)).length;
  score += Math.round(42 * artistHit / Math.max(qa.length, 1));
  if (qa.length && artistHit === 0) score -= 55;
  const extras = tokens(candArtist).filter((t) => !qa.includes(t)).length;
  score -= Math.min(24, extras * 8);
  // O primeiro crédito tem que ser o artista do repertório; participação vem depois.
  const first = tokens(String(candArtist).split(",")[0]);
  const missingLead = first.filter((t) => !qa.includes(t)).length;
  if (missingLead) score -= 40 * missingLead;
  const edition = norm(candTitle + " " + candAlbum);
  if (badEdition(edition) && !badEdition(queryTitle)) score -= 80;
  if (/\bao vivo\b|\blive\b/.test(edition) && !/\bao vivo\b|\blive\b/.test(qt)) score -= 6;
  if (isMedley(queryTitle)) {
    const parts = queryTitle.split("/").map(coreTitle).filter((p) => p.length > 2);
    const hit = parts.filter((p) => cCore.includes(p)).length;
    if (parts.length > 1 && hit < 2) score -= 46;
    else score += 12;
  }
  return score;
}

async function getJson(url, headers) {
  const res = await fetch(url, { headers: { "user-agent": UA, accept: "application/json", ...headers } });
  if (res.status === 429) {
    await new Promise((r) => setTimeout(r, 2000));
    return getJson(url, headers);
  }
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { raw: text.slice(0, 180) }; }
  if (!res.ok) {
    const err = new Error("HTTP " + res.status + " " + url.split("?")[0]);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

let token = null;
let tokenAt = 0;
async function spotifyToken() {
  if (token && Date.now() - tokenAt < 20 * 60 * 1000) return token;
  const body = await getJson("https://open.spotify.com/embed-podcast/api/token");
  token = body.accessToken;
  tokenAt = Date.now();
  if (!token) throw new Error("Token anônimo do embed Spotify não veio");
  return token;
}

async function spotifyGet(url) {
  const run = async () => getJson(url, { authorization: "Bearer " + await spotifyToken() });
  try { return await run(); }
  catch (e) {
    if (e.status === 401) { token = null; return run(); }
    throw e;
  }
}

async function deezerCandidates(title, artist) {
  const q = title + " " + artist;
  const url = "https://api.deezer.com/search?limit=8&q=" + encodeURIComponent(q);
  const body = await getJson(url);
  return (body.data || []).map((t) => ({
    title: t.title,
    artist: t.artist?.name || "",
    isrc: t.isrc || null,
    album: t.album?.title || "",
  }));
}

async function spotifyByIsrc(isrc) {
  const body = await spotifyGet("https://api.spotify.com/v1/search?type=track&limit=5&market=BR&q=" + encodeURIComponent("isrc:" + isrc));
  return (body.tracks?.items || []).map(spotifyTrack);
}

async function spotifyByText(title, artist) {
  const q = `track:${title} artist:${artist}`;
  const body = await spotifyGet("https://api.spotify.com/v1/search?type=track&limit=6&market=BR&q=" + encodeURIComponent(q));
  return (body.tracks?.items || []).map(spotifyTrack);
}

function spotifyTrack(t) {
  return {
    id: t.id,
    title: t.name,
    artist: (t.artists || []).map((a) => a.name).join(", "),
    album: t.album?.name || "",
  };
}

function best(title, artist, list) {
  let top = null;
  for (const c of list) {
    const score = scoreMatch(title, artist, c.title, c.artist, c.album);
    if (!top || score > top.score) top = { ...c, score };
  }
  return top;
}

export async function resolveTrack(title, artist) {
  const deezer = await deezerCandidates(title, artist);
  const deezerBest = best(title, artist, deezer);
  if (deezerBest && deezerBest.score >= ACCEPT && deezerBest.isrc) {
    const viaIsrc = await spotifyByIsrc(deezerBest.isrc);
    const hit = best(title, artist, viaIsrc);
    if (hit && hit.score >= ACCEPT) return { ...hit, via: "isrc", isrc: deezerBest.isrc };
  }
  const viaText = await spotifyByText(title, artist);
  const hit = best(title, artist, viaText);
  if (hit && hit.score >= ACCEPT) return { ...hit, via: "text", isrc: null };
  return null;
}

function insertTrack(song, id) {
  const out = {};
  let placed = false;
  for (const [k, v] of Object.entries(song)) {
    if (k === "spotifyTrackId") continue;
    if (k === "spotifyUrl") {
      out.spotifyTrackId = id;
      out.spotifyUrl = id ? "https://open.spotify.com/track/" + id : null;
      placed = true;
      continue;
    }
    out[k] = v;
  }
  if (!placed) {
    out.spotifyTrackId = id;
    out.spotifyUrl = id ? "https://open.spotify.com/track/" + id : null;
  }
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n/, "").replace(/^\/\*\*?/, ""));
    return;
  }
  const indexPath = path.join(DATA, "index.json");
  const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  const want = new Set(opts.ids);
  const rows = [];
  let matched = 0, fallback = 0, skipped = 0;
  for (const meta of index.songs) {
    if (want.size && !want.has(meta.id)) continue;
    const file = path.join(DATA, meta.file);
    const song = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!opts.force && /^[A-Za-z0-9]{22}$/.test(song.spotifyTrackId || "")) {
      skipped++;
      rows.push({ id: meta.id, status: "skip", track: song.spotifyTrackId });
      continue;
    }
    let hit = null, err = null;
    try { hit = await resolveTrack(meta.title, meta.artist); }
    catch (e) { err = e.message; }
    if (hit) {
      matched++;
      const next = insertTrack(song, hit.id);
      if (!opts.dry) fs.writeFileSync(file, JSON.stringify(next, null, 1));
      meta.spotifyTrackId = hit.id;
      meta.spotifyUrl = "https://open.spotify.com/track/" + hit.id;
      rows.push({ id: meta.id, status: "ok", score: hit.score, via: hit.via, title: hit.title, artist: hit.artist, track: hit.id });
      console.log("ok  ", meta.title, "→", hit.title, "·", hit.artist, `(${hit.score} ${hit.via})`);
    } else {
      fallback++;
      if (!opts.dry && opts.force) fs.writeFileSync(file, JSON.stringify(insertTrack(song, null), null, 1));
      if (!opts.dry) { meta.spotifyTrackId = null; meta.spotifyUrl = null; }
      rows.push({ id: meta.id, status: err ? "err" : "fallback", err, title: meta.title, artist: meta.artist });
      console.log(err ? "ERR " : "—   ", meta.title, "·", meta.artist, err || "");
    }
  }
  if (!opts.dry) {
    for (const meta of index.songs) {
      if (!("spotifyTrackId" in meta)) meta.spotifyTrackId = null;
    }
    fs.writeFileSync(indexPath, JSON.stringify(index, null, 1));
  }
  console.log(`\n${matched} com id, ${fallback} sem casamento, ${skipped} já resolvidas`);
  const report = path.join(ROOT, "scratch", "spotify-ids.json");
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(report, JSON.stringify(rows, null, 1));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch((e) => { console.error(e); process.exit(1); });
