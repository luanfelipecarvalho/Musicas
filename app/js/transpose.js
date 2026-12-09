/* Transposição de cifras (notação brasileira: C, C#, Db, Cm, C7M, Cº, C4, C/G, D7M(9)/F# ...). */
const SHARP = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
const INDEX = { C: 0, "B#": 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, Fb: 4, "E#": 5, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11, Cb: 11 };

export const MAJOR_KEYS = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
export const MINOR_KEYS = ["Cm", "C#m", "Dm", "D#m", "Em", "Fm", "F#m", "Gm", "G#m", "Am", "Bbm", "Bm"];

export function parseKey(key) {
  const m = String(key).trim().match(/^([A-G][#b]?)(m)?$/);
  if (!m) throw new Error("Tom inválido: " + key);
  return { root: m[1], minor: !!m[2], index: INDEX[m[1]] };
}

/** 12 tons do mesmo modo; o tom original entra com a grafia dele. */
export function keyList(original) {
  const k = parseKey(original);
  const list = (k.minor ? MINOR_KEYS : MAJOR_KEYS).slice();
  list[k.index] = original;
  return list;
}

export function semitonesBetween(fromKey, toKey) {
  return (((parseKey(toKey).index - parseKey(fromKey).index) % 12) + 12) % 12;
}

/** Tons com bemol (F, Bb, Eb, Ab, Db, Gb; Dm, Gm, Cm, Fm, Bbm, Ebm) escrevem bemóis; os demais, sustenidos. */
export function preferFlats(key) {
  const k = parseKey(key);
  if (k.root.includes("b")) return true;
  if (k.root.includes("#")) return false;
  return k.minor ? ["D", "G", "C", "F"].includes(k.root) : k.root === "F";
}

function shiftNote(note, semis, flats) {
  const idx = INDEX[note];
  if (idx === undefined) return note;
  return (flats ? FLAT : SHARP)[(((idx + semis) % 12) + 12) % 12];
}

/** Transpõe fundamental e baixo (/X); mantém qualidade e extensões intactas. */
export function transposeChord(chord, semis, flats) {
  if (!semis) return chord;
  return chord.replace(/(^|\/)([A-G][#b]?)/g, (_all, pre, note) => pre + shiftNote(note, semis, flats));
}
