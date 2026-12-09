// Funções puras de parsing (sem rede, sem navegador): testáveis com HTML salvo.
const CH_START = "\u0001";
const CH_END = "\u0002";

export const slugify = (s) =>
  String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/&/g, " e ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export const normalizeText = (s) =>
  String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

export function normalizeStyle(s) {
  const n = normalizeText(s || "");
  if (n.startsWith("univ")) return "universitario";
  if (n.startsWith("raiz") || n.startsWith("raíz")) return "raiz";
  return null;
}

export function normalizeKey(k) {
  const m = String(k || "").trim().match(/^([A-G])([#b♯♭]?)(m?)/);
  if (!m) return null;
  return m[1] + m[2].replace("♯", "#").replace("♭", "b") + m[3];
}

/** Uma linha de texto com marcadores de acorde -> {plain, chords:[{chord,col}]} */
function splitMarkers(line) {
  let plain = "";
  const chords = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === CH_START) {
      const end = line.indexOf(CH_END, i);
      const chord = line.slice(i + 1, end);
      chords.push({ chord, col: plain.length });
      plain += chord;
      i = end;
    } else plain += line[i];
  }
  return { plain, chords };
}

const TAB_LINE = /^\s*[A-Ga-g]?\|?[-\d\/\\hpbrx~^()<>|\s]*\|[-\d\/\\hpbrx~^()<>|\s]*$/;
const LABEL = /^\s*\[([^\]]+)\]\s?(.*)$/;

/**
 * Texto da <pre> do Cifra Club (acordes marcados com \u0001...\u0002, sem tablaturas)
 * -> partes [{name, chordLines:[{chords, lyric, gap?}], lyricsLines}]
 */
export function parseCifraText(text) {
  const raw = text.replace(/\u200b/g, "").replace(/\r/g, "").split("\n");
  const parts = [];
  let cur = null;
  let skipping = false;
  let blanks = 0;
  const entries = []; // {part, entry, blankBefore}

  const startPart = (name) => {
    cur = { name, chordLines: [], lyricsLines: [] };
    parts.push(cur);
  };
  const push = (entry) => {
    if (!cur) startPart("");
    entries.push({ part: cur, entry, blankBefore: blanks });
    cur.chordLines.push(entry);
    blanks = 0;
  };

  const lines = raw.map((l) => splitMarkers(l));
  for (let i = 0; i < lines.length; i++) {
    let { plain, chords } = lines[i];
    if (!plain.trim()) { blanks++; continue; }
    const m = plain.match(LABEL);
    if (m) {
      const name = m[1].trim();
      skipping = /^tab\b|tablatura/i.test(name);
      blanks = 0;
      if (skipping) continue;
      startPart(name);
      const shift = plain.length - m[2].length;
      plain = m[2];
      chords = chords.map((c) => ({ chord: c.chord, col: c.col - shift })).filter((c) => c.col >= 0);
      if (!plain.trim()) continue;
    }
    if (skipping) continue;
    if (TAB_LINE.test(plain) && !chords.length && /[-]{3,}/.test(plain)) continue; // tablatura solta
    const onlyChords = chords.length > 0 && plain.replace(/\s+/g, "") === chords.map((c) => c.chord).join("");
    if (onlyChords) {
      const next = lines[i + 1];
      const nm = next && next.plain.trim() && !next.chords.length && !LABEL.test(next.plain);
      if (nm && !TAB_LINE.test(next.plain)) {
        push({ chords: chords.map((c) => ({ chord: c.chord, col: c.col })), lyric: next.plain.replace(/\s+$/, "") });
        i++;
      } else {
        const first = chords[0].col;
        push({ chords: chords.map((c) => ({ chord: c.chord, col: c.col - first })), lyric: "" });
      }
    } else {
      push({ chords: chords.map((c) => ({ chord: c.chord, col: c.col })), lyric: plain.replace(/\s+$/, "") });
    }
  }

  // quebras de estrofe: mais linhas em branco do que o espaçamento típico da música
  const counts = new Map();
  entries.forEach((e, idx) => {
    if (idx > 0 && entries[idx - 1].part === e.part) counts.set(e.blankBefore, (counts.get(e.blankBefore) || 0) + 1);
  });
  let base = 0, best = -1;
  for (const [k, v] of counts) if (v > best || (v === best && k < base)) { best = v; base = k; }
  entries.forEach((e, idx) => {
    if (idx > 0 && entries[idx - 1].part === e.part && e.blankBefore > base) e.entry.gap = true;
  });

  for (const p of parts) p.lyricsLines = lyricsFromChordLines(p.chordLines);
  return parts.filter((p) => p.chordLines.length);
}

export function lyricsFromChordLines(chordLines) {
  const out = [];
  for (const l of chordLines) {
    const t = l.lyric.trim();
    if (!t) continue;
    if (l.gap && out.length && out[out.length - 1] !== "") out.push("");
    out.push(t);
  }
  return out;
}

/** Letras.mus.br: estrofes (cada uma = lista de linhas) -> partes só com letra */
export function partsFromStanzas(stanzas) {
  const clean = stanzas.map((s) => s.map((l) => l.trim()).filter(Boolean)).filter((s) => s.length);
  const sig = (s) => normalizeText(s.join(" ")).replace(/[^a-z0-9 ]/g, "");
  const seen = new Map();
  clean.forEach((s) => seen.set(sig(s), (seen.get(sig(s)) || 0) + 1));
  let n = 0;
  return clean.map((s) => {
    const repeated = seen.get(sig(s)) > 1;
    return { name: repeated ? "Refrão" : "Estrofe " + ++n, chordLines: [], lyricsLines: s };
  });
}

export function chorusFirstLine(parts) {
  const p = parts.find((x) => /^(refrao|coro|chorus)/.test(normalizeText(x.name)) && x.lyricsLines.length);
  return p ? p.lyricsLines.find(Boolean) || "" : "";
}

export function parseTitleArtist(documentTitle) {
  // "Boate Azul - Bruno & Marrone - Cifra Club"
  const parts = String(documentTitle).split(" - ").map((s) => s.trim());
  if (parts.length >= 3) return { title: parts.slice(0, -2).join(" - "), artist: parts[parts.length - 2] };
  return { title: parts[0] || "", artist: "" };
}
