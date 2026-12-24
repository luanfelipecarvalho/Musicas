// Testes ponta a ponta do app no Chromium headless + capturas de tela.
//   node tools/test-app.mjs        (roda tudo e salva PNGs em screenshots/)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer } from "./serve.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHOTS = path.join(ROOT, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });

// Dados fixos para os testes (Boate Azul real + 7 exemplos), independentes do repertório importado.
// O site publicado fica em https://<user>.github.io/Musicas/ — os testes usam o mesmo prefixo.
const BASE_PATH = "/Musicas";
const srv = createServer({ base: BASE_PATH, dataDir: path.join(ROOT, "tools", "test-fixtures", "data") });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const BASE = "http://127.0.0.1:" + srv.address().port + BASE_PATH + "/";
const swText = fs.readFileSync(path.join(ROOT, "app", "sw.js"), "utf8");
const SW_CACHE = "repertorio-" + (swText.match(/const VERSION = "([^"]+)"/) || [])[1];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });

let failures = 0;
const consoleErrors = [];
async function test(name, fn) {
  try { await fn(); console.log("  ok   " + name); }
  catch (e) { failures++; console.log("  FAIL " + name + "\n       " + String(e.message).split("\n").join("\n       ")); }
}
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "") + " esperado " + JSON.stringify(b) + " obtido " + JSON.stringify(a)); }
function ok(v, msg) { if (!v) throw new Error(msg || "falhou"); }

const WAKE_MOCK = function () {
  window.__wake = { requests: 0, released: 0 };
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: {
    request: async () => { window.__wake.requests++; const l = { released: false, release: async () => { l.released = true; window.__wake.released++; l.fire && l.fire(); }, addEventListener: (_t, f) => { l.fire = f; } }; return l; },
  } });
};

async function newPage(opts = {}) {
  const ctx = opts.ctx || await browser.newContext({ viewport: opts.viewport || { width: 1180, height: 820 }, deviceScaleFactor: opts.dsf || 1, serviceWorkers: opts.sw ? "allow" : "block" });
  await ctx.addInitScript(WAKE_MOCK);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push("console: " + m.text()); });
  return { ctx, page };
}
const titles = (page) => page.$$eval(".row-title", (els) => els.map((e) => e.textContent));
const hash = (page) => page.evaluate(() => location.hash);
const rep = (page, fn) => page.evaluate(fn);
async function waitHome(page) { await page.waitForSelector(".home .row"); }
async function waitSong(page, title) { await page.waitForFunction((t) => document.querySelector(".sh-title h1") && document.querySelector(".sh-title h1").textContent === t, title); }
async function openRow(page, id) { await page.click('.row[data-id="' + id + '"]'); await page.waitForSelector(".song-header"); }
async function setFilter(page, kind, sub) {
  await page.click('[data-menu="filter"].pill-btn');
  if (sub) { await page.click('[data-action="filter-sub"][data-sub="' + kind + '"]'); await page.click('[data-action="set-filter"][data-kind="' + kind + '"][data-value="' + sub + '"]'); }
  else await page.click('.menu [data-action="set-filter"][data-kind="' + kind + '"]');
}
async function setSort(page, kind) {
  await page.click('[data-menu="sort"].pill-btn');
  await page.click('.menu [data-action="set-sort"][data-sort="' + kind + '"]');
}

console.log("App:", BASE);

/* ------------------------------------------------------------ home, filtro e ordenação */
await test("home: 8 músicas, ordenação padrão por TOM, filtro TODAS, tema escuro", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE); await waitHome(page);
  eq((await titles(page)).length, 8);
  eq(await page.$$eval(".group-head .g-v", (e) => e.map((x) => x.textContent)), ["C", "Cm", "D", "E", "G", "A"]);
  eq(await page.$eval('[data-menu="sort"].pill-btn .label-v', (e) => e.textContent.toLowerCase()), "tom");
  eq(await page.$eval('[data-menu="filter"].pill-btn .label-v', (e) => e.textContent.toLowerCase()), "todas");
  eq(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
  eq(await page.$$eval(".row-chorus.placeholder .tag.exemplo", (e) => e.length), 7);
  eq(await page.$eval('.row[data-id="boate-azul"] .row-chorus', (e) => e.textContent), "“Sair de que jeito”");
  await ctx.close();
});

await test("filtro e ordenação: menus funcionam e persistem após recarregar", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE); await waitHome(page);
  await setFilter(page, "universitario");
  eq(await titles(page), ["Borboletas", "Temporal de Amor"]);
  await page.reload(); await waitHome(page);
  eq(await titles(page), ["Borboletas", "Temporal de Amor"], "persistência do filtro");
  await setFilter(page, "raiz");
  eq((await titles(page)).length, 6);
  await setFilter(page, "cantor", "Leandro & Leonardo");
  eq(await titles(page), ["Temporal de Amor", "Pense em Mim"]);
  await setFilter(page, "tom", "D");
  eq(await titles(page), ["Chalana", "Fio de Cabelo"]);
  await setFilter(page, "todas");
  eq((await titles(page)).length, 8);
  await setSort(page, "cantor");
  eq(await page.$$eval(".group-head .g-v", (e) => e.map((x) => x.textContent)), ["Almir Sater", "Bruno & Marrone", "Chitãozinho & Xororó", "Leandro & Leonardo", "Victor & Leo", "Zezé Di Camargo & Luciano"]);
  await setSort(page, "universitario");
  eq(await page.$$eval(".group-head .g-v", (e) => e.map((x) => x.textContent)), ["Universitário", "Raiz"]);
  await setSort(page, "raiz");
  eq(await page.$$eval(".group-head .g-v", (e) => e.map((x) => x.textContent)), ["Raiz", "Universitário"]);
  await page.reload(); await waitHome(page);
  eq(await page.$eval('[data-menu="sort"].pill-btn .label-v', (e) => e.textContent.toLowerCase()), "raiz", "persistência da ordenação");
  await setSort(page, "tom");
  eq(await page.evaluate(() => JSON.parse(localStorage.getItem("rep.sort"))), "tom");
  await ctx.close();
});

await test("busca na tela inicial filtra por título/cantor/trecho (sem acento)", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE); await waitHome(page);
  await page.fill("#search", "evidencias");
  eq(await titles(page), ["Evidências"]);
  await page.fill("#search", "sair de que");
  eq(await titles(page), ["Boate Azul"]);
  await page.fill("#search", "zzzz");
  ok(await page.$(".empty"), "estado vazio");
  await ctx.close();
});

/* ------------------------------------------------------------ navegação */
await test("navegação home → música → voltar; mantém a posição da lista", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE); await waitHome(page);
  await page.evaluate(() => window.scrollTo(0, 300));
  await page.click('.row[data-id="e-o-amor"]');
  await waitSong(page, "É o Amor");
  eq(await hash(page), "#/song/e-o-amor");
  ok(await page.$(".notice"), "aviso de exemplo");
  await page.click('[data-action="back"]');
  await waitHome(page);
  ok(["", "#/"].includes(await hash(page)), "hash da home");
  ok(Math.abs((await page.evaluate(() => window.scrollY)) - 300) < 5, "scroll restaurado");
  await openRow(page, "boate-azul");
  await page.goBack(); await waitHome(page);
  await ctx.close();
});

await test("abrir música direto pela URL e voltar (sem histórico)", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + "#/song/boate-azul?mode=cifra");
  await waitSong(page, "Boate Azul");
  ok(await page.$(".cline"), "cifra aberta");
  await page.click('[data-action="back"]');
  await waitHome(page);
  eq(await hash(page), "#/");
  await ctx.close();
});

/* ------------------------------------------------------------ próxima música */
await test("próxima música: topo e rodapé, ordem da lista, mantém LETRA/CIFRA, sem empilhar histórico", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE); await waitHome(page);
  const order = await titles(page);
  eq(order, ["Borboletas", "Boate Azul", "Chalana", "Fio de Cabelo", "Evidências", "É o Amor", "Temporal de Amor", "Pense em Mim"]);
  await openRow(page, "boate-azul");
  eq(await page.$eval(".next-btn .nb-title", (e) => e.textContent), "Chalana");
  eq(await page.$eval(".next-card .nc-title", (e) => e.textContent), "Chalana");
  const hist0 = await page.evaluate(() => history.length);
  await page.click('.next-btn[data-action="next"]');
  await waitSong(page, "Chalana");
  eq(await hash(page), "#/song/chalana?mode=letra");
  eq(await page.evaluate(() => history.length), hist0, "history não cresce");
  // em CIFRA, o modo continua CIFRA pelo botão de baixo
  await page.click('[data-action="back"]'); await waitHome(page);
  await openRow(page, "boate-azul");
  await page.click('[data-action="set-mode"][data-mode="cifra"]');
  await page.waitForSelector(".cline");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.click('.next-card[data-action="next"]');
  await waitSong(page, "Chalana");
  eq(await hash(page), "#/song/chalana?mode=cifra");
  eq(await page.evaluate(() => window.scrollY), 0, "abre no topo");
  // percorre a lista inteira até o fim
  const seen = ["Chalana"];
  while (await page.$('.next-btn[data-action="next"]')) {
    await page.click('.next-btn[data-action="next"]');
    const t = await page.$eval(".sh-title h1", (e) => e.textContent);
    if (t === seen[seen.length - 1]) await page.waitForTimeout(50);
    await page.waitForFunction((p) => document.querySelector(".sh-title h1").textContent !== p, seen[seen.length - 1]);
    seen.push(await page.$eval(".sh-title h1", (e) => e.textContent));
  }
  eq(seen, order.slice(2), "percorreu até o fim");
  eq(await page.$eval(".next-btn", (e) => e.disabled), true, "topo desabilitado");
  eq(await page.$eval(".next-btn .nb-k", (e) => e.textContent), "Fim da lista");
  eq(await page.$eval(".next-card", (e) => e.disabled), true, "rodapé desabilitado");
  await ctx.close();
});

await test("próxima música segue o FILTRO e a ORDENAÇÃO ativos", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE); await waitHome(page);
  await setFilter(page, "universitario");
  await openRow(page, "borboletas");
  eq(await page.$eval(".next-btn .nb-title", (e) => e.textContent), "Temporal de Amor");
  await page.click('[data-action="back"]'); await waitHome(page);
  await setFilter(page, "todas");
  await setSort(page, "cantor");
  const order = await titles(page);
  await openRow(page, await page.$eval(".row", (e) => e.dataset.id));
  eq(await page.$eval(".next-btn .nb-title", (e) => e.textContent), order[1]);
  await page.click('[data-action="back"]'); await waitHome(page);
  await setSort(page, "tom");
  await ctx.close();
});

await test("próxima música: não carrega a transposição da anterior; cada música guarda o seu tom", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await waitSong(page, "Boate Azul");
  await page.selectOption("#tom-select", "Dm");
  eq(await page.evaluate(() => window.__rep.state.current.key), "Dm");
  await page.click('.next-btn[data-action="next"]');
  await page.waitForSelector("#key-modal");
  await page.click('[data-action="save-default-key"]');
  await waitSong(page, "Chalana");
  eq(await page.evaluate(() => window.__rep.state.current.key), "D", "tom original da próxima");
  await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await page.reload(); await waitSong(page, "Boate Azul");
  eq(await page.$eval("#tom-select", (e) => e.value), "Dm", "tom salvo da própria música");
  await ctx.close();
});

await test("rolagem automática é interrompida ao pular para a próxima", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + "#/song/boate-azul?mode=letra"); await waitSong(page, "Boate Azul");
  await page.keyboard.press("Space");
  eq(await page.evaluate(() => window.__rep.auto.running), true);
  await page.click('.next-btn[data-action="next"]'); await waitSong(page, "Chalana");
  eq(await page.evaluate(() => window.__rep.auto.running), false);
  await ctx.close();
});

/* ------------------------------------------------------------ transposição */
await test("transposição: dropdown com 12 tons, acordes mudam e volta ao tom padrão", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await waitSong(page, "Boate Azul");
  const opts = await page.$$eval("#tom-select option", (o) => o.map((x) => x.value));
  eq(opts.length, 12); eq(opts[0], "Cm");
  const chords = () => page.$$eval(".prog:first-of-type .c, .section:nth-of-type(1) .prog .c", (els) => els.map((e) => e.textContent));
  eq((await chords()).slice(0, 4), ["Fm", "Bb", "Eb", "Cm"]);
  await page.selectOption("#tom-select", "Dm");
  eq((await chords()).slice(0, 4), ["Gm", "C", "F", "Dm"]);
  const first = await page.$$eval(".cline .c", (els) => els.map((e) => e.textContent.trim()).find(Boolean));
  eq(first, "Dm");
  eq(await page.$eval(".sh-sub .badge", (e) => e.textContent), "Dm");
  eq(await page.evaluate(() => localStorage.getItem("rep.key.boate-azul")), null, "trocar o tom ainda não grava o padrão");
  await page.selectOption("#tom-select", "C#m");
  eq((await chords()).slice(0, 4), ["F#m", "B", "E", "C#m"], "sustenidos em tom sustenido");
  // C7 -> C#7 ; alinhamento: o acorde começa na mesma coluna do texto
  const misaligned = await page.$$eval(".cline .seg", (segs) => segs.filter((s) => s.querySelector(".l").textContent.trim() && Math.abs(s.querySelector(".c").getBoundingClientRect().left - s.querySelector(".l").getBoundingClientRect().left) > 0.5).length);
  eq(misaligned, 0, "segmentos desalinhados");
  await page.click('[data-action="reset-key"]');
  eq(await page.$eval("#tom-select", (e) => e.value), "Cm");
  eq(await page.evaluate(() => localStorage.getItem("rep.key.boate-azul")), null);
  await ctx.close();
});

/* ------------------------------------------------------------ rolagem automática + teclado + wake lock */
await test("rolagem automática: play/pause, velocidade, teclas Espaço/↓/PageDown/→ e toque na letra", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + "#/song/boate-azul?mode=letra"); await waitSong(page, "Boate Azul");
  const running = () => page.evaluate(() => window.__rep.auto.running);
  const y = () => page.evaluate(() => window.scrollY);
  eq(await running(), false);
  await page.click(".auto-play");
  eq(await running(), true);
  await page.waitForTimeout(900);
  const y1 = await y(); ok(y1 > 8, "rolou " + y1);
  await page.click(".auto-play");
  eq(await running(), false);
  const y2 = await y(); await page.waitForTimeout(300); eq(await y(), y2, "parou");
  for (const key of ["Space", "ArrowDown", "PageDown", "ArrowRight"]) {
    await page.keyboard.press(key); eq(await running(), true, key + " liga");
    await page.keyboard.press(key); eq(await running(), false, key + " desliga");
  }
  // o botão com foco não deve duplicar a ação com Espaço
  await page.focus(".auto-play");
  await page.keyboard.press("Space"); await page.waitForTimeout(100); eq(await running(), true, "Espaço com botão focado");
  await page.keyboard.press("Space"); await page.waitForTimeout(100); eq(await running(), false);
  await page.click(".lline >> nth=2"); eq(await running(), true, "toque na letra liga");
  await page.click(".lline >> nth=2"); eq(await running(), false, "toque na letra desliga");
  // velocidade
  eq(await page.$eval("#spd-v", (e) => e.textContent), "4");
  await page.click('[data-action="speed-up"]'); await page.click('[data-action="speed-up"]');
  eq(await page.$eval("#spd-v", (e) => e.textContent), "6");
  eq(await page.evaluate(() => JSON.parse(localStorage.getItem("rep.speed"))), 6);
  await page.reload(); await waitSong(page, "Boate Azul");
  eq(await page.$eval("#spd-v", (e) => e.textContent), "6", "velocidade persistida");
  // mais rápido anda mais
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click('[data-action="speed-down"]'); await page.click('[data-action="speed-down"]'); await page.click('[data-action="speed-down"]'); await page.click('[data-action="speed-down"]'); await page.click('[data-action="speed-down"]');
  eq(await page.$eval("#spd-v", (e) => e.textContent), "1");
  await page.keyboard.press("Space"); await page.waitForTimeout(1000); await page.keyboard.press("Space");
  const slow = await y();
  await page.evaluate(() => window.scrollTo(0, 0));
  for (let i = 0; i < 9; i++) await page.click('[data-action="speed-up"]');
  eq(await page.$eval("#spd-v", (e) => e.textContent), "10");
  await page.keyboard.press("Space"); await page.waitForTimeout(1000); await page.keyboard.press("Space");
  const fast = await y();
  ok(fast > slow * 3, "velocidade 10 (" + fast + ") bem maior que 1 (" + slow + ")");
  await ctx.close();
});

await test("rolagem automática para sozinha no fim da música; não liga na tela inicial", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + "#/song/boate-azul?mode=letra"); await waitSong(page, "Boate Azul");
  for (let i = 0; i < 9; i++) await page.click('[data-action="speed-up"]');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight - window.innerHeight - 260));
  await page.keyboard.press("Space");
  await page.waitForFunction(() => !window.__rep.auto.running, null, { timeout: 8000 });
  const [yy, max] = await page.evaluate(() => [Math.round(window.scrollY), Math.round(document.documentElement.scrollHeight - window.innerHeight)]);
  ok(Math.abs(yy - max) <= 2, "parou no fim: " + yy + " / " + max);
  // no fim, Espaço não reinicia sozinho
  await page.keyboard.press("Space"); eq(await page.evaluate(() => window.__rep.auto.running), false);
  await page.click('[data-action="back"]'); await waitHome(page);
  await page.keyboard.press("Space"); await page.keyboard.press("ArrowDown");
  eq(await page.evaluate(() => window.__rep.auto.running), false, "ignorado na home");
  await ctx.close();
});

await test("Wake Lock: pede ao entrar na música e libera ao voltar para a lista", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE); await waitHome(page);
  eq(await page.evaluate(() => window.__wake.requests), 0);
  await openRow(page, "boate-azul");
  await page.waitForFunction(() => window.__wake.requests >= 1);
  eq(await page.evaluate(() => window.__rep.wake.sentinel !== null), true);
  await page.click('[data-action="back"]'); await waitHome(page);
  eq(await page.evaluate(() => window.__wake.released), 1);
  eq(await page.evaluate(() => window.__rep.wake.sentinel), null);
  await ctx.close();
});

/* ------------------------------------------------------------ tema */
await test("tema: escuro por padrão, alterna e persiste (home e música)", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE); await waitHome(page);
  eq(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
  await page.click('[data-action="toggle-theme"]');
  eq(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  await page.reload(); await waitHome(page);
  eq(await page.evaluate(() => document.documentElement.dataset.theme), "light", "persistiu");
  eq(await page.evaluate(() => document.querySelector('meta[name="theme-color"]').content), "#f7f5f1");
  await openRow(page, "boate-azul");
  eq(await page.evaluate(() => document.documentElement.dataset.theme), "light");
  await page.click('[data-action="toggle-theme"]');
  eq(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
  await ctx.close();
});


/* ------------------------------------------------------------ tom padrão por música (defaultKey) e estilo Romântico */
await test("defaultKey: abre a CIFRA no tom padrão, lista/ordenar/filtrar usam esse tom, original visível no dropdown", async () => {
  const { ctx, page } = await newPage();
  const patch = (j) => { j.defaultKey = "Dm"; j.style = "romantico"; return j; };
  await page.route("**/data/songs/boate-azul.json", async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, json: patch(await r.json()) }); });
  await page.route("**/data/index.json", async (route) => { const r = await route.fetch(); const j = await r.json(); patch(j.songs.find((s) => s.id === "boate-azul")); await route.fulfill({ response: r, json: j }); });
  await page.goto(BASE); await waitHome(page);
  eq(await page.$eval('.row[data-id="boate-azul"] .badge', (e) => e.textContent), "Dm", "badge da lista");
  eq(await page.$eval('.row[data-id="boate-azul"] .tag', (e) => e.textContent), "Romântico");
  ok(await page.$eval('.row[data-id="boate-azul"] .tag', (e) => e.classList.contains("romantico")), "cor própria do Romântico");
  ok((await page.$$eval(".group-head .g-v", (e) => e.map((x) => x.textContent))).includes("Dm"), "grupo Dm ao ordenar por tom");
  await setFilter(page, "tom", "Dm");
  eq(await titles(page), ["Boate Azul"]);
  await setFilter(page, "romantico");
  eq(await titles(page), ["Boate Azul"]);
  await setFilter(page, "todas");
  await setSort(page, "romantico");
  eq((await page.$$eval(".group-head .g-v", (e) => e.map((x) => x.textContent)))[0], "Romântico");
  await setSort(page, "tom");
  await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await page.reload(); await waitSong(page, "Boate Azul");
  eq(await page.$eval("#tom-select", (e) => e.value), "Dm", "abre no tom padrão");
  eq(await page.$eval('#tom-select option[value="Cm"]', (e) => e.textContent), "Cm (original)");
  eq(await page.$$eval(".cline .c", (els) => els.map((e) => e.textContent.trim()).find(Boolean)), "Dm", "acordes transpostos");
  ok(!(await page.$('[data-action="reset-key"]')), "sem botão de voltar quando está no tom padrão");
  await page.selectOption("#tom-select", "Cm");
  eq(await page.$eval('[data-action="reset-key"]', (e) => e.textContent.trim()), "Dm", "botão volta ao tom padrão");
  await page.click('[data-action="reset-key"]');
  eq(await page.$eval("#tom-select", (e) => e.value), "Dm");
  await ctx.close();
});

async function modalBox(page) {
  return page.evaluate(() => {
    const card = document.querySelector(".key-modal-card");
    const save = document.querySelector("[data-action='save-default-key']");
    const keep = document.querySelector("[data-action='keep-default-key']");
    const r = card.getBoundingClientRect();
    return {
      top: r.top, left: r.left, right: r.right, bottom: r.bottom,
      sh: save.getBoundingClientRect().height, kh: keep.getBoundingClientRect().height,
      iw: window.innerWidth, ih: window.innerHeight,
      theme: document.documentElement.dataset.theme,
      cardBg: getComputedStyle(card).backgroundColor,
      saveBg: getComputedStyle(save).backgroundColor,
      title: document.getElementById("key-modal-title").textContent,
    };
  });
}
function modalFits(box, label) {
  ok(box.top >= -0.5 && box.left >= -0.5 && box.right <= box.iw + 0.5 && box.bottom <= box.ih + 0.5, label + " fora da tela " + JSON.stringify(box));
  ok(box.sh >= 44 && box.kh >= 44, label + " botões pequenos");
}

/* ------------------------------------------------------------ confirmar tom padrão ao sair */
await test("modal aparece ao sair com o tom alterado", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await waitSong(page, "Boate Azul");
  await page.selectOption("#tom-select", "Dm");
  await page.click('.next-btn[data-action="next"]');
  await page.waitForSelector("#key-modal");
  eq(await page.$eval("#key-modal-title", (e) => e.textContent), "Deixar o tom Dm como padrão para esta música?");
  eq(await page.$eval("[data-action='save-default-key']", (e) => e.textContent), "Salvar Dm como padrão");
  eq(await page.$eval("[data-action='keep-default-key']", (e) => e.textContent), "Manter Cm");
  eq(await hash(page), "#/song/boate-azul?mode=cifra", "ainda na música");
  let box = await modalBox(page);
  modalFits(box, "desktop");
  const saveLines = await page.evaluate(() => {
    const b = document.querySelector("[data-action='save-default-key']");
    const cs = getComputedStyle(b);
    const lh = parseFloat(cs.lineHeight);
    const h = b.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    return h / lh;
  });
  ok(saveLines < 1.6, "botão Salvar em uma linha (" + saveLines + ")");
  eq(box.theme, "dark");
  ok(box.cardBg !== "rgb(255, 255, 255)", "card escuro");
  await page.click("[data-action='keep-default-key']");
  await waitSong(page, "Chalana");
  ok(!(await page.$("#key-modal")), "modal fechou");
  eq(await page.evaluate(() => localStorage.getItem("rep.key.boate-azul")), null, "manter não grava");

  await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await waitSong(page, "Boate Azul");
  await page.selectOption("#tom-select", "Em");
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.click('.next-card[data-action="next"]');
  await page.waitForSelector("#key-modal");
  eq(await page.$eval("#key-modal-title", (e) => e.textContent), "Deixar o tom Em como padrão para esta música?");
  await page.click("[data-action='keep-default-key']");
  await waitSong(page, "Chalana");

  await page.goto(BASE); await waitHome(page);
  await openRow(page, "boate-azul");
  await page.click('[data-action="set-mode"][data-mode="cifra"]');
  await page.waitForSelector("#tom-select");
  await page.selectOption("#tom-select", "Gm");
  await page.click("[data-action='toggle-theme']");
  await page.click(".home-logo");
  await page.waitForSelector("#key-modal");
  eq(await page.$eval("#key-modal-title", (e) => e.textContent), "Deixar o tom Gm como padrão para esta música?");
  box = await modalBox(page);
  eq(box.theme, "light");
  eq(box.cardBg, "rgb(255, 255, 255)", "card claro");
  modalFits(box, "claro");
  await page.click("[data-action='keep-default-key']");
  await waitHome(page);
  eq(await page.$eval('.row[data-id="boate-azul"] .badge', (e) => e.textContent), "Cm", "manter não muda a Home");

  await openRow(page, "boate-azul");
  await page.click('[data-action="set-mode"][data-mode="cifra"]');
  await page.waitForSelector("#tom-select");
  await page.selectOption("#tom-select", "Am");
  await page.goBack();
  await page.waitForSelector("#key-modal");
  eq(await page.$eval(".sh-title h1", (e) => e.textContent), "Boate Azul", "voltar do navegador não sai antes da escolha");
  await page.click("[data-action='keep-default-key']");
  await waitHome(page);

  for (const [label, vp] of [["iphone", { width: 390, height: 844 }], ["iphone-paisagem", { width: 844, height: 390 }], ["ipad", { width: 820, height: 1180 }]]) {
    await page.setViewportSize(vp);
    await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await waitSong(page, "Boate Azul");
    await page.selectOption("#tom-select", "Dm");
    await page.click(".home-logo");
    await page.waitForSelector("#key-modal");
    modalFits(await modalBox(page), label);
    await page.click("[data-action='keep-default-key']");
    await waitHome(page);
  }
  await ctx.close();
});

await test("sem modal quando o tom volta ao inicial antes de sair", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await waitSong(page, "Boate Azul");
  await page.selectOption("#tom-select", "Dm");
  await page.selectOption("#tom-select", "Cm");
  await page.click('.next-btn[data-action="next"]');
  await waitSong(page, "Chalana");
  ok(!(await page.$("#key-modal")), "reverteu para o original");

  await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await waitSong(page, "Boate Azul");
  await page.selectOption("#tom-select", "Dm");
  await page.click('[data-action="reset-key"]');
  eq(await page.$eval("#tom-select", (e) => e.value), "Cm");
  await page.click(".home-logo");
  await waitHome(page);
  ok(!(await page.$("#key-modal")), "reset antes de sair");

  await page.evaluate(() => localStorage.setItem("rep.key.boate-azul", JSON.stringify("Dm")));
  await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await page.reload(); await waitSong(page, "Boate Azul");
  eq(await page.$eval("#tom-select", (e) => e.value), "Dm", "abre no tom salvo");
  await page.selectOption("#tom-select", "Em");
  await page.selectOption("#tom-select", "Dm");
  const nextTitle = await page.$eval(".next-btn .nb-title", (e) => e.textContent);
  await page.click('.next-btn[data-action="next"]');
  await waitSong(page, nextTitle);
  ok(!(await page.$("#key-modal")), "reverteu para o tom salvo");
  ok(nextTitle !== "Boate Azul");
  await page.goto(BASE); await waitHome(page);
  eq(await page.$eval('.row[data-id="boate-azul"] .badge', (e) => e.textContent), "Dm");
  await ctx.close();
});

await test("tom salvo persiste e aparece na Home, no filtro e na ordem por TOM", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE); await waitHome(page);
  eq(await page.$eval('.row[data-id="boate-azul"] .badge', (e) => e.textContent), "Cm");
  await openRow(page, "boate-azul");
  await page.click('[data-action="set-mode"][data-mode="cifra"]');
  await page.waitForSelector("#tom-select");
  await page.selectOption("#tom-select", "Dm");
  await page.click(".home-logo");
  await page.waitForSelector("#key-modal");
  await page.click("[data-action='save-default-key']");
  await waitHome(page);
  eq(await page.evaluate(() => JSON.parse(localStorage.getItem("rep.key.boate-azul"))), "Dm");
  eq(await page.$eval('.row[data-id="boate-azul"] .badge', (e) => e.textContent), "Dm", "badge da Home");
  const groups = await page.$$eval(".group-head .g-v", (e) => e.map((x) => x.textContent));
  ok(groups.includes("Dm"), "ordenar por TOM usa o tom salvo");
  ok(!groups.includes("Cm"), "saiu do grupo do tom original");
  await setFilter(page, "tom", "Dm");
  eq(await titles(page), ["Boate Azul"], "filtro TOM usa o tom salvo");
  await setFilter(page, "todas");
  await page.reload(); await waitHome(page);
  eq(await page.$eval('.row[data-id="boate-azul"] .badge', (e) => e.textContent), "Dm", "persiste ao recarregar");
  await page.goto(BASE + "#/song/boate-azul?mode=cifra"); await waitSong(page, "Boate Azul");
  eq(await page.$eval("#tom-select", (e) => e.value), "Dm", "abre de novo no tom salvo");
  eq(await page.$eval('#tom-select option[value="Cm"]', (e) => e.textContent), "Cm (original)");
  eq(await page.$eval(".next-btn .nb-title", (e) => e.textContent), "Evidências", "próxima segue a ordem do tom salvo");
  await page.click('.next-btn[data-action="next"]');
  await waitSong(page, "Evidências");
  ok(!(await page.$("#key-modal")), "sair no tom já padrão não pergunta");
  eq(await page.evaluate(() => window.__rep.state.current.key), "E");
  await ctx.close();
});

await test("spotify: player embutido com track id, link se não houver, some offline", async () => {
  const { ctx, page } = await newPage();
  const ID = "4Z20Nlp53CuArdsy0VbeTb";
  await page.route("**/data/songs/boate-azul.json", async (route) => {
    const r = await route.fetch();
    const j = await r.json();
    j.spotifyTrackId = ID;
    await route.fulfill({ response: r, json: j });
  });
  await page.goto(BASE + "#/song/boate-azul?mode=letra");
  await waitSong(page, "Boate Azul");
  const src = await page.$eval(".spotify-embed", (e) => e.getAttribute("src"));
  ok(src.includes("/embed/track/" + ID), src);
  ok(src.includes("theme=0"), src);
  eq(await page.$eval(".spotify-embed", (e) => e.getAttribute("height")), "80");
  ok((await page.$eval(".spotify-embed", (e) => e.getAttribute("allow"))).includes("autoplay"));
  ok((await page.$eval(".spotify-app", (e) => e.getAttribute("href"))).includes("/track/" + ID));
  await page.click("[data-action='toggle-theme']");
  ok((await page.$eval(".spotify-embed", (e) => e.getAttribute("src"))).includes("theme=1"), "tema claro");
  for (const [label, vp] of [["iphone", { width: 390, height: 844 }], ["ipad", { width: 820, height: 1180 }]]) {
    await page.setViewportSize(vp);
    const fit = await page.evaluate(() => {
      const frame = document.querySelector(".spotify-embed").getBoundingClientRect();
      return { w: Math.round(frame.width), h: Math.round(frame.height), sw: document.documentElement.scrollWidth, iw: window.innerWidth };
    });
    eq(fit.h, 80, label + " altura");
    ok(fit.w >= 240 && fit.w <= vp.width, label + " largura " + fit.w);
    ok(fit.sw <= fit.iw, label + " sem rolagem horizontal");
  }
  await page.goto(BASE + "#/song/chalana?mode=letra");
  await waitSong(page, "Chalana");
  ok(!(await page.$(".spotify-embed")), "sem player");
  eq((await page.$eval(".spotify-fallback", (e) => e.textContent)).replace(/\s+/g, " ").trim(), "Abrir no Spotify");
  await page.goto(BASE + "#/song/boate-azul?mode=letra");
  await waitSong(page, "Boate Azul");
  await ctx.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await page.waitForSelector(".spotify-offline");
  ok(!(await page.$(".spotify-embed")), "offline sem iframe");
  await ctx.setOffline(false);
  await ctx.close();
});

async function pageFits(page) {
  return page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
    title: document.querySelector(".row-title, .sh-title h1")?.textContent || "",
  }));
}
for (const [label, vp] of [["390", { width: 390, height: 844 }], ["430", { width: 430, height: 932 }]]) {
  await test("iPhone " + label + ": sem rolagem horizontal, título legível, cifra alinhada, modal na tela", async () => {
    const { ctx, page } = await newPage({ viewport: vp });
    await page.goto(BASE); await waitHome(page);
    let fit = await pageFits(page);
    ok(fit.sw <= fit.iw + 1, "home " + fit.sw + "/" + fit.iw);
    const titlePx = await page.$eval(".row-title", (e) => parseFloat(getComputedStyle(e).fontSize));
    ok(titlePx <= 20, "título da lista " + titlePx + "px");
    eq(await page.$eval(".row-title", (e) => getComputedStyle(e).webkitLineClamp), "2");
    await page.click('[data-menu="filter"].pill-btn');
    fit = await pageFits(page);
    ok(fit.sw <= fit.iw + 1, "menu filtro " + fit.sw);
    await page.click(".menu-scrim", { position: { x: 8, y: Math.min(700, vp.height - 40) } });
    await openRow(page, "boate-azul");
    fit = await pageFits(page);
    ok(fit.sw <= fit.iw + 1, "letra " + fit.sw);
    const lyric = await page.$eval(".lline", (e) => parseFloat(getComputedStyle(e).fontSize));
    ok(lyric <= 22, "letra " + lyric + "px");
    await page.click('[data-action="set-mode"][data-mode="cifra"]');
    await page.waitForSelector(".cline");
    fit = await pageFits(page);
    ok(fit.sw <= fit.iw + 1, "cifra " + fit.sw);
    const misaligned = await page.$$eval(".cline .seg", (segs) => segs.filter((s) => {
      const c = s.querySelector(".c"), l = s.querySelector(".l");
      if (!c || !l || !l.textContent.trim() || !c.textContent.trim()) return false;
      return Math.abs(c.getBoundingClientRect().left - l.getBoundingClientRect().left) > 1;
    }).length);
    eq(misaligned, 0, "acordes alinhados ao texto");
    await page.selectOption("#tom-select", "Dm");
    await page.click(".home-logo");
    await page.waitForSelector("#key-modal");
    const modal = await page.evaluate(() => {
      const r = document.querySelector(".key-modal-card").getBoundingClientRect();
      return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, iw: innerWidth, ih: innerHeight, sw: document.documentElement.scrollWidth };
    });
    ok(modal.top >= -1 && modal.left >= -1 && modal.right <= modal.iw + 1 && modal.bottom <= modal.ih + 1, "modal " + JSON.stringify(modal));
    ok(modal.sw <= modal.iw + 1, "modal não alarga a página");
    await ctx.close();
  });
}


await test("karaokê: segue o tempo da letra, pausa, atrasa e avisa quando não há sincronia", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + "#/song/boate-azul?mode=cifra");
  await waitSong(page, "Boate Azul");
  await page.waitForSelector(".cline");
  await page.click("[data-action='kara-toggle']");
  await page.click("[data-action='session-open-sing']");
  await page.waitForSelector(".kw.now");
  ok((await page.$$(".cline .c")).length > 4, "cifras continuam visíveis");
  await page.click("[data-action='kara-play']");
  await page.waitForFunction(() => document.querySelectorAll(".kw.sung").length >= 2, null, { timeout: 5000 });
  await page.click("[data-action='kara-play']");
  const paused = await page.$eval(".kw.now", (e) => e.textContent);
  await page.waitForTimeout(700);
  eq(await page.$eval(".kw.now", (e) => e.textContent), paused, "pausar segura a palavra");
  await page.click("[data-action='kara-back2']");
  await page.click("[data-action='kara-toggle']");
  ok(!(await page.$(".kw")), "ao parar a letra volta ao normal");
  await page.goto(BASE + "#/song/evidencias?mode=letra");
  await page.waitForSelector("#sung-modal");
  await page.click("[data-action='sung-no']");
  await waitSong(page, "Evidências");
  await page.click("[data-action='kara-toggle']");
  ok((await page.textContent(".kara-note")).includes("Não há letra sincronizada"), "aviso sem letra sincronizada");
  await ctx.close();
});

await test("sessão: karaokê pede sessão, pergunta ao sair e oculta a já cantada", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE + "#/song/boate-azul?mode=letra");
  await waitSong(page, "Boate Azul");
  await page.click("[data-action='kara-toggle']");
  ok((await page.textContent(".kara-bar")).includes("abra uma sessão"), "pede sessão");
  await page.fill("#session-name", "Noite");
  await page.click("[data-action='session-open-sing']");
  await page.click("[data-action='kara-play']");
  await page.waitForFunction(() => document.querySelectorAll(".kw.sung").length >= 8, null, { timeout: 8000 });
  await page.waitForTimeout(1200);
  eq(await page.evaluate(() => JSON.parse(localStorage.getItem("rep.session.open") || "null")?.sung || []), [], "o fim do karaokê não marca sozinho");
  await page.click('[data-action="back"]');
  await page.waitForSelector("#sung-modal");
  eq(await page.$eval("#sung-modal-title", (e) => e.textContent), "Esta música foi cantada?");
  eq(await page.$eval("[data-action='sung-yes']", (e) => e.textContent), "Foi cantada");
  eq(await page.$eval("[data-action='sung-no']", (e) => e.textContent), "Não foi");
  eq(await hash(page), "#/song/boate-azul?mode=letra", "ainda na música");
  const sungBox = await page.evaluate(() => {
    const yes = document.querySelector("[data-action='sung-yes']").getBoundingClientRect();
    const no = document.querySelector("[data-action='sung-no']").getBoundingClientRect();
    return { yh: yes.height, nh: no.height };
  });
  ok(sungBox.yh >= 56 && sungBox.nh >= 56, "botões grandes " + JSON.stringify(sungBox));
  await page.click("[data-action='sung-yes']");
  await waitHome(page);
  ok(await page.$(".sung-mark"), "marcador na lista");
  await openRow(page, "boate-azul");
  await page.click('[data-action="back"]');
  await waitHome(page);
  ok(!(await page.$("#sung-modal")), "já marcada não pergunta de novo");
  await openRow(page, "boate-azul");
  await page.click("[data-action='session-unmark']");
  ok(!(await page.$(".sung-mark")), "desmarcar tira o selo");
  await page.click('[data-action="back"]');
  await page.waitForSelector("#sung-modal");
  await page.click("[data-action='sung-yes']");
  await waitHome(page);
  await page.click("[data-action='session-hide']");
  ok(!(await page.$('.row[data-id="boate-azul"]')), "oculta a já cantada");
  await page.click("[data-action='session-hide']");
  await page.click("[data-action='session-end']");
  ok(!(await page.$(".sung-mark")), "encerrar zera o marcador");
  const hist = await page.evaluate(() => JSON.parse(localStorage.getItem("rep.session.history") || "[]"));
  ok(hist[0]?.sung?.includes("boate-azul"), "histórico guarda a música");
  await ctx.close();
});

await test("sessão: Não foi não marca, e o tom alterado pergunta depois", async () => {
  const { ctx, page } = await newPage({ viewport: { width: 820, height: 1180 } });
  await page.goto(BASE);
  await waitHome(page);
  await page.fill("#session-name", "Ensaio");
  await page.click("[data-action='session-open']");
  await openRow(page, "boate-azul");
  await page.click('[data-action="back"]');
  await page.waitForSelector("#sung-modal");
  await page.click("[data-action='sung-no']");
  await waitHome(page);
  ok(!(await page.$(".sung-mark")), "não foi não marca");
  await openRow(page, "boate-azul");
  await page.click('[data-action="set-mode"][data-mode="cifra"]');
  await page.waitForSelector("#tom-select");
  await page.selectOption("#tom-select", "Dm");
  await page.click('.next-btn[data-action="next"]');
  await page.waitForSelector("#sung-modal");
  await page.click("[data-action='sung-yes']");
  await page.waitForSelector("#key-modal");
  eq(await page.$eval(".sh-title h1", (e) => e.textContent), "Boate Azul", "tom ainda na música");
  await page.click("[data-action='keep-default-key']");
  await waitSong(page, "Chalana");
  await page.click('[data-action="back"]');
  await page.waitForSelector("#sung-modal");
  await page.goBack();
  await page.waitForSelector("#sung-modal");
  eq(await page.$eval(".sh-title h1", (e) => e.textContent), "Chalana", "voltar do navegador espera a escolha");
  await page.click("[data-action='sung-no']");
  await waitHome(page);
  ok(await page.$('.row[data-id="boate-azul"] .sung-mark'), "só a marcada fica");
  ok(!(await page.$('.row[data-id="chalana"] .sung-mark')), "chalana não marcada");
  await page.click("[data-action='session-end']");
  await ctx.close();
});

/* ------------------------------------------------------------ cabeçalho robusto */
async function headerReport(page) {
  return page.evaluate(() => {
    const rect = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
    const rows = [...document.querySelectorAll(".song-header .hdr-row")].map((row) => [...row.children].filter((c) => c.getBoundingClientRect().width > 0).map((c) => ({ cls: c.className.split(" ")[0], ...rect(c) })));
    const overlaps = [];
    rows.forEach((items, ri) => {
      for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        const sameLine = Math.min(a.b, b.b) - Math.max(a.t, b.t) > 2;
        if (sameLine && Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5) overlaps.push("linha " + ri + ": " + a.cls + " x " + b.cls);
      }
    });
    const h = document.querySelector(".song-header").getBoundingClientRect();
    const overflow = [...document.querySelectorAll(".song-header *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5).map((e) => e.className || e.tagName);
    return { overlaps, overflow, headerHeight: Math.round(h.height), scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth };
  });
}
const LONG = { title: "Pot-pourri: Evidências / Fio de Cabelo / Chalana / Pense em Mim (ao vivo no Rodeio de Barretos)", artist: "Chitãozinho & Xororó, Zezé Di Camargo & Luciano e Leandro & Leonardo" };
for (const [label, vp] of [["paisagem", { width: 1180, height: 820 }], ["retrato", { width: 820, height: 1180 }]]) {
  await test("cabeçalho com título muito longo, sem sobreposição (" + label + ", LETRA e CIFRA)", async () => {
    const { ctx, page } = await newPage({ viewport: vp, dsf: 2 });
    await page.route("**/data/songs/boate-azul.json", async (route) => {
      const r = await route.fetch(); const j = await r.json(); Object.assign(j, LONG);
      await route.fulfill({ response: r, json: j });
    });
    await page.route("**/data/index.json", async (route) => {
      const r = await route.fetch(); const j = await r.json(); Object.assign(j.songs.find((s) => s.id === "boate-azul"), LONG);
      await route.fulfill({ response: r, json: j });
    });
    for (const mode of ["letra", "cifra"]) {
      await page.goto(BASE + "#/song/boate-azul?mode=" + mode); await page.reload();
      await page.waitForSelector(".song-header .sh-title h1");
      await page.evaluate(() => window.__rep.state.songs.clear());
      const rep = await headerReport(page);
      eq(rep.overlaps, [], mode + " sobreposição");
      eq(rep.overflow, [], mode + " transbordo horizontal");
      eq(rep.scrollW <= rep.innerW, true, "rolagem horizontal da página");
      if (mode === "cifra") await page.screenshot({ path: path.join(SHOTS, "app-header-titulo-longo-" + label + ".png") });
    }
    await ctx.close();
  });
}

/* ------------------------------------------------------------ capturas de tela */
await test("capturas: cabeçalho com Próxima, rodapé com Próxima, menu de filtro, retrato, tema claro", async () => {
  const { ctx, page } = await newPage({ dsf: 2 });
  await page.goto(BASE); await waitHome(page);
  await page.click('[data-menu="filter"].pill-btn');
  await page.screenshot({ path: path.join(SHOTS, "app-filtro-menu.png") });
  await page.click('[data-action="filter-sub"][data-sub="cantor"]');
  await page.screenshot({ path: path.join(SHOTS, "app-filtro-cantor.png") });
  await page.click('[data-action="close-menu"]', { position: { x: 5, y: 700 } });
  await page.click('[data-menu="sort"].pill-btn');
  await page.screenshot({ path: path.join(SHOTS, "app-ordenar-menu.png") });
  await page.click('[data-action="close-menu"]', { position: { x: 5, y: 700 } });
  await page.screenshot({ path: path.join(SHOTS, "app-home.png") });
  await openRow(page, "boate-azul");
  await page.screenshot({ path: path.join(SHOTS, "app-letra-cabecalho.png") });
  await page.click('[data-action="set-mode"][data-mode="cifra"]'); await page.waitForSelector(".cline");
  await page.screenshot({ path: path.join(SHOTS, "app-cifra-cabecalho.png") });
  await page.selectOption("#tom-select", "Dm");
  await page.screenshot({ path: path.join(SHOTS, "app-cifra-transposta-dm.png") });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(100);
  await page.screenshot({ path: path.join(SHOTS, "app-cifra-fim-proxima.png") });
  await page.click('[data-action="reset-key"]');
  await page.click('[data-action="toggle-theme"]');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(SHOTS, "app-cifra-claro.png") });
  await page.click('[data-action="toggle-theme"]');
  await ctx.close();
  const p2 = await newPage({ viewport: { width: 820, height: 1180 }, dsf: 2 });
  await p2.page.goto(BASE); await waitHome(p2.page);
  await p2.page.screenshot({ path: path.join(SHOTS, "app-home-retrato.png") });
  await openRow(p2.page, "boate-azul");
  await p2.page.screenshot({ path: path.join(SHOTS, "app-letra-retrato.png") });
  await p2.page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await p2.page.waitForTimeout(100);
  await p2.page.screenshot({ path: path.join(SHOTS, "app-letra-retrato-fim-proxima.png") });
  await p2.ctx.close();
});

/* ------------------------------------------------------------ PWA + offline */
await test("PWA: manifest, meta tags do iPad, ícones", async () => {
  const { ctx, page } = await newPage();
  await page.goto(BASE); await waitHome(page);
  const metas = await page.evaluate(() => ({
    capable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content,
    title: document.querySelector('meta[name="apple-mobile-web-app-title"]')?.content,
    bar: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.content,
    touch: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href"),
    manifest: document.querySelector('link[rel="manifest"]')?.getAttribute("href"),
    viewport: document.querySelector('meta[name="viewport"]')?.content,
  }));
  eq(metas.capable, "yes"); eq(metas.title, "Repertório"); ok(metas.touch && metas.manifest);
  ok(/viewport-fit=cover/.test(metas.viewport));
  const m = await (await page.request.get(BASE + metas.manifest)).json();
  eq(m.name, "Repertório"); eq(m.display, "standalone"); eq(m.theme_color, "#0b0b0d"); eq(m.background_color, "#0b0b0d");
  eq(m.start_url, "./", "start_url relativo ao manifesto"); eq(m.scope, "./", "scope relativo ao manifesto");
  ok(m.icons.some((i) => i.sizes === "512x512") && m.icons.some((i) => i.sizes === "192x192"));
  for (const i of m.icons) ok((await page.request.get(BASE + i.src)).ok(), "ícone " + i.src);
  ok((await page.request.get(BASE + metas.touch)).ok());
  await ctx.close();
});

await test("offline: Service Worker guarda app + todas as músicas; recarrega com o servidor desligado", async () => {
  const { ctx, page } = await newPage({ sw: true });
  await page.goto(BASE); await waitHome(page);
  const swReg = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.ready;
    return { scope: r.scope, script: r.active.scriptURL };
  });
  ok(swReg.scope.endsWith("/Musicas/"), "escopo do SW: " + swReg.scope);
  ok(swReg.script.endsWith("/Musicas/sw.js"), "script do SW: " + swReg.script);
  const index = await (await page.request.get(BASE + "data/index.json")).json();
  await page.waitForFunction(async ({ n, cacheName }) => {
    const c = await caches.open(cacheName); const keys = (await c.keys()).map((k) => new URL(k.url).pathname);
    const base = location.pathname.replace(/\/index\.html$/, "").replace(/\/$/, "");
    return keys.filter((k) => k.includes("/data/songs/")).length >= n && keys.includes(base + "/js/app.js") && keys.includes(base + "/css/app.css") && keys.includes(base + "/data/index.json") && keys.includes(base + "/fonts/inter.woff");
  }, { n: index.songs.length, cacheName: SW_CACHE }, { timeout: 30000 });
  // passa a ser controlado pelo SW
  await page.reload(); await waitHome(page);
  eq(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true, "página controlada pelo SW");
  // desliga o servidor de verdade
  await new Promise((r) => { srv.close(r); srv.closeAllConnections(); });
  await page.reload(); await waitHome(page);
  eq((await titles(page)).length, 8, "lista offline");
  await openRow(page, "boate-azul");
  await page.click('[data-action="set-mode"][data-mode="cifra"]'); await page.waitForSelector(".cline");
  ok((await page.$$eval(".cline", (e) => e.length)) > 20, "cifra offline");
  await page.selectOption("#tom-select", "Em");
  eq(await page.$$eval(".cline .c", (els) => els.map((e) => e.textContent.trim()).find(Boolean)), "Em", "transpor offline");
  // reabre direto numa URL de música, também offline
  await page.goto(BASE + "#/song/boate-azul?mode=letra"); await page.reload(); await waitSong(page, "Boate Azul");
  ok(await page.$(".lline"), "letra offline");
  await page.screenshot({ path: path.join(SHOTS, "app-offline-letra.png") });
  await ctx.close();
});

await browser.close();
try { srv.close(); } catch {}
const realErrors = consoleErrors.filter((e) => !/Failed to load resource|net::ERR|503/.test(e));
if (realErrors.length) { failures++; console.log("  FAIL erros no console:\n   " + realErrors.join("\n   ")); }
console.log(failures ? "\n" + failures + " falha(s)" : "\ntudo certo");
process.exit(failures ? 1 : 0);
