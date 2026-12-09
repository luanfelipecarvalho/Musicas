/* localStorage com tolerância a falhas (modo privado / cota). */
const P = "rep.";
export const store = {
  get(key, fallback = null) {
    try { const v = localStorage.getItem(P + key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) { try { localStorage.setItem(P + key, JSON.stringify(value)); } catch { /* ignora */ } },
  del(key) { try { localStorage.removeItem(P + key); } catch { /* ignora */ } },
};
