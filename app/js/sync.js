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
  let lastT = -1;
  return lines.map((text) => {
    const want = normLine(text);
    let best = -1;
    let bestScore = 0;
    let pair = false;
    const consider = (i, lineText, isPair) => {
      const sc = score(want, normLine(lineText));
      if (sc > bestScore) { bestScore = sc; best = i; pair = isPair; }
    };
    const scan = (from, to, reuse) => {
      for (let i = from; i < to; i++) {
        if (!reuse && used.has(i)) continue;
        if (reuse && syncLines[i].t + 0.4 < lastT) continue;
        consider(i, syncLines[i].text, false);
        if (i + 1 < syncLines.length && (reuse || !used.has(i + 1))) {
          if (!reuse || syncLines[i].t + 0.4 >= lastT) consider(i, syncLines[i].text + " " + syncLines[i + 1].text, true);
        }
      }
    };
    scan(Math.max(0, cursor - 1), Math.min(syncLines.length, cursor + 8), false);
    if (bestScore < 62) scan(0, syncLines.length, false);
    if (bestScore < 62) scan(0, syncLines.length, true);
    if (best < 0 || bestScore < 62) return null;
    used.add(best);
    if (pair) used.add(best + 1);
    cursor = best + (pair ? 2 : 1);
    const chosen = !pair ? syncLines[best] : (() => {
      const a = syncLines[best], b = syncLines[best + 1];
      return { t: a.t, end: b.end, text: a.text + " " + b.text, words: [...(a.words || []), ...(b.words || [])] };
    })();
    lastT = chosen.t;
    return chosen;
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
