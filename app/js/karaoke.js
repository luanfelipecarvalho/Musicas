/* Karaokê: alinha o que foi ouvido com a letra, sem voltar trecho. */

export function normWord(s) {
  return String(s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function splitWords(text) {
  const out = [];
  const re = /[A-Za-zÀ-ÿ0-9]+/g;
  let m;
  while ((m = re.exec(String(text || "")))) {
    const norm = normWord(m[0]);
    if (norm) out.push({ raw: m[0], norm, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

function lev(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = a[i - 1] === b[j - 1] ? diag : 1 + Math.min(diag, prev[j], prev[j - 1]);
      diag = tmp;
    }
  }
  return prev[b.length];
}

export function closeEnough(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const n = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) < 3) return false;
  if ((a.startsWith(b) || b.startsWith(a)) && Math.abs(a.length - b.length) <= 2) return true;
  return lev(a, b) <= (n >= 7 ? 2 : 1);
}

export function syllables(word) {
  const v = normWord(word).match(/[aeiou]+/g);
  return Math.max(1, v ? v.length : 1);
}

function matchFrom(lyric, start, heard) {
  let li = start;
  let matched = 0;
  let strong = 0;
  let end = start - 1;
  let skips = 0;
  for (const h of heard) {
    let found = -1;
    for (let look = 0; look <= 1 && li + look < lyric.length; look++) {
      if (closeEnough(lyric[li + look], h)) { found = li + look; break; }
    }
    if (found < 0) {
      skips++;
      if (skips > 1) break;
      continue;
    }
    if (h.length >= 3) matched++;
    if (h.length >= 4) strong++;
    end = found;
    li = found + 1;
    skips = 0;
  }
  return { matched, strong, end };
}

/** Devolve o índice da última palavra casada, sempre >= cursor. null se não houver encaixe seguro. */
export function alignHeard(lyric, cursor, heard) {
  const tail = heard.filter(Boolean).slice(-6);
  if (!tail.length || !lyric.length) return null;
  const from = Math.max(0, cursor);
  let best = null;
  const consider = (start, need) => {
    const hit = matchFrom(lyric, start, tail);
    if (hit.matched < need || hit.strong < 1 || hit.end < from) return;
    if (!best || hit.matched > best.matched || (hit.matched === best.matched && hit.end < best.end)) best = hit;
  };
  const localEnd = Math.min(lyric.length, from + 22);
  for (let start = from; start < localEnd; start++) consider(start, 2);
  if (!best || best.matched < 3) {
    for (let start = localEnd; start < lyric.length; start++) consider(start, 3);
  }
  return best ? best.end : null;
}
