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
  if (n.startsWith("romant")) return "romantico";
  return null;
}

export function normalizeKey(k) {
  // "Bb (com forma de A)" = tom real Bb com capotraste; a cifra está escrita na forma de A -> usar a forma
  const forma = String(k || "").match(/forma\s+de\s+([A-G][#b♯♭]?m?)/i);
  const m = (forma ? forma[1] : String(k || "")).trim().match(/^([A-G])([#b♯♭]?)(m?)/);
  if (!m) return null;
  return m[1] + m[2].replace("♯", "#").replace("♭", "b") + m[3];
}

/** Uma linha de texto com marcadores de acorde -> {plain, chords:[{chord,col}]} */
function splitMarkers(line) {
  let plain = "";
  const chords = [];
  const ranges = []; // posições dos acordes marcados dentro de plain
  for (let i = 0; i < line.length; i++) {
    if (line[i] === CH_START) {
      const end = line.indexOf(CH_END, i);
      const chord = line.slice(i + 1, end);
      chords.push({ chord, col: plain.length });
      ranges.push([plain.length, plain.length + chord.length]);
      plain += chord;
      i = end;
    } else plain += line[i];
  }
  return { plain, chords, ranges };
}

const inRanges = (ranges, a, b) => ranges.some(([x, y]) => a < y && b > x);

/** Remove restos de tablatura colados na linha (ex.: "E|--------", "G|- ") fora dos acordes marcados. */
function stripTabFragments(line) {
  const { plain, ranges } = line;
  const cuts = [];
  const re = /[A-Ga-g]\s?\|[-\d\/\\hpbrx~^()<>| \t]*|\|(?:[-\d\/\\hpbrx~^()<>]{2,}[-\d\/\\hpbrx~^()<>| \t]*)/g;
  // acorde marcado seguido de "|" (corda de tablatura marcada como acorde, ex.: [E]|--------)
  for (const [a, b] of ranges) {
    if (plain[b] === "|") {
      const m2 = plain.slice(b).match(/^\|[-\d\/\\hpbrx~^()<>|]*/);
      cuts.push([a, b + m2[0].length]);
    }
  }
  let m;
  while ((m = re.exec(plain))) {
    if (!inRanges(ranges, m.index, m.index + m[0].length)) cuts.push([m.index, m.index + m[0].length]);
  }
  if (!cuts.length) return line;
  let out = "", chords = [], nr = [], pos = 0;
  const shift = (i) => cuts.reduce((acc, [a, b]) => acc + (b <= i ? b - a : 0), 0);
  const removed = (i) => cuts.some(([a, b]) => i >= a && i < b);
  for (let i = 0; i < plain.length; i++) if (!removed(i)) out += plain[i];
  line.chords.forEach((c, k) => {
    const [a, b] = ranges[k];
    if (removed(a)) return; // acorde que fazia parte da tablatura
    chords.push({ chord: c.chord, col: c.col - shift(c.col) });
    nr.push([a - shift(a), b - shift(b)]);
  });
  return { plain: out, chords, ranges: nr };
}

/** Linha só com acordes (e separadores como parênteses, "-", "|", ":", rótulos "Base solo 1:", "(Riff)") */
function isChordOnlyLine(line) {
  if (!line.chords.length) return false;
  const mask = new Array(line.plain.length).fill(false);
  for (const [a, b] of line.ranges) for (let i = a; i < b; i++) mask[i] = true;
  let rest = "";
  for (let i = 0; i < line.plain.length; i++) if (!mask[i]) rest += line.plain[i];
  rest = rest.replace(/\((?:riff|solo|intro|base|refr[aã]o|bis|final|pausa|passagem|frase)[^)]*\)/gi, " ");
  rest = rest.replace(/\b(?:base\s+(?:do\s+)?solo(?:\s*\d+)?|solo(?:\s*\d+)?|intro|riff|final|refr[aã]o)\s*:/gi, " ");
  rest = rest.replace(/(^|\s)(?:riff|solo|intro|final)(?:\s*\d+)?(?=\s|$)|frase(?:\s*\d+)?(?=\s|$)/gi, " "); // rotulo solto Riff numa linha so de acordes
  rest = rest.replace(/\(\s*\d+\s*x\s*\)/gi, " "); // "(2x)"
  return /^[\s()\[\]|:\-–—,.=]*$/.test(rest);
}

const CHORD_TXT = "[A-G][#b]?(?:(?:m|M|maj|min|dim|aug|sus|add|°|º|\\d|\\+|\\-|\\([^)]*\\))*)(?:\\/[A-G][#b]?)?";
const JUNK_LINE = new RegExp("^\\s*(?:={3,}|-{4,}|_{3,}|(intro|solo|final)\\s*\\d*|tom\\s*(?:->|=>|:)\\s*[A-G][#b]?m?|solo\\s*\\d*|parte\\s+\\d+\\s+de\\s+\\d+(?:\\s*\\([^)]*\\))?|\\((?:solo|intro|refr[aã]o|final|bis|instrumental|outra maneira)[^)]*\\)|\\((?:viol[aã]o|guitarra|voz)\\s*\\d*\\)(?:\\s+" + CHORD_TXT + ")*|base\\s+(?:d[oae]\\s+)?solo(?:\\s*\\d+)?\\s*:(?:\\s+" + CHORD_TXT + ")*|[↓↑\\s]+|<-(?:\\s*\\d+\\.?\\s*parte)?)\\s*$", "i");

const CAPO_NOTE = /^\s*\((?:para tocar|use o capotraste|com capotraste)[^)]*capotraste[^)]*\)\s*$/i;
const SECTION_LABEL = /^\s*(repete\s+)?((?:(?:primeir|segund|terceir|quart)a\s+parte)|(?:pr[eé][- ]?refr[aã]o)|refr[aã]o(?:\s+final)?|intro(?:du[cç][aã]o)?|final|solo|ponte|coro)\s*:?\s*$/i;
const SECTION_PREFIX = /^\s*((?:(?:primeir|segund|terceir|quart)a\s+parte)|(?:pr[eé][- ]?refr[aã]o)|refr[aã]o(?:\s+final)?|intro(?:du[cç][aã]o)?|final|solo|ponte|coro)\s*:\s*/i;
const isAnnotation = (t) => /^\s*\((?:refr[aã]o|coro)\b/i.test(t);
const isJunkText = (t) => JUNK_LINE.test(t) && !isAnnotation(t);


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
    const cleaned = stripTabFragments(lines[i]);
    if (cleaned !== lines[i]) { lines[i] = cleaned; ({ plain, chords } = cleaned); }
    if (!plain.trim()) { blanks++; continue; }
    if (!chords.length && CAPO_NOTE.test(plain)) continue;
    const sm = !chords.length && plain.match(SECTION_LABEL);
    if (sm) {
      const nm = sm[2].trim().replace(/:$/, "");
      if (/^repete\b/i.test(sm[1] || "")) { push({ chords: [], lyric: plain.trim() }); continue; }
      startPart(nm.charAt(0).toUpperCase() + nm.slice(1).toLowerCase());
      blanks = 0;
      continue;
    }
    const sp = chords.length && plain.match(SECTION_PREFIX);
    if (sp && sp.index === 0) {
      const nm = sp[1].trim();
      startPart(nm.charAt(0).toUpperCase() + nm.slice(1).toLowerCase());
      const shift = sp[0].length;
      plain = plain.slice(shift);
      chords = chords.map((c) => ({ chord: c.chord, col: c.col - shift })).filter((c) => c.col >= 0);
      lines[i] = { plain, chords, ranges: (lines[i].ranges || []).map(([a, b]) => [a - shift, b - shift]).filter(([a]) => a >= 0) };
      blanks = 0;
    }
    if (!chords.length && isJunkText(plain)) continue; // separadores, "Tom -> C", "SOLO 1", "Parte 2 de 2"
    const m = plain.match(LABEL);
    if (m) {
      const name = m[1].trim();
      blanks = 0;
      if (/^tab\b|tablatura/i.test(name)) continue;
      startPart(name);
      const shift = plain.length - m[2].length;
      plain = m[2];
      chords = chords.map((c) => ({ chord: c.chord, col: c.col - shift })).filter((c) => c.col >= 0);
      lines[i] = { plain, chords, ranges: (lines[i].ranges || []).map(([a, b]) => [a - shift, b - shift]).filter(([a]) => a >= 0) };
      if (!plain.trim()) continue;
    }
    if (TAB_LINE.test(plain) && !chords.length && /[-]{3,}/.test(plain)) continue; // tablatura solta
    const onlyChords = isChordOnlyLine(lines[i]);
    if (onlyChords) {
      const next = lines[i + 1];
      const nm = next && next.plain.trim() && !next.chords.length && !LABEL.test(next.plain) && !isJunkText(next.plain) && !/^\s*\([^)]*\)\s*$/.test(next.plain);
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

const cleanChorus = (t) => String(t || "").replace(/_+/g, "").replace(/\s+/g, " ").trim();
const isAnnotationLine = (t) => /^\s*[\(\[][^\)\]]*[\)\]]\s*$/.test(t) || /^\s*(={3,}|-{4,})\s*$/.test(t);

/**
 * Primeira linha do refrão para a lista inicial.
 * 1) parte chamada Refrão/Coro; 2) linha "(refrão ...)" seguida da letra; 3) estrofe (entre linhas em branco)
 * que se repete na música; 4) primeira linha de letra.
 */
export function chorusFirstLine(parts) {
  const usable = (t) => t && !isAnnotationLine(t);
  const p = parts.find((x) => /^(refrao|coro|chorus)/.test(normalizeText(x.name)) && x.lyricsLines.some(usable));
  if (p) return cleanChorus(p.lyricsLines.find(usable));
  const all = parts.flatMap((x) => x.chordLines);
  for (let i = 0; i < all.length; i++) {
    if (isAnnotation(all[i].lyric) && !all[i].chords.length) {
      for (let j = i + 1; j < all.length; j++) {
        const t = all[j].lyric.trim();
        if (usable(t)) return cleanChorus(t);
      }
    }
  }
  // estrofes separadas por linha em branco (gap) ou troca de parte
  const stanzas = [];
  let curS = null;
  all.forEach((l, idx) => {
    const t = l.lyric.trim();
    const newPart = idx > 0 && false;
    if (!curS || l.gap) { curS = []; stanzas.push(curS); }
    if (usable(t)) curS.push(cleanChorus(t));
  });
  const sig = (st) => normalizeText(st.join(" ")).replace(/[^a-z0-9 ]/g, "");
  const counts = new Map();
  for (const st of stanzas) if (st.length >= 2) counts.set(sig(st), (counts.get(sig(st)) || 0) + 1);
  for (const st of stanzas) if (st.length >= 2 && counts.get(sig(st)) > 1) return st[0];
  for (const l of all) { const t = l.lyric.trim(); if (usable(t)) return cleanChorus(t); }
  return "";
}

export function parseTitleArtist(documentTitle) {
  // "Boate Azul - Bruno & Marrone - Cifra Club"
  const parts = String(documentTitle).split(" - ").map((s) => s.trim());
  if (parts.length >= 3) return { title: parts.slice(0, -2).join(" - "), artist: parts[parts.length - 2] };
  return { title: parts[0] || "", artist: "" };
}
