// Utilitaires : formats français, appels API, calculs de position dans une distribution.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const nf = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2, minimumFractionDigits: 2 });

export const int = (n) => nf.format(Math.round(n));
export const dec1 = (n) => nf1.format(n);
export const eur = (n) => `${int(n)} €`;
export const eurM2 = (n) => `${int(n)} €/m²`;
export function eurK(n) {
  if (Math.abs(n) >= 1e6) return `${nf2.format(n / 1e6)} M€`;
  return `${int(n / 1000)} k€`;
}
// Variation signée : le signe est toujours écrit (jamais la couleur seule).
export function pct(v, digits = 1) {
  if (v == null || Number.isNaN(v)) return "n.d.";
  const s = Math.abs(v).toFixed(digits).replace(".", ",");
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${s} %`;
}
export const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
export function monthLabel(ym) {
  const [y, m] = ym.split("-");
  return `${MONTHS[+m - 1]} ${y.slice(2)}`;
}
export function dateFr(iso) {
  const [y, m, d] = iso.split("-");
  return `${+d} ${MONTHS[+m - 1]} ${y}`;
}

// ---------- API ----------
const BASE = window.API_BASE || "";
const cache = new Map();
export function api(path) {
  if (!cache.has(path)) {
    const p = fetch(BASE + path).then(async (r) => {
      if (!r.ok) {
        let detail = r.statusText;
        try { detail = (await r.json()).detail || detail; } catch { /* corps non JSON */ }
        const e = new Error(detail);
        e.status = r.status;
        throw e;
      }
      return r.json();
    });
    p.catch(() => cache.delete(path)); // on réessaie au prochain appel
    cache.set(path, p);
  }
  return cache.get(path);
}
export async function predict(body) {
  const r = await fetch(BASE + "/predict", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) {
    const e = new Error("Estimation indisponible");
    e.status = r.status;
    throw e;
  }
  return r.json();
}

// ---------- distribution ----------
// q = prix au m² aux niveaux LEVELS ; renvoie la part (0-100) des ventes sous la valeur v.
export const LEVELS = [0, 5, 10, 25, 50, 75, 90, 95, 100];
export function percentileOf(q, v) {
  if (v <= q[0]) return 0;
  if (v >= q[q.length - 1]) return 100;
  for (let i = 1; i < q.length; i++) {
    if (v <= q[i]) {
      const span = q[i] - q[i - 1];
      return span === 0 ? LEVELS[i] : LEVELS[i - 1] + ((v - q[i - 1]) / span) * (LEVELS[i] - LEVELS[i - 1]);
    }
  }
  return 100;
}

export function bucketIndex(surface, edges) {
  let i = 0;
  while (i < edges.length && surface >= edges[i]) i++;
  return i;
}

export function debounce(fn, ms = 250) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// Échelle « ronde » pour les axes.
export function niceScale(min, max, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || 10 * mag;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(6));
  return { lo, hi, ticks };
}

export function store(key, value) {
  try {
    if (value === undefined) return JSON.parse(sessionStorage.getItem(key) || "null");
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch { /* stockage indisponible : l'interface fonctionne sans */ }
  return null;
}

// ---------- géographie ----------
// Département d'un code postal : 75015 -> 75, 20090 -> 2A, 20200 -> 2B, 97100 -> 971.
export function deptOf(cp) {
  if (cp.startsWith("97") || cp.startsWith("98")) return cp.slice(0, 3);
  if (cp.startsWith("20")) return +cp < 20200 ? "2A" : "2B";
  return cp.slice(0, 2);
}
// « départements 75, 92 » pour une courte liste, « 97 départements » sinon.
export const deptText = (meta) =>
  meta.departements.length > 12 ? `${meta.departements.length} départements` : `départements ${meta.departements.join(", ")}`;
