// Page « Carte » : ventes par département (France entière) puis par secteur (zoom sur un département).
// Aucune tuile externe : les contours viennent de data/departements.json (IGN Admin Express, simplifiés).
import { $, $$, esc, api, int, eurM2, pct, store } from "../util.js";
import { autosize, hideTip, showTip, tableView } from "../charts.js";

const TYPE_LABEL = { all: "Tous biens", Appartement: "Appartements", Maison: "Maisons" };
const METRICS = {
  n: { label: "Ventes", long: "Nombre de ventes" },
  m2: { label: "Prix au m²", long: "Prix médian au m²" },
  evo: { label: "Évolution", long: "Évolution du prix sur 12 mois" },
};
const EVO_BREAKS = [-6, -2, 2, 6];
const EVO_LABELS = ["baisse forte", "baisse", "stable", "hausse", "hausse forte"];
const METRO_LAT0 = 46.5;

let geoPromise = null;
const loadGeo = () => (geoPromise ??= fetch(new URL("data/departements.json", document.baseURI)).then((r) => {
  if (!r.ok) throw new Error("Contours des départements introuvables.");
  return r.json();
}).catch((e) => { geoPromise = null; throw e; }));

const fmtMetric = (m, v) => (v == null ? "n.d." : m === "n" ? `${int(v)} ventes` : m === "m2" ? eurM2(v) : pct(v));
const fmtShort = (m, v) => (m === "n" ? int(v) : m === "m2" ? int(v) : pct(v, 0));

function quantileBreaks(values, k = 6) {
  const v = values.filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return [];
  const out = [];
  for (let i = 1; i < k; i++) {
    const b = v[Math.min(v.length - 1, Math.floor((i / k) * v.length))];
    if (!out.length || b > out[out.length - 1]) out.push(b);
  }
  return out;
}

export async function render(root, { arg = "", query }) {
  const [ov, secs, geo] = await Promise.all([api("/stats/overview"), api("/stats/sectors"), loadGeo()]);
  const saved = store("carte") || {};
  const st = { type: "all", metric: "n", layer: "dept", asc: false, ...saved };
  let zoom = arg;
  let hl = new Set((query?.get("cps") || "").split(",").filter((c) => /^\d{5}$/.test(c)));
  if (hl.size) st.layer = "sect";
  if (TYPE_LABEL[query?.get("t")]) st.type = query.get("t");
  let sel = null; // { kind: "dept"|"sect", id }
  let W = 0;

  const depts = new Map(geo.d.map((d) => [d.c, d]));
  const rows = new Map(ov.departements.map((r) => [r.code, r]));
  const located = secs.filter((s) => s.lat != null);
  const secByCp = new Map(secs.map((s) => [s.cp, s]));
  const hasPos = located.length > 0;
  const hlDepts = () => new Set([...hl].map((cp) => secByCp.get(cp)?.dept).filter(Boolean));

  root.innerHTML = `
    <div class="page-head">
      <h1>Carte des ventes</h1>
      <p>Où se vend-on le plus, où est-ce le plus cher, où les prix bougent-ils ? Touchez un département pour zoomer et voir ses secteurs.</p>
    </div>
    <div class="stack">
      <section class="card filters3" aria-label="Réglages de la carte">
        <div class="field"><span class="lbl" id="ct">Type de bien</span>
          <div class="seg" role="group" aria-labelledby="ct">${Object.keys(TYPE_LABEL).map((t) => `<button type="button" data-type="${t}" aria-pressed="false">${TYPE_LABEL[t]}</button>`).join("")}</div></div>
        <div class="field"><span class="lbl" id="cm">Ce que montrent les couleurs</span>
          <div class="seg" role="group" aria-labelledby="cm">${Object.keys(METRICS).map((m) => `<button type="button" data-metric="${m}" aria-pressed="false">${METRICS[m].label}</button>`).join("")}</div></div>
        <div class="field" id="layerbox"><span class="lbl" id="cl">Niveau de détail</span>
          <div class="seg" role="group" aria-labelledby="cl"><button type="button" data-layer="dept" aria-pressed="false">Départements</button><button type="button" data-layer="sect" aria-pressed="false">Secteurs</button></div></div>
      </section>
      <div class="carte-layout">
        <section class="card">
          <header><h2 id="maptitle"></h2><a id="back" href="#/carte" hidden>← France entière</a></header>
          <p class="reading" id="reading"></p>
          <div id="alert"></div>
          <div class="map" id="mapbox"></div>
          <div id="dom"></div>
          <div id="legend"></div>
        </section>
        <div class="stack carte-side">
          <section class="card" id="info" aria-live="polite"></section>
          <section class="card" id="rank"></section>
        </div>
      </div>
    </div>`;

  const box = $("#mapbox", root);

  // ---- projection : équirectangulaire corrigée de la latitude, centrée sur la vue
  const cosOf = (lat0) => Math.cos((lat0 * Math.PI) / 180);
  function ringPath(flat, c) {
    let s = "";
    for (let i = 0; i < flat.length; i += 2) s += `${i ? "L" : "M"}${(flat[i] * c).toFixed(3)} ${(-flat[i + 1]).toFixed(3)}`;
    return s + "Z";
  }
  const deptPath = (d, c) => d.p.map((r) => ringPath(r, c)).join("");
  function bboxOf(d, c) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const r of d.p) for (let i = 0; i < r.length; i += 2) {
      const x = r[i] * c, y = -r[i + 1];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  const pad = (b, f = 0.08) => ({ x: b.x - b.w * f, y: b.y - b.h * f, w: b.w * (1 + 2 * f), h: b.h * (1 + 2 * f) });
  const latCenter = (d) => {
    let a = 0, n = 0;
    for (const r of d.p) for (let i = 1; i < r.length; i += 2) { a += r[i]; n++; }
    return a / n;
  };

  // ---- valeurs et classes de couleur
  function deptValue(code) {
    const r = rows.get(code);
    if (!r) return null;
    if (st.metric === "evo") return r.evo?.[st.type] ?? null;
    const b = st.type === "all" ? r.all : r[st.type];
    return b ? b[st.metric] : null;
  }
  function sectorValue(s) {
    if (st.metric === "evo") return s.evo?.[st.type] ?? null;
    const b = s.types[st.type];
    return b ? b[st.metric] : null;
  }
  function classifier(values) {
    if (st.metric === "evo") return { cls: (v) => (v == null ? null : "dv" + EVO_BREAKS.filter((b) => v >= b).length), breaks: EVO_BREAKS, diverging: true };
    const breaks = quantileBreaks(values);
    return { cls: (v) => (v == null ? null : "k" + breaks.filter((b) => v >= b).length), breaks, diverging: false };
  }
  function legendHtml(c, bubbles) {
    const m = st.metric;
    const n = c.diverging ? 5 : c.breaks.length + 1;
    const labels = [];
    for (let i = 0; i < n; i++) {
      if (c.diverging) labels.push(EVO_LABELS[i] + (i === 0 ? ` (< ${pct(c.breaks[0], 0)})` : i === n - 1 ? ` (≥ ${pct(c.breaks[n - 2], 0)})` : ""));
      else if (i === 0) labels.push(`< ${fmtShort(m, c.breaks[0])}`);
      else if (i === n - 1) labels.push(`≥ ${fmtShort(m, c.breaks[n - 2])}`);
      else labels.push(`${fmtShort(m, c.breaks[i - 1])} – ${fmtShort(m, c.breaks[i])}`);
    }
    const sw = labels.map((l, i) => `<span><i style="background:var(--${c.diverging ? "d" : "r"}${i})"></i>${esc(l)}</span>`).join("");
    const size = bubbles ? `<p class="small muted" style="margin-top:6px">Un cercle est un secteur (code postal) : plus il est grand, plus il y a eu de ventes.</p>` : "";
    return `<p class="small muted" style="margin-top:10px"><b>${esc(METRICS[m].long)}</b>${m === "m2" ? " (€/m²)" : ""}</p><div class="lg">${sw}<span><i class="nodata"></i>pas assez de ventes</span></div>${size}`;
  }

  // ---- phrase de lecture en français courant
  function readingHtml(focusD) {
    const t = TYPE_LABEL[st.type].toLowerCase();
    const src = focusD
      ? secs.filter((s) => s.dept === zoom).map((s) => ({ name: s.nom || s.cp, b: s.types[st.type], evo: s.evo?.[st.type] }))
      : ov.departements.map((r) => ({ name: depts.get(r.code)?.n || r.code, b: st.type === "all" ? r.all : r[st.type], evo: r.evo?.[st.type] }));
    const it = src.filter((x) => x.b && x.b.n);
    if (!it.length) return "";
    const by = (f, dir) => it.filter((x) => f(x) != null).sort((a, b) => dir * (f(a) - f(b)))[0];
    const act = by((x) => x.b.n, -1), cher = by((x) => x.b.m2, -1), bon = by((x) => x.b.m2, 1), hausse = by((x) => x.evo, -1);
    const where = focusD ? `Dans ${esc(focusD.n)}` : "En France";
    const parts = [`on vend le plus à <b>${esc(act.name)}</b> (${int(act.b.n)} ventes)`];
    if (cher) parts.push(`le plus cher à <b>${esc(cher.name)}</b> (${eurM2(cher.b.m2)})`);
    if (bon && bon !== cher) parts.push(`le moins cher à <b>${esc(bon.name)}</b> (${eurM2(bon.b.m2)})`);
    if (hausse && hausse.evo > 0) parts.push(`les prix montent le plus à <b>${esc(hausse.name)}</b> (${pct(hausse.evo)} sur 12 mois)`);
    return `${where}, pour ${esc(t)} : ${parts.join(" ; ")}.`;
  }

  // ---- dessin d'une scène SVG (carte principale ou vignette d'outre-mer)
  function scene({ codes, view, c, cls, bubbles, px, focus, tile }) {
    const hlDeptSet = hlDepts();
    const paths = codes.map((code) => {
      const d = depts.get(code);
      const k = bubbles ? "" : cls.cls(deptValue(code)) || "nodata";
      const dim = focus && code !== focus ? " dim" : "";
      const on = sel?.kind === "dept" && sel.id === code ? " sel" : "";
      const hd = !hasPos && hlDeptSet.has(code) ? " hl" : "";
      return `<path class="dp ${bubbles ? "plain" : k}${dim}${on}${hd}" data-code="${esc(code)}" d="${deptPath(d, c)}"><title>${esc(d.n)}</title></path>`;
    }).join("");
    let circles = "";
    const list = [];
    if (bubbles) {
      const maxN = Math.max(1, ...bubbles.map((s) => s.types[st.type]?.n || 0));
      const rmax = tile ? 5 : focus ? 11 : 6.5, rmin = tile ? 1.6 : focus ? 3 : 1.6;
      const sorted = [...bubbles].sort((a, b) => (b.types[st.type]?.n || 0) - (a.types[st.type]?.n || 0));
      const order = [...sorted.filter((s) => !hl.has(s.cp)), ...sorted.filter((s) => hl.has(s.cp))];
      const rings = [];
      circles = order.map((s) => {
        const x = s.lon * c, y = -s.lat;
        if (x < view.x || x > view.x + view.w || y < view.y || y > view.y + view.h) return "";
        const on = hl.has(s.cp);
        const r = Math.max(on ? 5 : 0, rmin + Math.sqrt((s.types[st.type]?.n || 0) / maxN) * (rmax - rmin)) / px;
        list.push({ x, y, s, r });
        if (on) rings.push(`<circle class="ring" cx="${x.toFixed(3)}" cy="${y.toFixed(3)}" r="${(r + 4 / px).toFixed(3)}"/>`);
        const flag = (on ? " hl" : "") + (sel?.kind === "sect" && sel.id === s.cp ? " pick" : "");
        return `<circle class="bb ${cls.cls(sectorValue(s)) || "nodata"}${flag}" cx="${x.toFixed(3)}" cy="${y.toFixed(3)}" r="${r.toFixed(3)}"/>`;
      }).join("") + rings.join("");
    }
    let labels = "";
    const tag = (x, y, dy, name) => `<text class="lb" x="${x.toFixed(3)}" y="${(y + dy).toFixed(3)}" style="font-size:${(11 / px).toFixed(3)}px;stroke-width:${(3 / px).toFixed(3)}px">${esc(name.length > 18 ? name.slice(0, 17) + "…" : name)}</text>`;
    if (bubbles && focus) {
      const top = [...list].sort((a, b) => (b.s.types[st.type]?.n || 0) - (a.s.types[st.type]?.n || 0)).slice(0, 6);
      labels = top.map((b) => tag(b.x, b.y, -(b.r + 3 / px), b.s.nom || b.s.cp)).join("");
    } else if (!bubbles && !focus && !tile) {
      const top = codes.map((code) => ({ code, v: deptValue(code) })).filter((x) => x.v != null).sort((a, b) => b.v - a.v).slice(0, 6);
      labels = top.map((x) => { const bb = bboxOf(depts.get(x.code), c); return tag(bb.x + bb.w / 2, bb.y + bb.h / 2, 0, depts.get(x.code).n); }).join("");
    }
    return {
      list,
      html: `<svg viewBox="${view.x.toFixed(3)} ${view.y.toFixed(3)} ${view.w.toFixed(3)} ${view.h.toFixed(3)}" role="img" aria-label="${esc(tile ? depts.get(codes[0]).n : "Carte de France")}" ${tile ? `data-tile="${esc(codes[0])}"` : ""}>
        ${tile ? "" : `<defs><pattern id="nd" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" style="fill:var(--surface-2)"/><line x1="0" y1="0" x2="0" y2="6" style="stroke:var(--line)" stroke-width="2"/></pattern></defs>`}
        <g>${paths}</g><g>${circles}</g><g>${labels}</g></svg>`,
    };
  }

  let pickList = []; // bulles de la carte principale, pour trouver la plus proche d'un clic

  function paint() {
    if (!W) return;
    const focusD = zoom && depts.get(zoom);
    const metro = geo.d.filter((d) => !d.o).map((d) => d.c);
    const overseas = geo.d.filter((d) => d.o).map((d) => d.c);
    const bubbleMode = focusD ? true : st.layer === "sect";
    $("#layerbox", root).hidden = !!focusD;
    $("#back", root).hidden = !focusD;
    $("#maptitle", root).textContent = focusD ? `${focusD.n} (${focusD.c})` : bubbleMode ? "Secteurs de vente, France entière" : "Départements, France entière";

    // classes : quantiles calculés sur ce qui est affiché
    let cls;
    if (bubbleMode) {
      const pool = (focusD ? located.filter((s) => s.dept === zoom) : located);
      cls = classifier(pool.map(sectorValue));
    } else cls = classifier([...depts.keys()].map(deptValue));

    const c0 = focusD ? cosOf(latCenter(focusD)) : cosOf(METRO_LAT0);
    let view;
    if (focusD) view = pad(bboxOf(focusD, c0), 0.1);
    else view = pad(metroBox(c0), 0.02);
    const px = W / view.w;
    const main = scene({
      codes: focusD ? (focusD.o ? [zoom] : metro) : metro,
      view, c: c0, cls, px, focus: focusD ? zoom : null,
      bubbles: bubbleMode ? (focusD ? located.filter((s) => s.dept === zoom) : located) : null,
    });
    pickList = main.list;
    box.innerHTML = main.html;

    // vignettes d'outre-mer (France entière uniquement)
    const dom = $("#dom", root);
    if (focusD) dom.innerHTML = "";
    else {
      const tw = Math.floor((W - 24) / 4);
      dom.innerHTML = `<p class="small muted" style="margin:10px 0 4px">Outre-mer (échelles différentes)</p><div class="tiles">${overseas.map((code) => {
        const d = depts.get(code), c = cosOf(latCenter(d));
        const v = pad(bboxOf(d, c), 0.12);
        const s = scene({ codes: [code], view: v, c, cls, px: tw / v.w, tile: code, bubbles: bubbleMode ? located.filter((x) => x.dept === code) : null });
        return `<figure>${s.html}<figcaption>${esc(d.n)}</figcaption></figure>`;
      }).join("")}</div>`;
    }
    $("#legend", root).innerHTML = legendHtml(cls, bubbleMode && hasPos);
    $("#reading", root).innerHTML = readingHtml(focusD);
    let alert = "";
    if (!rows.size) alert = `<p class="note warn"><b>Aucune donnée.</b> Lancez <code>dvc repro</code>, puis <code>modal deploy deploy/modal_app.py</code>.</p>`;
    else if (bubbleMode && !hasPos) alert = `<p class="note warn"><b>Les secteurs ne peuvent pas être placés sur la carte.</b> Les statistiques en ligne ne contiennent pas leur position. Les chiffres restent lisibles dans le classement. Pour afficher les cercles : lancez <code>dvc repro</code> (étape <code>stats</code>), puis <code>modal deploy deploy/modal_app.py</code>.</p>`;
    else if (focusD && !located.some((s) => s.dept === zoom)) alert = `<p class="note">Aucun secteur de ce département n'a de position connue pour ce filtre.</p>`;
    $("#alert", root).innerHTML = alert;
    paintInfo();
    paintRank();
    $$(".seg button", root).forEach((b) => {
      if (b.dataset.type) b.setAttribute("aria-pressed", String(b.dataset.type === st.type));
      if (b.dataset.metric) b.setAttribute("aria-pressed", String(b.dataset.metric === st.metric));
      if (b.dataset.layer) b.setAttribute("aria-pressed", String(b.dataset.layer === st.layer));
    });
  }

  let metroBoxCache = null;
  function metroBox(c) {
    if (!metroBoxCache || metroBoxCache.c !== c) {
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const d of geo.d) if (!d.o) { const b = bboxOf(d, c); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
      metroBoxCache = { c, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
    }
    return metroBoxCache.box;
  }

  // ---- panneau d'information
  function paintInfo() {
    const el = $("#info", root);
    const t = TYPE_LABEL[st.type].toLowerCase();
    if (sel?.kind === "sect") {
      const s = secByCp.get(sel.id);
      const b = s.types[st.type];
      const dn = depts.get(s.dept)?.n || s.dept;
      el.innerHTML = `<h2>${esc(s.nom || s.cp)} <span class="muted">${esc(s.cp)}</span></h2><p class="muted small">${esc(dn)} · ${esc(t)}</p>
        ${b ? `<div class="facts" style="grid-template-columns:repeat(3,1fr)"><div class="fact"><b>${int(b.n)}</b><span>ventes</span></div><div class="fact"><b>${int(b.m2)}</b><span>€/m² médian</span></div><div class="fact"><b>${s.evo?.[st.type] == null ? "n.d." : pct(s.evo[st.type])}</b><span>sur 12 mois</span></div></div>` : `<p class="note">Pas assez de ventes pour ce type de bien.</p>`}
        <p style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><a class="btn primary" style="text-decoration:none" href="#/secteurs/${esc(s.cp)}">Détail du secteur</a><a class="btn" style="text-decoration:none" href="#/comparer?cp=${esc(s.cp)}">Comparer mon bien</a></p>`;
      return;
    }
    if (sel?.kind === "dept" || zoom) {
      const code = sel?.id || zoom;
      const d = depts.get(code), r = rows.get(code);
      const b = r && (st.type === "all" ? r.all : r[st.type]);
      let body;
      if (b) {
        body = `<div class="facts" style="grid-template-columns:repeat(3,1fr)"><div class="fact"><b>${int(b.n)}</b><span>ventes</span></div><div class="fact"><b>${int(b.m2)}</b><span>€/m² médian</span></div><div class="fact"><b>${r.evo?.[st.type] == null ? "n.d." : pct(r.evo[st.type])}</b><span>sur 12 mois</span></div></div>`;
      } else if (["57", "67", "68", "976"].includes(code)) body = `<p class="note">Ce département ne figure pas dans les données DVF (régime du livre foncier ou Mayotte).</p>`;
      else body = `<p class="note">Pas assez de ventes publiées pour ${esc(t)} dans ce département.</p>`;
      el.innerHTML = `<h2>${esc(d?.n || code)} <span class="muted">${esc(code)}</span></h2><p class="muted small">${esc(t)}</p>${body}${zoom === code ? "" : `<p style="margin-top:12px"><a class="btn primary" style="text-decoration:none;display:inline-block" href="#/carte/${esc(code)}">Zoomer sur ce département</a></p>`}`;
      return;
    }
    if (hl.size) {
      const chips = [...hl].filter((cp) => secByCp.has(cp)).map((cp) => `<button type="button" class="chip" data-pick="${esc(cp)}">${esc(secByCp.get(cp).nom || cp)} ${esc(cp)}</button>`).join(" ");
      el.innerHTML = `<h2>Secteurs de l'assistant</h2><p class="muted small" style="margin-bottom:8px">${hasPos ? "Entourés en orange sur la carte." : "Leur position n'est pas disponible : les départements concernés sont entourés en orange."} Touchez-en un pour le détail.</p><div style="display:flex;flex-wrap:wrap;gap:6px">${chips}</div>`;
      return;
    }
    el.innerHTML = `<h2>Touchez la carte</h2><p class="muted small">Survolez ou touchez un département${st.layer === "sect" ? " ou un secteur" : ""} pour lire ses chiffres. Les zones hachurées n'ont pas assez de ventes publiées.</p>`;
  }

  // ---- classement sous la carte
  function paintRank() {
    const el = $("#rank", root);
    const m = st.metric;
    let items;
    if (zoom) {
      items = located.concat(secs.filter((s) => s.lat == null)).filter((s) => s.dept === zoom).map((s) => ({ id: s.cp, kind: "sect", name: s.nom || s.cp, small: s.cp, v: sectorValue(s), n: s.types[st.type]?.n, m2: s.types[st.type]?.m2 })).filter((x) => x.v != null);
    } else {
      items = [...rows.keys()].map((code) => {
        const r = rows.get(code), b = st.type === "all" ? r.all : r[st.type];
        return { id: code, kind: "dept", name: depts.get(code)?.n || code, small: code, v: deptValue(code), n: b?.n, m2: b?.m2 };
      }).filter((x) => x.v != null);
    }
    items.sort((a, b) => (st.asc ? a.v - b.v : b.v - a.v));
    const top = items.slice(0, 10);
    const max = Math.max(1, ...top.map((x) => Math.abs(x.v)));
    const li = top.map((x, i) => `<li><button type="button" data-${x.kind === "dept" ? "code" : "cp"}="${esc(x.id)}"><span class="pos">${i + 1}</span><span class="nm">${esc(x.name)}<small>${esc(x.small)}</small></span><span class="val">${esc(fmtMetric(m, x.v))}</span><span class="barrow"><i style="width:${(Math.abs(x.v) / max) * 100}%;background:var(--${m === "evo" ? (x.v >= 0 ? "pos" : "neg") : "market"})"></i></span><span class="sub">${x.n != null ? `${int(x.n)} ventes · ${eurM2(x.m2)}` : ""}</span></button></li>`).join("");
    const tbl = tableView([zoom ? "Secteur" : "Département", "Ventes", "€/m²", "Valeur affichée"], items.map((x) => [`${x.name} ${x.small}`, x.n == null ? "—" : int(x.n), x.m2 == null ? "—" : int(x.m2), fmtMetric(m, x.v)]), "Voir tous les chiffres");
    el.innerHTML = `<header><h2>${zoom ? "Secteurs du département" : "Départements"} · ${esc(METRICS[m].label.toLowerCase())}</h2></header>
      <div class="seg" style="max-width:340px;margin-bottom:6px" role="group" aria-label="Ordre"><button type="button" data-asc="0" aria-pressed="${!st.asc}">Plus élevés</button><button type="button" data-asc="1" aria-pressed="${st.asc}">Plus bas</button></div>
      ${top.length ? `<ol class="rank${m === "evo" ? " diverge" : ""}">${li}</ol>${tbl}` : `<div class="empty"><b>Rien à classer</b>Pas assez de ventes pour ce filtre.</div>`}`;
  }

  // ---- interactions
  const svgPoint = (svg, ev) => {
    const m = svg.getScreenCTM();
    if (!m) return null;
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX; pt.y = ev.clientY;
    const p = pt.matrixTransform(m.inverse());
    return { x: p.x, y: p.y, k: m.a };
  };
  function nearestBubble(ev) {
    const svg = box.querySelector("svg");
    const p = svg && svgPoint(svg, ev);
    if (!p || !pickList.length) return null;
    const lim = ((ev.pointerType === "touch" ? 24 : 12) / p.k) ** 2;
    let best = null, bd = lim;
    for (const b of pickList) {
      const d = (b.x - p.x) ** 2 + (b.y - p.y) ** 2;
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }
  function choose(next) {
    sel = next;
    // seuls la surbrillance et le panneau changent : pas besoin de tout redessiner
    $$("path.dp.sel, circle.pick", box).forEach((n) => n.classList.remove("sel", "pick"));
    if (sel?.kind === "dept") $$(`path[data-code="${CSS.escape(sel.id)}"]`, root).forEach((n) => n.classList.add("sel"));
    paintInfo();
  }
  box.addEventListener("click", (e) => {
    const b = nearestBubble(e);
    if (b) { choose({ kind: "sect", id: b.s.cp }); paintPick(b.s.cp); return; }
    const p = e.target.closest("path[data-code]");
    if (p && !zoom) choose({ kind: "dept", id: p.dataset.code });
    else if (p && zoom && p.dataset.code !== zoom) location.hash = `#/carte/${p.dataset.code}`;
  });
  box.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    const b = nearestBubble(e);
    if (b) {
      const s = b.s, v = sectorValue(s);
      showHover(e, `<b>${esc(s.nom || s.cp)} ${esc(s.cp)}</b>${esc(fmtMetric(st.metric, v))}`);
      return;
    }
    const p = e.target.closest("path[data-code]");
    if (p) showHover(e, `<b>${esc(depts.get(p.dataset.code).n)}</b>${esc(fmtMetric(st.metric, deptValue(p.dataset.code)))}`);
    else hideTip();
  });
  box.addEventListener("pointerleave", hideTip);
  function paintPick(cp) {
    $$("circle.pick", box).forEach((n) => n.classList.remove("pick"));
    const b = pickList.find((x) => x.s.cp === cp);
    if (!b) return;
    const idx = pickList.indexOf(b);
    const circles = $$("circle.bb", box);
    // même ordre que pickList (les bulles hors vue ne sont pas dessinées)
    circles[idx]?.classList.add("pick");
  }
  const showHover = (e, html) => showTip(html, e.clientX, e.clientY);

  root.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    const tile = e.target.closest("svg[data-tile] path[data-code]");
    if (tile) { choose({ kind: "dept", id: tile.dataset.code }); return; }
    if (!t) return;
    if (t.dataset.type) { st.type = t.dataset.type; store("carte", st); paint(); }
    else if (t.dataset.metric) { st.metric = t.dataset.metric; store("carte", st); paint(); }
    else if (t.dataset.layer) { st.layer = t.dataset.layer; store("carte", st); paint(); }
    else if (t.dataset.asc != null) { st.asc = t.dataset.asc === "1"; store("carte", st); paintRank(); }
    else if (t.dataset.code) location.hash = `#/carte/${t.dataset.code}`;
    else if (t.dataset.cp) location.hash = `#/secteurs/${t.dataset.cp}`;
    else if (t.dataset.pick) { sel = { kind: "sect", id: t.dataset.pick }; paint(); }
  });

  ctrl = {
    update({ arg: a = "", query: q }) {
      zoom = a;
      sel = null;
      hl = new Set((q?.get("cps") || "").split(",").filter((c) => /^\d{5}$/.test(c)));
      if (hl.size) st.layer = "sect";
      if (TYPE_LABEL[q?.get("t")]) st.type = q.get("t");
      paint();
      scrollTo({ top: 0 });
    },
  };
  autosize(box, (w) => { W = w; paint(); });
}

let ctrl = null;
// Appelé par le routeur quand seul le département ou les secteurs surlignés changent.
export function update(args) { ctrl?.update(args); }
