import { alignHeard, closeEnough, splitWords } from "../app/js/karaoke.js";

let failures = 0;
function eq(a, b, msg) {
  if (a !== b) { failures++; console.log("  FAIL " + msg + " esperado " + b + " obtido " + a); }
  else console.log("  ok   " + msg);
}

const lyric = splitWords("Doente de amor procurei remédio na vida noturna Doente de amor procurei remédio").map((w) => w.norm);

eq(closeEnough("remedio", "remedio"), true, "palavra igual");
eq(closeEnough("remedio", "remedi"), true, "final cortado");
eq(closeEnough("amor", "ramo"), false, "palavra diferente");

eq(alignHeard(lyric, 0, ["doente", "de", "amor"]), 2, "começo da letra");
eq(alignHeard(lyric, 2, ["procurei", "remedio"]), 4, "segue em frente");
eq(alignHeard(lyric, 0, ["doenti", "di", "amo"]), 2, "tolera reconhecimento torto");
eq(alignHeard(lyric, 4, ["doente", "de", "amor"]), 10, "repete o refrão só para a frente");
eq(alignHeard(lyric, 5, ["doente", "de", "amor", "procurei"]), 11, "pula para a repetição seguinte");
const stayed = alignHeard(lyric, 10, ["na", "vida", "noturna"]);
eq(stayed == null || stayed >= 10, true, "não volta para o trecho anterior");
eq(alignHeard(lyric, 0, ["violao", "musica"]), null, "ruído não move a letra");

console.log(failures ? "\n" + failures + " falha(s)" : "\nkaraokê ok");
process.exit(failures ? 1 : 0);
