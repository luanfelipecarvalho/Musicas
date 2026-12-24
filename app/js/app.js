import { store } from "./store.js";
import { keyList, semitonesBetween, preferFlats, transposeChord } from "./transpose.js";
import { splitWords } from "./karaoke.js";
import { alignSync, wordIndexAt } from "./sync.js";

// Arquivos do app, relativos à pasta do próprio script (funciona em / e em /Musicas/).
const asset = (p) => new URL("../" + p, import.meta.url).href;

/* =====================================================================
   Estado
   ===================================================================== */
const SPEEDS = [8, 14, 20, 26, 32, 40, 50, 62, 76, 92]; // px/s, níveis 1..10
const STYLE_LABEL = { universitario: "Universitário", raiz: "Raiz", romantico: "Romântico" };
const STYLE_CLASS = { universitario: "univ", raiz: "raiz", romantico: "romantico" };
const STYLE_KINDS = ["universitario", "raiz", "romantico"];
const FILTER_KINDS = ["todas", "cantor", "tom", ...STYLE_KINDS];
const SORT_KINDS = ["cantor", "tom", ...STYLE_KINDS];
const KEY_ORDER = ["C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B"];

function validFilter(f) {
  return f && FILTER_KINDS.includes(f.kind) ? { kind: f.kind, value: f.value ?? null } : { kind: "todas", value: null };
}
const state = {
  index: [],
  songs: new Map(),
  filter: validFilter(store.get("filter", { kind: "todas" })),
  sort: SORT_KINDS.includes(store.get("sort")) ? store.get("sort") : "tom",
  query: "",
  menu: null, // null | "filter" | "filter-cantor" | "filter-tom" | "sort"
  theme: store.get("theme") === "light" ? "light" : "dark",
  speed: Math.min(SPEEDS.length, Math.max(1, Number(store.get("speed", 4)) || 4)),
  homeScroll: 0,
  lastOpened: null,
  current: null, // { meta, song, mode, key }
  lastHash: null,
};

const app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/* =====================================================================
   Ícones
   ===================================================================== */
const svg = (inner, extra = "") => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${inner}</svg>`;
const ICON = {
  music: svg('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  x: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  filter: svg('<path d="M3 5h18l-7 8v6l-4 2v-8z"/>'),
  sort: svg('<path d="M4 6h10M4 12h7M4 18h4"/><path d="M18 5v14m0 0-3-3m3 3 3-3"/>'),
  chevDown: svg('<path d="m6 9 6 6 6-6"/>'),
  chevRight: svg('<path d="m9 6 6 6-6 6"/>'),
  chevLeft: svg('<path d="m15 6-6 6 6 6"/>'),
  back: svg('<path d="m15 5-7 7 7 7"/>'),
  check: svg('<path d="m5 12 5 5 9-10"/>', 'class="check"'),
  sun: svg('<circle cx="12" cy="12" r="4.2"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>', 'class="ico-sun"'),
  moon: svg('<path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/>', 'class="ico-moon"'),
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l12-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4.2" height="15" rx="1"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1"/></svg>',
  reset: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  next: svg('<path d="M5 5l9 7-9 7z" fill="currentColor"/><path d="M19 5v14"/>'),
  spotify: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 0a12 12 0 1 0 0 24 12 12 0 0 0 0-24zm5.5 17.3a.75.75 0 0 1-1 .25c-2.8-1.7-6.3-2.1-10.4-1.15a.75.75 0 1 1-.33-1.46c4.5-1.03 8.36-.58 11.46 1.32.36.22.47.68.27 1.04zm1.47-3.27a.94.94 0 0 1-1.29.31c-3.2-1.97-8.08-2.54-11.87-1.39a.94.94 0 1 1-.55-1.8c4.33-1.31 9.7-.68 13.4 1.6.44.27.58.85.31 1.28zm.13-3.4C15.24 8.33 8.82 8.12 5.16 9.23a1.12 1.12 0 1 1-.65-2.15c4.2-1.28 11.3-1.03 15.75 1.62a1.12 1.12 0 1 1-1.16 1.93z"/></svg>',
};
const themeIcon = `<span style="display:contents">${ICON.sun}${ICON.moon}</span>`;

/* =====================================================================
   Dados
   ===================================================================== */
async function loadIndex() {
  const res = await fetch(asset("data/index.json"), { cache: "no-cache" });
  if (!res.ok) throw new Error("index.json: " + res.status);
  state.index = (await res.json()).songs;
}
async function loadSong(meta) {
  if (state.songs.has(meta.id)) return state.songs.get(meta.id);
  const res = await fetch(asset("data/" + meta.file));
  if (!res.ok) throw new Error(meta.file + ": " + res.status);
  const song = await res.json();
  state.songs.set(meta.id, song);
  return song;
}

/* =====================================================================
   Lista (filtro + ordenação + busca). Também define a ordem do "Próxima música".
   ===================================================================== */
const keyRank = (k) => {
  if (!k || k === "-") return 999;
  const m = k.match(/^([A-G][#b]?)(m)?$/);
  return m ? KEY_ORDER.indexOf(m[1]) * 2 + (m[2] ? 1 : 0) : 998;
};
const byTitle = (a, b) => a.title.localeCompare(b.title, "pt-BR");
const byKeyTitle = (a, b) => keyRank(listKey(a)) - keyRank(listKey(b)) || byTitle(a, b);

function openSessionData() {
  const cur = store.get("session.open", null);
  return cur && Array.isArray(cur.sung) ? cur : null;
}
function sessionHistory() {
  const rows = store.get("session.history", []);
  return Array.isArray(rows) ? rows : [];
}
function songSung(id) {
  const cur = openSessionData();
  return Boolean(cur && cur.sung.includes(id));
}
function saveOpenSession(cur) { store.set("session.open", cur); }
function startSession(name) {
  const cur = { id: String(Date.now()), name: String(name || "").trim(), startedAt: new Date().toISOString(), sung: [] };
  saveOpenSession(cur);
  return cur;
}
function endSession() {
  const cur = openSessionData();
  if (!cur) return;
  const history = sessionHistory();
  history.unshift({ ...cur, endedAt: new Date().toISOString() });
  store.set("session.history", history.slice(0, 40));
  store.del("session.open");
}
function markSung(id) {
  const cur = openSessionData();
  if (!cur || cur.sung.includes(id)) return;
  cur.sung.push(id);
  saveOpenSession(cur);
}
function unmarkSung(id) {
  const cur = openSessionData();
  if (!cur) return;
  cur.sung = cur.sung.filter((x) => x !== id);
  saveOpenSession(cur);
}
function hideSung() { return Boolean(store.get("session.hideSung", false)); }

function filtered() {
  const q = norm(state.query).trim();
  const f = state.filter;
  const hide = hideSung();
  return state.index.filter((s) => {
    if (f.kind === "cantor" && s.artist !== f.value) return false;
    if (f.kind === "tom" && listKey(s) !== f.value) return false;
    if (STYLE_KINDS.includes(f.kind) && s.style !== f.kind) return false;
    if (hide && songSung(s.id)) return false;
    if (q && !norm(s.title + " " + s.artist + " " + s.chorusFirstLine).includes(q)) return false;
    return true;
  });
}

function grouped(list = filtered(), sort = state.sort) {
  const groups = new Map();
  for (const s of list) {
    let key, label, value, plain = true;
    if (sort === "tom") { key = listKey(s) || "-"; label = "Tom"; value = listKey(s) || "Sem tom"; plain = !listKey(s); }
    else if (sort === "cantor") { key = s.artist; label = "Cantor"; value = s.artist; }
    else { key = s.style; label = "Estilo"; value = STYLE_LABEL[s.style] || s.style; }
    if (!groups.has(key)) groups.set(key, { key, label, value, plain, items: [] });
    groups.get(key).items.push(s);
  }
  const arr = [...groups.values()];
  if (sort === "tom") arr.sort((a, b) => keyRank(a.key) - keyRank(b.key));
  else if (sort === "cantor") arr.sort((a, b) => a.value.localeCompare(b.value, "pt-BR"));
  else arr.sort((a, b) => (b.key === sort) - (a.key === sort));
  for (const g of arr) g.items.sort(sort === "tom" ? byTitle : byKeyTitle);
  return arr;
}
const flatList = (list) => grouped(list).flatMap((g) => g.items);

/* =====================================================================
   Tela inicial
   ===================================================================== */
function filterLabel() {
  const f = state.filter;
  if (f.kind === "todas") return "Todas";
  if (f.kind === "cantor") return "Cantor · " + f.value;
  if (f.kind === "tom") return "Tom · " + f.value;
  return STYLE_LABEL[f.kind];
}

function renderMenu() {
  const m = state.menu;
  const sel = (on) => (on ? " is-selected" : "");
  const chk = (on) => (on ? ICON.check : "");
  if (m === "filter") {
    const f = state.filter;
    return `<div class="menu" role="menu" data-menu="filter">
      <div class="menu-title">Filtrar por</div>
      <button class="menu-item${sel(f.kind === "todas")}" data-action="set-filter" data-kind="todas"><span class="mi-label">Todas</span>${chk(f.kind === "todas")}</button>
      <button class="menu-item${sel(f.kind === "cantor")}" data-action="filter-sub" data-sub="cantor"><span class="mi-label">Cantor${f.kind === "cantor" ? " · " + esc(f.value) : ""}</span>${ICON.chevRight}</button>
      <button class="menu-item${sel(f.kind === "tom")}" data-action="filter-sub" data-sub="tom"><span class="mi-label">Tom${f.kind === "tom" ? " · " + esc(f.value) : ""}</span>${ICON.chevRight}</button>
      ${STYLE_KINDS.map((k) => `<button class="menu-item${sel(f.kind === k)}" data-action="set-filter" data-kind="${k}"><span class="mi-label">${STYLE_LABEL[k]}</span>${chk(f.kind === k)}</button>`).join("")}
    </div>`;
  }
  if (m === "filter-cantor" || m === "filter-tom") {
    const kind = m === "filter-cantor" ? "cantor" : "tom";
    const counts = new Map();
    for (const s of state.index) {
      const v = kind === "cantor" ? s.artist : listKey(s);
      if (v) counts.set(v, (counts.get(v) || 0) + 1);
    }
    const values = [...counts.keys()].sort(kind === "cantor" ? (a, b) => a.localeCompare(b, "pt-BR") : (a, b) => keyRank(a) - keyRank(b));
    return `<div class="menu" role="menu" data-menu="${m}">
      <button class="menu-item back" data-action="filter-sub" data-sub="">${ICON.chevLeft}<span class="mi-label">${kind === "cantor" ? "Cantor" : "Tom"}</span></button>
      <div class="menu-sep"></div>
      ${values.map((v) => {
        const on = state.filter.kind === kind && state.filter.value === v;
        return `<button class="menu-item sub${sel(on)}" data-action="set-filter" data-kind="${kind}" data-value="${esc(v)}"><span class="mi-label">${esc(v)}</span><span class="mi-count">${counts.get(v)}</span>${chk(on)}</button>`;
      }).join("")}
    </div>`;
  }
  if (m === "sort") {
    const opt = (k, label) => `<button class="menu-item${sel(state.sort === k)}" data-action="set-sort" data-sort="${k}"><span class="mi-label">${label}</span>${chk(state.sort === k)}</button>`;
    return `<div class="menu" role="menu" data-menu="sort">
      <div class="menu-title">Ordenar por</div>
      ${opt("cantor", "Cantor")}${opt("tom", "Tom")}${STYLE_KINDS.map((k) => opt(k, STYLE_LABEL[k])).join("")}
    </div>`;
  }
  return "";
}

function renderTools() {
  const open = state.menu;
  const f = state.filter;
  const isFilter = Boolean(open && open.startsWith("filter"));
  return `
    ${open ? '<div class="menu-scrim" data-action="close-menu"></div>' : ""}
    <div class="menu-wrap">
      <button class="pill-btn${f.kind !== "todas" ? " is-active" : ""}" data-action="open-menu" data-menu="filter" aria-haspopup="menu" aria-expanded="${isFilter}">${ICON.filter}<span class="label-k">Filtro:</span><span class="label-v">${esc(filterLabel())}</span>${ICON.chevDown}</button>
      ${isFilter ? renderMenu() : ""}
    </div>
    <div class="menu-wrap">
      <button class="pill-btn is-active" data-action="open-menu" data-menu="sort" aria-haspopup="menu" aria-expanded="${open === "sort"}">${ICON.sort}<span class="label-k">Ordenar:</span><span class="label-v">${esc(STYLE_LABEL[state.sort] || state.sort)}</span>${ICON.chevDown}</button>
      ${open === "sort" ? renderMenu() : ""}
    </div>
    <span class="spacer"></span>
    <span class="count" id="home-count"></span>`;
}

const tagFor = (s) => `<span class="tag ${STYLE_CLASS[s.style] || "raiz"}">${esc(STYLE_LABEL[s.style] || s.style)}</span>`;

function renderList() {
  const list = filtered();
  if (!list.length) {
    return `<div class="empty">Nenhuma música encontrada${state.query ? " para “" + esc(state.query) + "”" : " com esse filtro"}.<br><button data-action="clear-all">Limpar filtro e busca</button></div>`;
  }
  return grouped(list).map((g) => `
    <section class="group" data-group="${esc(g.key)}">
      <div class="group-head"><span class="g-k">${g.label}</span><span class="g-v${g.plain ? " plain" : ""}">${esc(g.value)}</span><span class="g-line"></span><span class="g-n">${g.items.length} ${g.items.length === 1 ? "música" : "músicas"}</span></div>
      <div class="rows">
        ${g.items.map((s) => `
        <a class="row${s.id === state.lastOpened ? " is-last" : ""}${songSung(s.id) ? " is-sung" : ""}" href="#/song/${esc(s.id)}" data-action="open-song" data-id="${esc(s.id)}">
          <div class="row-main">
            <div class="row-title">${esc(s.title)}${songSung(s.id) ? '<span class="sung-mark">Já cantada</span>' : ""}</div>
            <div class="row-meta"><span class="row-artist">${esc(s.artist)}</span>${listKey(s) ? `<span class="badge">${esc(listKey(s))}</span>` : ""}${tagFor(s)}</div>
          </div>
          <div class="row-chorus${s.placeholder ? " placeholder" : ""}">${s.placeholder ? '<span class="dots">…</span><span class="tag exemplo">exemplo</span>' : s.chorusFirstLine ? "“" + esc(s.chorusFirstLine) + "”" : ""}</div>
          <div class="row-go">${ICON.chevRight}</div>
        </a>`).join("")}
      </div>
    </section>`).join("");
}

function updateCount() {
  const c = document.getElementById("home-count");
  if (c) { const n = filtered().length; c.textContent = n + (n === 1 ? " música" : " músicas"); }
}
function updateHomeParts() {
  const tools = document.getElementById("home-tools");
  if (tools) tools.innerHTML = renderTools();
  const list = document.getElementById("home-list");
  if (list) list.innerHTML = renderList();
  updateCount();
}

function sessionBar() {
  const cur = openSessionData();
  const history = sessionHistory();
  const when = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  };
  const hist = state.sessionHistoryOpen ? `<div class="session-history">${history.length ? history.map((s) => `<div class="session-item"><b>${esc(s.name || "Sessão")}</b> · ${esc(when(s.startedAt))} · ${s.sung.length} cantada${s.sung.length === 1 ? "" : "s"}<div class="session-songs">${s.sung.map((id) => esc(state.index.find((x) => x.id === id)?.title || id)).join(" · ") || "Nenhuma"}</div></div>`).join("") : "<p>Nenhuma sessão encerrada ainda.</p>"}</div>` : "";
  if (!cur) {
    return `<button type="button" class="kara-go" data-action="session-open">Abrir sessão</button>
      <input id="session-name" type="text" maxlength="40" placeholder="Nome da sessão (opcional)" />
      <button type="button" class="kara-step" data-action="session-history">Histórico</button>${hist}`;
  }
  return `<span class="session-live">Sessão aberta${cur.name ? ": " + esc(cur.name) : ""} · ${esc(when(cur.startedAt))}</span>
    <button type="button" class="kara-step" data-action="session-hide">${hideSung() ? "Mostrar já cantadas" : "Ocultar já cantadas"}</button>
    <button type="button" class="kara-step" data-action="session-history">Histórico</button>
    <button type="button" class="kara-go is-stop" data-action="session-end">Encerrar sessão</button>${hist}`;
}

function renderHome() {
  document.body.className = "";
  app.innerHTML = `
    <main class="home">
      <header class="home-top">
        <div class="brand"><div class="brand-mark">${ICON.music}</div><h1>Repertório</h1></div>
        <label class="search">
          ${ICON.search}
          <input id="search" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Buscar: título, cantor ou trecho" value="${esc(state.query)}" />
          <button class="clear" data-action="clear-query" aria-label="Limpar busca" style="${state.query ? "" : "display:none"}">${ICON.x}</button>
          <span class="add-hint" title="Importar música nova exige o servidor (próxima etapa)">${ICON.plus} Nova música</span>
        </label>
        <button class="icon-btn" data-action="toggle-theme" aria-label="Alternar tema claro/escuro">${themeIcon}</button>
      </header>
      <div class="session-bar" id="session-bar">${sessionBar()}</div>
      <div class="home-tools" id="home-tools"></div>
      <div id="home-list"></div>
    </main>`;
  updateHomeParts();
}

/* =====================================================================
   Tela da música
   ===================================================================== */
// Tom de catálogo: defaultKey da música, senão o original.
const baseKey = (meta) => meta.defaultKey || meta.originalKey || null;
// Tom salvo pelo usuário para esta música (localStorage), se ainda for um tom válido.
function savedKey(meta) {
  if (!meta || !meta.id || !meta.originalKey) return null;
  const saved = store.get("key." + meta.id);
  if (typeof saved !== "string") return null;
  try { return keyList(meta.originalKey).includes(saved) ? saved : null; } catch { return null; }
}
// Tom mostrado na lista (badge, ordenar, filtrar): o salvo, senão o do catálogo.
const listKey = (s) => savedKey(s) || s.defaultKey || s.originalKey || null;
function songKey(meta) {
  const orig = meta.originalKey;
  if (!orig) return null;
  const saved = savedKey(meta);
  if (saved) return saved;
  const base = baseKey(meta);
  try { if (base && keyList(orig).includes(base)) return base; } catch { /* ignora */ }
  return orig;
}
function keyOptionLabel(meta, k) {
  const standard = (state.current && state.current.initialDefaultKey) || baseKey(meta);
  const catalogDiffers = meta.defaultKey && meta.defaultKey !== meta.originalKey;
  const savedDiffers = standard && standard !== meta.originalKey;
  return esc(k) + (k === meta.originalKey && (catalogDiffers || savedDiffers) ? " (original)" : "");
}

function nextOf(id) {
  let list = flatList(filtered());
  let i = list.findIndex((s) => s.id === id);
  if (i < 0) { list = flatList(state.index); i = list.findIndex((s) => s.id === id); }
  return i >= 0 ? list[i + 1] || null : null;
}

/* Divide a linha em segmentos que começam em cada acorde; a largura nunca é menor que o acorde (transposto) + 1. */
function segments(lyric, chords, semis, flats) {
  const cols = [0];
  for (const c of chords) if (!cols.includes(c.col)) cols.push(c.col);
  cols.sort((a, b) => a - b);
  let end = lyric.length;
  for (const c of chords) end = Math.max(end, c.col + c.chord.length);
  return cols.map((a, i) => {
    const b = i + 1 < cols.length ? cols[i + 1] : end;
    const ch = chords.find((c) => c.col === a);
    const chord = ch ? transposeChord(ch.chord, semis, flats) : "";
    const text = a < lyric.length ? lyric.slice(a, Math.min(b, lyric.length)) : "";
    const last = i + 1 === cols.length;
    return { chord, text, width: Math.max(b - a, chord.length, last || !chord ? 0 : chord.length + 1) };
  });
}

function cifraBody(song, semis, flats) {
  return song.parts.map((p) => `
    <section class="section">
      ${p.name ? `<div class="section-label">[${esc(p.name)}]</div>` : ""}
      ${p.chordLines.map((l) => {
        if (!l.lyric.trim()) {
          return `<div class="prog">${segments("", l.chords, semis, flats).map((s) => `<span class="seg" style="min-width:${s.width}ch"><span class="c">${esc(s.chord)}</span></span>`).join("")}</div>`;
        }
        return `<div class="cline${l.gap ? " gap" : ""}">${segments(l.lyric, l.chords, semis, flats).map((s) => `<span class="seg" style="min-width:${s.width}ch"><span class="c">${esc(s.chord)}</span><span class="l">${esc(s.text)}</span></span>`).join("")}</div>`;
      }).join("")}
    </section>`).join("");
}

function letraBody(song) {
  return song.parts.map((p) => {
    const verses = [[]];
    for (const t of p.lyricsLines) { if (t === "") verses.push([]); else verses[verses.length - 1].push(t); }
    const body = p.lyricsLines.length
      ? verses.filter((v) => v.length).map((v) => `<div class="lverse">${v.map((t) => `<div class="lline">${esc(t)}</div>`).join("")}</div>`).join("")
      : '<div class="linstr">Instrumental</div>';
    return `<section class="section">${p.name ? `<div class="section-label">[${esc(p.name)}]</div>` : ""}${body}</section>`;
  }).join("");
}

function songBody() {
  const { meta, song, mode, key } = state.current;
  if (meta.placeholder) {
    return '<div class="notice"><b>Música de exemplo.</b> Esta linha é só ilustrativa (título, cantor, tom e estilo inventados para mostrar o app). A letra e a cifra de verdade entram quando a música for importada.</div>';
  }
  if (mode === "cifra") {
    if (!song.hasChords) {
      return '<div class="notice"><b>Sem cifra para esta música.</b> Só a letra foi importada. Importe o link do Cifra Club para ter as cifras e o tom.</div>' + letraBody(song);
    }
    const orig = meta.originalKey;
    const semis = orig && key ? semitonesBetween(orig, key) : 0;
    return cifraBody(song, semis, key ? preferFlats(key) : false);
  }
  return letraBody(song);
}

function autoBoxHtml() {
  return `<div class="auto-box${auto.running ? " running" : ""}" id="auto-box">
    <button class="auto-play" data-action="auto-toggle" aria-label="${auto.running ? "Pausar rolagem" : "Iniciar rolagem"}" aria-pressed="${auto.running}">${auto.running ? ICON.pause : ICON.play}</button>
    <div class="spd"><button data-action="speed-down" aria-label="Mais devagar">−</button><span class="v" id="spd-v">${state.speed}</span><button data-action="speed-up" aria-label="Mais rápido">+</button></div>
  </div>`;
}

function songHeader() {
  const { meta, song, mode, key } = state.current;
  const next = nextOf(meta.id);
  const isCifra = mode === "cifra";
  const canTom = isCifra && song.hasChords && meta.originalKey && !meta.placeholder;
  let tom = "";
  if (canTom) {
    const standard = state.current.initialDefaultKey || baseKey(meta);
    const atDefault = key === standard;
    tom = `<label class="tom-box${atDefault ? " is-orig" : ""}"><span class="k">Tom</span>
      <span class="sel-wrap"><select id="tom-select" aria-label="Tom">${keyList(meta.originalKey).map((k) => `<option value="${esc(k)}"${k === key ? " selected" : ""}>${keyOptionLabel(meta, k)}</option>`).join("")}</select><span class="chev">${ICON.chevDown}</span></span>
      ${atDefault || !standard ? "" : `<button type="button" class="reset" data-action="reset-key" aria-label="Voltar ao tom ${esc(standard)}">${ICON.reset}${esc(standard)}</button>`}
    </label>`;
  }
  const nextBtn = next
    ? `<button class="next-btn" data-action="next" data-pos="top" aria-label="Próxima música: ${esc(next.title)}"><span class="nb-k">Próxima</span><span class="nb-title">${esc(next.title)}</span>${ICON.next}</button>`
    : `<button class="next-btn" data-pos="top" disabled><span class="nb-k">Fim da lista</span><span class="nb-title"></span>${ICON.next}</button>`;
  return `
    <div class="hdr-row hdr-a">
      <button type="button" class="brand-mark home-logo" data-action="back" aria-label="Voltar para a lista">${ICON.music}</button>
      <div class="sh-title">
        <h1>${esc(meta.title)}</h1>
        <div class="sh-sub"><span class="sh-artist">${esc(meta.artist)}</span>${meta.originalKey ? `<span class="badge">${esc(key || meta.originalKey)}</span>` : ""}${tagFor(meta)}${songSung(meta.id) ? '<span class="sung-mark">Já cantada</span>' : ""}${meta.placeholder ? '<span class="tag exemplo">exemplo</span>' : ""}</div>
      </div>
      <button class="icon-btn" data-action="toggle-theme" aria-label="Alternar tema claro/escuro">${themeIcon}</button>
    </div>
    <div class="hdr-row hdr-b">
      <div class="switch" role="tablist">
        <button class="${!isCifra ? "active" : ""}" data-action="set-mode" data-mode="letra" role="tab">Letra</button>
        <button class="${isCifra ? "active" : ""}" data-action="set-mode" data-mode="cifra" role="tab">Cifra</button>
      </div>
      ${tom}
      ${autoBoxHtml()}
      ${nextBtn}
    </div>
    ${songSung(meta.id) ? '<button type="button" class="kara-step" data-action="session-unmark">Desmarcar já cantada</button>' : ""}
    ${karaBar()}`;
}

function karaPrefs() {
  const id = state.current?.meta?.id;
  const saved = store.get("kara." + id, {}) || {};
  return {
    offset: Number(saved.offset) || 0,
    speed: Math.min(1.1, Math.max(0.9, Number(saved.speed) || 1)),
  };
}
function saveKaraPrefs() {
  if (!state.current) return;
  store.set("kara." + state.current.meta.id, { offset: kara.offset, speed: kara.speed });
}
function karaBar() {
  if (!kara.on) {
    const missing = state.current && state.current.sync === null;
    return `<div class="kara-bar"><button type="button" class="kara-go" data-action="kara-toggle">Karaokê</button><span class="kara-note">${missing ? "Não há letra sincronizada para esta música." : "Segue o tempo da letra. Não toca a música."}</span></div>`;
  }
  if (kara.askSession) {
    return `<div class="kara-bar is-on">
      <span class="kara-note">Para cantar, abra uma sessão.</span>
      <input id="session-name" type="text" maxlength="40" placeholder="Nome da sessão (opcional)" />
      <button type="button" class="kara-go" data-action="session-open-sing">Abrir sessão</button>
      <button type="button" class="kara-go is-stop" data-action="kara-toggle">Cancelar</button>
    </div>`;
  }
  if (!kara.sync) {
    return `<div class="kara-bar is-on"><button type="button" class="kara-go is-stop" data-action="kara-toggle">Parar</button><span class="kara-note">Não há letra sincronizada para esta música.</span></div>`;
  }
  const clock = kara.count > 0 ? String(kara.count) : (kara.playing ? "Cantando" : "Pausado");
  return `<div class="kara-bar is-on">
    <button type="button" class="kara-go" data-action="kara-play">${kara.playing || kara.count ? "Pausar" : "Iniciar"}</button>
    <button type="button" class="kara-go is-stop" data-action="kara-toggle">Parar</button>
    <button type="button" class="kara-step" data-action="kara-skip">Pular introdução</button>
    <button type="button" class="kara-step" data-action="kara-back2">−2 s</button>
    <button type="button" class="kara-step" data-action="kara-back">−0,5 s</button>
    <button type="button" class="kara-step" data-action="kara-fwd">+0,5 s</button>
    <button type="button" class="kara-step" data-action="kara-fwd2">+2 s</button>
    <button type="button" class="kara-step" data-action="kara-slow">Mais devagar</button>
    <button type="button" class="kara-step" data-action="kara-fast">Mais rápido</button>
    <span class="kara-mic is-live" id="kara-mic">${clock} · ${Math.round(kara.speed * 100)}%</span>
    <span class="kara-note">Toque numa linha para pular até ela. Não toca a música.</span>
  </div>`;
}

function songFooter() {
  const next = nextOf(state.current.meta.id);
  if (!next) {
    return '<button class="next-card" disabled><span class="nc-body"><div class="nc-k">Fim da lista</div><div class="nc-title">Era a última música</div></span></button>';
  }
  return `<button class="next-card" data-action="next" data-pos="bottom" aria-label="Próxima música: ${esc(next.title)}">
    <span class="nc-body"><div class="nc-k">Próxima música</div><div class="nc-title">${esc(next.title)}</div><div class="nc-sub">${esc(next.artist)}${listKey(next) ? " · " + esc(listKey(next)) : ""}</div></span>${ICON.next}</button>`;
}

const TRACK_ID = /^[A-Za-z0-9]{22}$/;
function trackIdOf(meta, song) {
  const direct = song?.spotifyTrackId || meta?.spotifyTrackId;
  if (TRACK_ID.test(direct || "")) return direct;
  const url = String(song?.spotifyUrl || meta?.spotifyUrl || "");
  const m = url.match(/open\.spotify\.com\/track\/([A-Za-z0-9]{22})/);
  return m ? m[1] : null;
}
function spotifySearchUrl(meta) {
  return "https://open.spotify.com/search/" + encodeURIComponent(meta.title + " " + meta.artist);
}
function embedSrc(id) {
  const theme = state.theme === "light" ? "1" : "0";
  return "https://open.spotify.com/embed/track/" + id + "?utm_source=generator&theme=" + theme;
}
function renderPlayer() {
  const el = document.getElementById("song-player");
  if (!el || !state.current) return;
  const { meta, song } = state.current;
  const id = trackIdOf(meta, song);
  if (!navigator.onLine) {
    el.innerHTML = '<p class="spotify-offline">Spotify indisponível offline</p>';
    return;
  }
  if (!id) {
    const href = spotifySearchUrl(meta);
    el.innerHTML = `<a class="spotify-fallback" href="${esc(href)}" target="_blank" rel="noopener">${ICON.spotify}<span>Abrir no Spotify</span></a>`;
    return;
  }
  const app = "https://open.spotify.com/track/" + id;
  el.innerHTML = `<div class="spotify-player">
    <iframe class="spotify-embed" title="Spotify: ${esc(meta.title)}" src="${esc(embedSrc(id))}" height="80" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy"></iframe>
    <a class="spotify-app" href="${esc(app)}" target="_blank" rel="noopener">${ICON.spotify}<span>Abrir no app</span></a>
  </div>`;
}
window.addEventListener("online", () => { if (state.current) renderPlayer(); });
window.addEventListener("offline", () => { if (state.current) renderPlayer(); });

function renderSong() {
  document.body.className = "mode-" + state.current.mode;
  app.innerHTML = '<header class="song-header" id="song-header"></header><div id="song-player"></div><main class="song-body" id="song-body"></main><footer class="song-footer" id="song-footer"></footer>';
  refreshSong();
  renderPlayer();
}
function refreshSong() {
  document.getElementById("song-header").innerHTML = songHeader();
  document.getElementById("song-body").innerHTML = songBody();
  document.getElementById("song-footer").innerHTML = songFooter();
  if (kara.on) {
    armLyricWords();
    if (kara.sync) { bindSync(); applyKaraTime(false); }
    else paintKaraoke(false);
  }
}

/* Karaokê: o relógio segue a letra sincronizada. Não toca áudio. */
const kara = {
  on: false, playing: false, sync: null, words: [], lines: [], index: 0,
  offset: 0, speed: 1, baseTime: 0, startedAt: 0, raf: 0, count: 0, countTimer: 0,
};

function armLyricWords() {
  const body = document.getElementById("song-body");
  kara.words = [];
  kara.lines = [];
  if (!body) return;
  const cifra = state.current.mode === "cifra" && state.current.song.hasChords && !state.current.song.placeholder;
  const lineEls = [...body.querySelectorAll(cifra ? ".cline" : ".lline")];
  for (const line of lineEls) {
    const holders = cifra ? [...line.querySelectorAll(".l")] : [line];
    const text = holders.map((h) => h.textContent).join("");
    const pieces = splitWords(text);
    if (!pieces.length) continue;
    const first = kara.words.length;
    const spans = pieces.map((p) => {
      const word = { norm: p.norm, raw: p.raw, els: [], line };
      kara.words.push(word);
      return word;
    });
    let cursor = 0;
    let wi = 0;
    for (const holder of holders) {
      const chunk = holder.textContent;
      const start = cursor;
      const end = cursor + chunk.length;
      holder.textContent = "";
      let at = start;
      while (wi < pieces.length && pieces[wi].end <= start) wi++;
      let local = wi;
      while (local < pieces.length && pieces[local].start < end) {
        const p = pieces[local];
        if (p.start > at) holder.append(chunk.slice(at - start, Math.min(p.start, end) - start));
        const a = Math.max(p.start, start);
        const b = Math.min(p.end, end);
        if (b > a) {
          const span = document.createElement("span");
          span.className = "kw";
          span.textContent = text.slice(a, b);
          holder.append(span);
          spans[local].els.push(span);
        }
        at = Math.max(at, b);
        if (p.end <= end) local++;
        else break;
      }
      if (at < end) holder.append(chunk.slice(at - start));
      wi = local;
      cursor = end;
    }
    kara.lines.push({ el: line, first, last: kara.words.length - 1 });
  }
  if (kara.index >= kara.words.length) kara.index = Math.max(0, kara.words.length - 1);
}

function lineIndexOf(wordIndex) {
  const i = kara.lines.findIndex((l) => wordIndex >= l.first && wordIndex <= l.last);
  return i < 0 ? 0 : i;
}

function updateKaraUi() {
  const mic = document.getElementById("kara-mic");
  if (!mic) return;
  mic.textContent = (kara.count > 0 ? String(kara.count) : (kara.playing ? "Cantando" : "Pausado")) + " · " + Math.round(kara.speed * 100) + "%";
  const play = document.querySelector("[data-action='kara-play']");
  if (play) play.textContent = kara.playing || kara.count ? "Pausar" : "Iniciar";
}

function karaNow() {
  if (!kara.playing) return kara.baseTime;
  return kara.baseTime + ((performance.now() - kara.startedAt) / 1000) * kara.speed;
}

function bindSync() {
  const texts = kara.lines.map((l) => l.el.textContent);
  const aligned = kara.sync ? alignSync(texts, kara.sync.lines || []) : texts.map(() => null);
  kara.lines.forEach((line, i) => { line.sync = aligned[i]; });
}

function paintKaraoke(scroll) {
  kara.words.forEach((w, i) => {
    for (const el of w.els) {
      el.classList.toggle("sung", i < kara.index);
      el.classList.toggle("now", i === kara.index);
    }
  });
  const li = lineIndexOf(kara.index);
  kara.lines.forEach((l, i) => l.el.classList.toggle("kara-line", i === li));
  const line = kara.lines[li];
  if (scroll && line) line.el.scrollIntoView({ block: "center", behavior: "smooth" });
}

function applyKaraTime(scroll) {
  if (!kara.lines.length) return;
  const time = karaNow() + kara.offset;
  let li = 0;
  for (let i = 0; i < kara.lines.length; i++) {
    const sync = kara.lines[i].sync;
    if (sync && time >= sync.t) li = i;
  }
  const line = kara.lines[li];
  const count = line.last - line.first + 1;
  const local = wordIndexAt(line.sync, count, time);
  const next = line.first + local;
  const changed = lineIndexOf(next) !== lineIndexOf(kara.index);
  kara.index = next;
  paintKaraoke(scroll && changed);
}

function karaLoop() {
  if (!kara.on || !kara.playing) return;
  applyKaraTime(true);
  kara.raf = requestAnimationFrame(karaLoop);
}

function karaPause() {
  if (kara.countTimer) { clearInterval(kara.countTimer); kara.countTimer = 0; }
  kara.count = 0;
  if (kara.playing) kara.baseTime = karaNow();
  kara.playing = false;
  if (kara.raf) cancelAnimationFrame(kara.raf);
  kara.raf = 0;
  updateKaraUi();
}

function karaPlay() {
  if (!kara.on || !kara.sync || kara.playing) return;
  kara.playing = true;
  kara.startedAt = performance.now();
  updateKaraUi();
  karaLoop();
}

function karaTogglePlay() {
  if (kara.playing || kara.count) karaPause();
  else karaPlay();
}

function karaSeek(time) {
  const was = kara.playing;
  karaPause();
  kara.baseTime = Math.max(0, time);
  applyKaraTime(true);
  if (was) karaPlay();
}

function karaNudge(delta) {
  if (!kara.on || !kara.sync) return;
  kara.offset = Math.round((kara.offset + delta) * 10) / 10;
  saveKaraPrefs();
  applyKaraTime(false);
}

function karaSetSpeed(delta) {
  kara.speed = Math.min(1.1, Math.max(0.9, Math.round((kara.speed + delta) * 100) / 100));
  if (kara.playing) {
    kara.baseTime = karaNow();
    kara.startedAt = performance.now();
  }
  saveKaraPrefs();
  updateKaraUi();
}

function karaSkipIntro() {
  if (!kara.sync) return;
  const first = kara.lines.find((l) => l.sync)?.sync?.t || 0;
  karaPause();
  kara.baseTime = Math.max(0, first - kara.offset);
  kara.count = 3;
  updateKaraUi();
  applyKaraTime(true);
  kara.countTimer = setInterval(() => {
    kara.count -= 1;
    if (kara.count <= 0) {
      clearInterval(kara.countTimer);
      kara.countTimer = 0;
      kara.count = 0;
      karaPlay();
    } else updateKaraUi();
  }, 1000);
}

function karaJumpLine(lineEl) {
  if (!kara.on || !kara.sync) return;
  const line = kara.lines.find((l) => l.el === lineEl);
  if (!line?.sync) return;
  karaSeek(Math.max(0, line.sync.t - kara.offset));
}

async function loadSync(id) {
  try {
    const res = await fetch(asset("data/sync/" + id + ".json"));
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function karaStart() {
  if (!state.current || state.current.meta.placeholder) return;
  if (!openSessionData()) {
    kara.on = true;
    kara.askSession = true;
    refreshSong();
    return;
  }
  kara.askSession = false;
  autoStop();
  const prefs = karaPrefs();
  kara.on = true;
  kara.sync = state.current.sync;
  kara.offset = prefs.offset;
  kara.speed = prefs.speed;
  kara.baseTime = 0;
  kara.playing = false;
  kara.index = 0;
  refreshSong();
  if (kara.sync) {
    bindSync();
    applyKaraTime(true);
  }
}

function karaStopSoft() {
  karaPause();
  kara.on = false;
  kara.askSession = false;
  kara.sync = null;
  kara.words = [];
  kara.lines = [];
}
function karaStop() {
  karaStopSoft();
  if (state.current) refreshSong();
}

/* =====================================================================
   Rolagem automática
   ===================================================================== */
const auto = { running: false, pos: 0, last: 0, raf: 0 };
const speedPx = () => SPEEDS[state.speed - 1];
const maxScroll = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

function autoUI() {
  const box = document.getElementById("auto-box");
  if (!box) return;
  box.classList.toggle("running", auto.running);
  const b = box.querySelector(".auto-play");
  b.innerHTML = auto.running ? ICON.pause : ICON.play;
  b.setAttribute("aria-pressed", String(auto.running));
  b.setAttribute("aria-label", auto.running ? "Pausar rolagem" : "Iniciar rolagem");
  const v = document.getElementById("spd-v");
  if (v) v.textContent = state.speed;
}
function autoStart() {
  if (auto.running || !state.current) return;
  if (window.scrollY >= maxScroll() - 1) return; // já está no fim
  auto.running = true;
  auto.pos = window.scrollY;
  auto.last = performance.now();
  auto.raf = requestAnimationFrame(autoTick);
  autoUI();
}
function autoStop() {
  if (auto.raf) cancelAnimationFrame(auto.raf);
  auto.raf = 0;
  if (!auto.running) return;
  auto.running = false;
  autoUI();
}
function autoToggle() { if (auto.running) autoStop(); else autoStart(); }
function autoTick(t) {
  if (!auto.running) return;
  const dt = Math.min(0.1, (t - auto.last) / 1000);
  auto.last = t;
  if (Math.abs(window.scrollY - auto.pos) > 3) auto.pos = window.scrollY; // o usuário mexeu na tela
  auto.pos += speedPx() * dt;
  const max = maxScroll();
  if (auto.pos >= max) { window.scrollTo(0, max); autoStop(); return; }
  window.scrollTo(0, auto.pos);
  auto.raf = requestAnimationFrame(autoTick);
}
function setSpeed(n) {
  state.speed = Math.min(SPEEDS.length, Math.max(1, n));
  store.set("speed", state.speed);
  autoUI();
}

/* =====================================================================
   Tela sempre ligada (Wake Lock)
   ===================================================================== */
const wake = { sentinel: null, wanted: false, requests: 0, supported: "wakeLock" in navigator };
async function wakeAcquire() {
  wake.wanted = true;
  if (!wake.supported || wake.sentinel || document.visibilityState !== "visible") return;
  try {
    wake.requests++;
    wake.sentinel = await navigator.wakeLock.request("screen");
    wake.sentinel.addEventListener("release", () => { wake.sentinel = null; });
  } catch { wake.sentinel = null; }
}
function wakeRelease() {
  wake.wanted = false;
  if (wake.sentinel) { wake.sentinel.release().catch(() => {}); wake.sentinel = null; }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && wake.wanted) wakeAcquire(); });

/* =====================================================================
   Tema
   ===================================================================== */
function applyTheme() {
  document.documentElement.setAttribute("data-theme", state.theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", state.theme === "light" ? "#f7f5f1" : "#0b0b0d");
}
function toggleTheme() {
  state.theme = state.theme === "light" ? "dark" : "light";
  store.set("theme", state.theme);
  applyTheme();
  const frame = document.querySelector(".spotify-embed");
  const id = state.current && trackIdOf(state.current.meta, state.current.song);
  if (frame && id) frame.src = embedSrc(id);
}

/* =====================================================================
   Navegação por hash: #/  e  #/song/<id>?mode=letra|cifra
   ===================================================================== */
history.scrollRestoration = "manual";

function nav(path, { replace = false, fromHome } = {}) {
  const url = "#" + path;
  const st = fromHome !== undefined ? { fromHome } : history.state;
  if (replace) history.replaceState(st, "", url); else history.pushState(st, "", url);
  route();
}

function parseHash() {
  const raw = location.hash.replace(/^#/, "") || "/";
  const [p, q] = raw.split("?");
  const params = new URLSearchParams(q || "");
  const m = p.match(/^\/song\/([^/]+)$/);
  return m ? { view: "song", id: decodeURIComponent(m[1]), mode: params.get("mode") === "cifra" ? "cifra" : "letra" } : { view: "home" };
}

let routeToken = 0;
async function route() {
  state.lastHash = location.hash;
  const r = parseHash();
  const token = ++routeToken;
  autoStop();
  if (r.view === "home") {
    karaStopSoft();
    wakeRelease();
    state.current = null;
    state.menu = null;
    renderHome();
    window.scrollTo(0, state.homeScroll);
    return;
  }
  const meta = state.index.find((s) => s.id === r.id);
  if (!meta) { history.replaceState(null, "", "#/"); return route(); }
  let song;
  try { song = await loadSong(meta); } catch (e) { app.innerHTML = `<div class="boot">Não foi possível carregar a música (${esc(e.message)}).</div>`; return; }
  if (token !== routeToken) return;
  const prev = state.current && state.current.meta.id === meta.id ? state.current : null;
  if (!prev) karaStopSoft();
  state.lastOpened = meta.id;
  const sync = prev ? prev.sync : await loadSync(meta.id);
  if (token !== routeToken) return;
  state.current = {
    meta,
    song,
    sync,
    mode: r.mode,
    key: prev ? prev.key : songKey(meta),
    initialDefaultKey: prev ? prev.initialDefaultKey : songKey(meta),
  };
  renderSong();
  window.scrollTo(0, 0);
  wakeAcquire();
}
let pendingLeave = null;
let leaveCleared = false;

function keyChanged() {
  const c = state.current;
  return !!(c && c.key && c.initialDefaultKey && c.key !== c.initialDefaultKey);
}
function persistUserKey(meta, key) {
  if (!meta || !key) return;
  if (key === baseKey(meta)) store.del("key." + meta.id);
  else store.set("key." + meta.id, key);
}
function closeKeyModal() {
  document.getElementById("key-modal")?.remove();
  document.body.classList.remove("modal-open");
}
function showKeyModal() {
  if (document.getElementById("key-modal") || !state.current) return;
  autoStop();
  const x = state.current.key;
  const y = state.current.initialDefaultKey;
  const el = document.createElement("div");
  el.id = "key-modal";
  el.className = "key-modal";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-labelledby", "key-modal-title");
  el.innerHTML = `
    <div class="key-modal-card">
      <h2 id="key-modal-title">Deixar o tom ${esc(x)} como padrão para esta música?</h2>
      <div class="key-modal-actions">
        <button type="button" class="save" data-action="save-default-key">Salvar ${esc(x)} como padrão</button>
        <button type="button" class="keep" data-action="keep-default-key">Manter ${esc(y)}</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add("modal-open");
  el.querySelector(".save").focus({ preventScroll: true });
}
function leavePromptOpen() {
  return !!(document.getElementById("key-modal") || document.getElementById("sung-modal"));
}
function needsSungAsk() {
  const c = state.current;
  return !!(c && openSessionData() && !songSung(c.meta.id));
}
function closeSungModal() {
  document.getElementById("sung-modal")?.remove();
  if (!document.getElementById("key-modal")) document.body.classList.remove("modal-open");
}
function showSungModal() {
  if (document.getElementById("sung-modal") || !state.current) return;
  autoStop();
  const el = document.createElement("div");
  el.id = "sung-modal";
  el.className = "key-modal";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-labelledby", "sung-modal-title");
  el.innerHTML = `
    <div class="key-modal-card">
      <h2 id="sung-modal-title">Esta música foi cantada?</h2>
      <div class="key-modal-actions">
        <button type="button" class="save" data-action="sung-yes">Foi cantada</button>
        <button type="button" class="keep" data-action="sung-no">Não foi</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add("modal-open");
  el.querySelector(".save").focus({ preventScroll: true });
}
function confirmSungThen(proceed) {
  if (!needsSungAsk()) { proceed(); return; }
  if (document.getElementById("sung-modal")) return;
  pendingLeave = proceed;
  showSungModal();
}
function resolveSungModal(sung) {
  const proceed = pendingLeave;
  pendingLeave = null;
  if (sung && state.current) markSung(state.current.meta.id);
  closeSungModal();
  if (proceed) proceed();
}
function confirmKeyThen(proceed) {
  if (!keyChanged()) { proceed(); return; }
  if (document.getElementById("key-modal")) return;
  pendingLeave = proceed;
  showKeyModal();
}
function confirmLeaveThen(proceed) {
  confirmSungThen(() => confirmKeyThen(() => {
    leaveCleared = true;
    proceed();
  }));
}
function resolveKeyModal(save) {
  const proceed = pendingLeave;
  pendingLeave = null;
  const cur = state.current;
  if (cur) {
    if (save) {
      persistUserKey(cur.meta, cur.key);
      cur.initialDefaultKey = cur.key;
    } else if (cur.initialDefaultKey) {
      cur.key = cur.initialDefaultKey;
    }
  }
  closeKeyModal();
  if (proceed) proceed();
}
function onNavigate() {
  if (leavePromptOpen()) {
    if (state.lastHash && location.hash !== state.lastHash) history.pushState({ fromHome: true, repHold: true }, "", state.lastHash);
    return;
  }
  if (leaveCleared) {
    leaveCleared = false;
    route();
    return;
  }
  if (location.hash === state.lastHash) return;
  const dest = parseHash();
  const sameSong = dest.view === "song" && state.current && dest.id === state.current.meta.id;
  // Trocar LETRA/CIFRA não é sair da música. Só pergunta ao ir para outra música ou para a Home.
  if (sameSong || (!keyChanged() && !needsSungAsk())) { route(); return; }
  const destHash = location.hash;
  const destState = history.state;
  const songHash = state.lastHash;
  history.pushState({ fromHome: true, repHold: true }, "", songHash || "#/");
  confirmLeaveThen(() => {
    history.replaceState(destState, "", destHash || "#/");
    route();
  });
}
window.addEventListener("popstate", onNavigate);
window.addEventListener("hashchange", onNavigate);

function openSong(id) {
  state.homeScroll = window.scrollY;
  nav("/song/" + encodeURIComponent(id), { fromHome: true });
}
function goHome() {
  autoStop();
  if (history.state && history.state.fromHome) history.back();
  else nav("/", { replace: true, fromHome: false });
}
function setMode(mode) {
  if (mode === state.current.mode) return;
  nav("/song/" + encodeURIComponent(state.current.meta.id) + "?mode=" + mode, { replace: true });
}
function setKey(k) {
  state.current.key = k;
  const y = window.scrollY;
  refreshSong();
  window.scrollTo(0, y);
}

/* =====================================================================
   Eventos
   ===================================================================== */
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) {
    if (leavePromptOpen()) return;
    const line = e.target.closest(".cline, .lline");
    if (kara.on && line) { karaJumpLine(line); return; }
    if (state.current && !kara.on && e.target.closest("#song-body")) autoToggle(); // toque na letra/cifra liga e desliga a rolagem
    return;
  }
  switch (el.dataset.action) {
    case "open-song": e.preventDefault(); openSong(el.dataset.id); break;
    case "back":
    case "home": confirmLeaveThen(goHome); break;
    case "next": {
      // O destino é o da lista agora. Salvar o tom reordena a Home e não pode mudar esta ida.
      const dest = state.current && nextOf(state.current.meta.id);
      const mode = state.current && state.current.mode;
      confirmLeaveThen(() => {
        if (!dest) return;
        autoStop();
        nav("/song/" + encodeURIComponent(dest.id) + "?mode=" + mode, { replace: true });
      });
      break;
    }
    case "save-default-key": resolveKeyModal(true); break;
    case "keep-default-key": resolveKeyModal(false); break;
    case "sung-yes": resolveSungModal(true); break;
    case "sung-no": resolveSungModal(false); break;
    case "set-mode": setMode(el.dataset.mode); break;
    case "toggle-theme": toggleTheme(); break;
    case "auto-toggle": autoToggle(); break;
    case "kara-toggle": if (kara.on) karaStop(); else karaStart(); break;
    case "session-open": startSession(document.getElementById("session-name")?.value); renderHome(); break;
    case "session-open-sing": startSession(document.getElementById("session-name")?.value); kara.askSession = false; kara.on = false; karaStart(); break;
    case "session-end": endSession(); renderHome(); break;
    case "session-hide": store.set("session.hideSung", !hideSung()); renderHome(); break;
    case "session-history": state.sessionHistoryOpen = !state.sessionHistoryOpen; renderHome(); break;
    case "session-unmark": if (state.current) { unmarkSung(state.current.meta.id); refreshSong(); } break;
    case "kara-play": karaTogglePlay(); break;
    case "kara-skip": karaSkipIntro(); break;
    case "kara-back2": karaNudge(-2); break;
    case "kara-back": karaNudge(-0.5); break;
    case "kara-fwd": karaNudge(0.5); break;
    case "kara-fwd2": karaNudge(2); break;
    case "kara-slow": karaSetSpeed(-0.05); break;
    case "kara-fast": karaSetSpeed(0.05); break;
    case "speed-up": setSpeed(state.speed + 1); break;
    case "speed-down": setSpeed(state.speed - 1); break;
    case "reset-key": e.preventDefault(); setKey(state.current.initialDefaultKey || baseKey(state.current.meta)); break;
    case "open-menu": state.menu = state.menu && state.menu.startsWith(el.dataset.menu) ? null : el.dataset.menu; updateHomeParts(); break;
    case "close-menu": state.menu = null; updateHomeParts(); break;
    case "filter-sub": state.menu = el.dataset.sub ? "filter-" + el.dataset.sub : "filter"; updateHomeParts(); break;
    case "set-filter":
      state.filter = { kind: el.dataset.kind, value: el.dataset.value ?? null };
      store.set("filter", state.filter);
      state.menu = null; updateHomeParts(); break;
    case "set-sort":
      state.sort = el.dataset.sort; store.set("sort", state.sort);
      state.menu = null; updateHomeParts(); break;
    case "clear-query": {
      state.query = "";
      const i = document.getElementById("search");
      if (i) { i.value = ""; i.focus(); }
      toggleClear(); updateHomeParts(); break;
    }
    case "clear-all":
      state.query = ""; state.filter = { kind: "todas", value: null }; store.set("filter", state.filter);
      renderHome(); break;
  }
});
function toggleClear() { const b = document.querySelector(".search .clear"); if (b) b.style.display = state.query ? "" : "none"; }
app.addEventListener("input", (e) => {
  if (e.target.id !== "search") return;
  state.query = e.target.value;
  toggleClear();
  document.getElementById("home-list").innerHTML = renderList();
  updateCount();
});
app.addEventListener("change", (e) => {
  if (e.target.id === "tom-select") { const v = e.target.value; e.target.blur(); setKey(v); }
});

// Teclado / pedal de virar página (Bluetooth): Espaço, Seta ↓, Page Down, Seta →
window.addEventListener("keydown", (e) => {
  if (leavePromptOpen()) return;
  if (!state.current) return;
  if (!(e.key === " " || e.key === "ArrowDown" || e.key === "PageDown" || e.key === "ArrowRight")) return;
  const t = e.target;
  if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
  e.preventDefault();
  if (t && /^(BUTTON|A)$/.test(t.tagName)) t.blur();
  if (e.repeat) return;
  autoToggle();
});
window.addEventListener("keyup", (e) => { if (state.current && e.key === " ") e.preventDefault(); });
window.addEventListener("pagehide", () => { autoStop(); wakeRelease(); });

/* =====================================================================
   Inicialização + Service Worker
   ===================================================================== */
async function registerSW() {
  if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
  try {
    // sw.js fica na pasta do app; o escopo é essa pasta, não a raiz do domínio.
    const script = new URL("../sw.js", import.meta.url);
    const scope = new URL("../", import.meta.url);
    const reg = await navigator.serviceWorker.register(script.href, { scope: scope.href });
    const ready = await navigator.serviceWorker.ready;
    if (navigator.onLine && ready.active) ready.active.postMessage({ type: "precache" });
    reg.update().catch(() => {});
  } catch (e) { console.warn("SW:", e); }
}

async function init() {
  applyTheme();
  try { await loadIndex(); } catch (e) {
    app.innerHTML = `<div class="boot">Não foi possível carregar o repertório (${esc(e.message)}). Abra o app uma vez com internet para guardar tudo offline.</div>`;
    return;
  }
  await route();
  registerSW();
}
window.__rep = { state, auto, wake, SPEEDS }; // para testes e depuração
init();
