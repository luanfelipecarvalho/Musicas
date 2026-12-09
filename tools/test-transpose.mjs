import assert from "node:assert/strict";
import { transposeChord, keyList, semitonesBetween, preferFlats, parseKey } from "../app/js/transpose.js";
const T = (c, s, k) => transposeChord(c, ((s % 12) + 12) % 12, preferFlats(k));
const cases = [
  ["Fm", 2, "Dm", "Gm"], ["Bb", 2, "Dm", "C"], ["C7", 2, "Dm", "D7"], ["G", 2, "Dm", "A"], ["Ab", 2, "Dm", "Bb"],
  ["C/G", 2, "Dm", "D/A"], ["Am7/G", 2, "Dm", "Bm7/A"], ["D7M(9)/F#", 2, "Dm", "E7M(9)/Ab"],
  ["F#m7(b5)", 1, "Dm", "Gm7(b5)"], ["Bbº", 3, "F", "Dbº"], ["C4", 0, "C", "C4"], ["E5+", 7, "B", "B5+"],
  ["C", 1, "C#", "C#"], ["Cm", 1, "C#m", "C#m"], ["G", 1, "Ab", "Ab"], ["Em", 3, "Gm", "Gm"], ["B7", 1, "C", "C7"],
  ["C", 12, "C", "C"], ["C", -2, "Bb", "Bb"],
];
for (const [c, s, k, want] of cases) assert.equal(T(c, s, k), want, c + " +" + s + " em " + k);
assert.equal(keyList("Cm").length, 12);
assert.equal(keyList("Cm")[0], "Cm");
assert.equal(keyList("E")[4], "E");
assert.equal(semitonesBetween("Cm", "Dm"), 2);
assert.equal(semitonesBetween("Dm", "Cm"), 10);
assert.equal(parseKey("F#m").index, 6);
console.log("transpose: ok (" + cases.length + " casos)");
