/* Alinha a letra sincronizada às linhas que o app já mostra. */

export function normLine(s) {
  return String(s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function score(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 100;
  if (a.includes(b) || b.includes(a)) return 82;
  const ta = a.split(" ");
  const tb = new Set(b.split(" "));
  const hit = ta.filter((w) => tb.has(w)).length;
  return Math.round((100 * hit) / Math.max(ta.length, tb.size));
}

/** lines: textos do app, na ordem. syncLines: {t, end, text, words}. Devolve um tempo por linha do app, ou null. */
export function alignSync(lines, syncLines) {
  const used = new Set();
  let cursor = 0;
  return lines.map((text) => {
    const want = normLine(text);
    let best = -1;
    let bestScore = 0;
    const from = Math.max(0, cursor - 1);
    const to = Math.min(syncLines.length, cursor + 8);
    for (let i = from; i < to; i++) {
      if (used.has(i)) continue;
      const sc = score(want, normLine(syncLines[i].text));
      if (sc > bestScore) { bestScore = sc; best = i; }
    }
    if (bestScore < 62) {
      for (let i = 0; i < syncLines.length; i++) {
        if (used.has(i)) continue;
        const sc = score(want, normLine(syncLines[i].text));
        if (sc > bestScore) { bestScore = sc; best = i; }
      }
    }
    if (best < 0 || bestScore < 62) return null;
    used.add(best);
    cursor = best + 1;
    return syncLines[best];
  });
}

export function wordIndexAt(line, wordCount, time) {
  if (!wordCount) return 0;
  if (line?.words?.length === wordCount) {
    let idx = 0;
    for (let i = 0; i < line.words.length; i++) if (time >= line.words[i].t) idx = i;
    return idx;
  }
  const start = line?.t ?? 0;
  const end = Math.max(start + 0.4, line?.end ?? start + 3);
  const p = Math.min(0.999, Math.max(0, (time - start) / (end - start)));
  return Math.min(wordCount - 1, Math.floor(p * wordCount));
}
