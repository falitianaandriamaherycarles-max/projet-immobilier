// Graphiques SVG sans dépendance. Chaque fonction se redessine quand la largeur change.
import { esc, niceScale, int } from "./util.js";

const tip = document.getElementById("tip");
export function showTip(html, cx, cy) {
  tip.innerHTML = html;
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = cx + 14, y = cy - r.height - 12;
  if (x + r.width > innerWidth - 8) x = cx - r.width - 14;
  if (x < 8) x = 8;
  if (y < 8) y = cy + 18;
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}
export const hideTip = () => { tip.hidden = true; };
addEventListener("scroll", hideTip, { passive: true });

export function autosize(el, draw) {
  let last = 0;
  const run = () => {
    const w = Math.floor(el.clientWidth);
    if (w > 0 && w !== last) { last = w; draw(w, el); }
  };
  const ro = new ResizeObserver(() => { if (!el.isConnected) ro.disconnect(); else run(); });
  ro.observe(el);
  run();
}

export const COLORS = { market: "var(--market)", house: "var(--house)", mine: "var(--mine)", ai: "var(--ai)", pos: "var(--pos)", neg: "var(--neg)" };
export const legendHtml = (items) =>
  `<div class="legend">${items
    .map((i) => `<span><i class="${i.dot ? "dotm" : ""}" style="background:${COLORS[i.cls]}"></i>${esc(i.label)}</span>`)
    .join("")}</div>`;

export function tableView(cols, rows, summary = "Voir les chiffres") {
  const head = cols.map((c) => `<th scope="col">${esc(c)}</th>`).join("");
  const body = rows.map((r) => `<tr>${r.map((v, i) => (i === 0 ? `<th scope="row">${esc(v)}</th>` : `<td>${esc(v)}</td>`)).join("")}</tr>`).join("");
  return `<details class="tbl"><summary>${esc(summary)}</summary><div class="tablewrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div></details>`;
}

const px = (n) => +n.toFixed(1);
const topRounded = (x, y, w, h, r) => {
  r = Math.min(r, w / 2, h);
  return `M${px(x)},${px(y + h)}V${px(y + r)}Q${px(x)},${px(y)} ${px(x + r)},${px(y)}H${px(x + w - r)}Q${px(x + w)},${px(y)} ${px(x + w)},${px(y + r)}V${px(y + h)}Z`;
};
const rightRounded = (x, y, w, h, r) => {
  r = Math.min(r, h / 2, w);
  return `M${px(x)},${px(y)}H${px(x + w - r)}Q${px(x + w)},${px(y)} ${px(x + w)},${px(y + r)}V${px(y + h - r)}Q${px(x + w)},${px(y + h)} ${px(x + w - r)},${px(y + h)}H${px(x)}Z`;
};

// Place des étiquettes sans chevauchement : renvoie, pour chacune, un décalage de ligne.
function layoutLabels(items, w, charW = 6.4) {
  const rows = [];
  return items
    .map((it) => ({ ...it, half: (it.text.length * charW) / 2 + 4 }))
    .sort((a, b) => a.x - b.x)
    .map((it) => {
      const cx = Math.min(Math.max(it.x, it.half), w - it.half);
      let r = 0;
      while (rows[r] && rows[r] > cx - it.half) r++;
      rows[r] = cx + it.half;
      return { ...it, cx, row: r };
    });
}

/* ---------------------------------------------------------------
   Bande de prix : fourchette du marché (5–95 %, 25–75 %, médiane) + repères
   --------------------------------------------------------------- */
export function rangeStrip(el, { q, markers, fmt, unit = "€/m²" }) {
  autosize(el, (w) => {
    const vals = [q[1], q[7], ...markers.map((m) => m.value)];
    const sc = niceScale(Math.min(...vals) * 0.9, Math.max(...vals) * 1.06, w < 420 ? 3 : 5);
    const L = 8, R = 8;
    const X = (v) => L + ((v - sc.lo) / (sc.hi - sc.lo)) * (w - L - R);
    const above = layoutLabels(markers.filter((m) => m.side === "above").map((m) => ({ ...m, x: X(m.value), text: `${m.name} ${fmt(m.value)}` })), w);
    const below = layoutLabels(markers.filter((m) => m.side !== "above").map((m) => ({ ...m, x: X(m.value), text: `${m.name} ${fmt(m.value)}` })), w);
    const topPad = 38 + (Math.max(-1, ...above.map((a) => a.row)) + 1) * 16;
    const by = topPad + 8, bh = 24;       // boîte 25-75 %
    const axisY = by + bh + 14 + (Math.max(-1, ...below.map((b) => b.row)) + 1) * 16 + 18;
    const H = axisY + 24;
    let s = `<svg viewBox="0 0 ${w} ${H}" role="img" aria-label="Position du prix par rapport à la fourchette du marché">`;
    sc.ticks.forEach((t) => { s += `<line class="grid" x1="${px(X(t))}" x2="${px(X(t))}" y1="${by - 8}" y2="${axisY}"/><text x="${px(X(t))}" y="${axisY + 16}" text-anchor="middle">${int(t)}</text>`; });
    s += `<text x="${w - R}" y="${axisY + 16 + 0}" text-anchor="end" style="display:none">${unit}</text>`;
    const cy = by + bh / 2;
    s += `<line class="c-market" stroke-width="2" x1="${px(X(q[1]))}" x2="${px(X(q[7]))}" y1="${cy}" y2="${cy}"/>`;
    [q[1], q[7]].forEach((v) => { s += `<line class="c-market" stroke-width="2" x1="${px(X(v))}" x2="${px(X(v))}" y1="${cy - 7}" y2="${cy + 7}"/>`; });
    s += `<rect class="band c-market" stroke-width="1.5" x="${px(X(q[3]))}" y="${by}" width="${px(Math.max(2, X(q[5]) - X(q[3])))}" height="${bh}" rx="6" style="fill:var(--market-soft)"/>`;
    s += `<line class="c-market" stroke-width="3" x1="${px(X(q[4]))}" x2="${px(X(q[4]))}" y1="${by}" y2="${by + bh}"/>`;
    s += `<rect class="hit" x="${px(X(q[1]))}" y="${by - 4}" width="${px(X(q[7]) - X(q[1]))}" height="${bh + 8}" data-k="range"/>`;
    markers.forEach((m) => {
      const x = X(m.value), isAbove = m.side === "above";
      if (m.kind === "median") return;
      s += `<line class="c-${m.cls}" stroke-width="2.5" x1="${px(x)}" x2="${px(x)}" y1="${isAbove ? by - 12 : by - 2}" y2="${isAbove ? by + bh + 2 : by + bh + 12}"/>`;
      s += `<circle class="c-${m.cls} ring" r="6" cx="${px(x)}" cy="${isAbove ? by - 12 : by + bh + 12}"/>`;
    });
    above.forEach((a) => { s += `<text class="ink lbl-pin" x="${px(a.cx)}" y="${topPad - 16 - a.row * 16}" text-anchor="middle">${esc(a.text)}</text>`; });
    below.forEach((b) => { s += `<text class="${b.kind === "median" ? "" : "ink lbl-pin"}" x="${px(b.cx)}" y="${by + bh + 30 + b.row * 16}" text-anchor="middle">${esc(b.text)}</text>`; });
    s += `<line class="axis" x1="${L}" x2="${w - R}" y1="${axisY}" y2="${axisY}"/></svg>`;
    el.innerHTML = s;
    const hit = el.querySelector(".hit");
    const show = (e) => showTip(`<b>Marché (${esc(unit)})</b>9 ventes sur 10 entre ${fmt(q[1])} et ${fmt(q[7])}<br>Une sur deux entre ${fmt(q[3])} et ${fmt(q[5])}<br>Médiane ${fmt(q[4])}`, e.clientX, e.clientY);
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", hideTip);
  });
}

/* ---------------------------------------------------------------
   Histogramme (classes de prix au m²) avec repères verticaux
   --------------------------------------------------------------- */
export function histogram(el, { counts, start, step, markers = [], fmt, unitLabel = "ventes" }) {
  let first = counts.findIndex((c) => c > 0), last = counts.length - 1 - [...counts].reverse().findIndex((c) => c > 0);
  if (first < 0) { el.innerHTML = '<p class="muted">Pas assez de ventes pour tracer la distribution.</p>'; return; }
  for (const m of markers) {
    const i = Math.floor((m.value - start) / step);
    first = Math.min(first, Math.max(0, i - 1));
    last = Math.max(last, Math.min(counts.length - 1, i + 1));
  }
  first = Math.max(0, first - 1); last = Math.min(counts.length - 1, last + 1);
  const view = counts.slice(first, last + 1);
  const x0 = start + first * step, x1 = start + (last + 1) * step;
  autosize(el, (w) => {
    const H = 190, L = 30, R = 8, T = 30, B = 26;
    const sc = niceScale(0, Math.max(...view), 3);
    const X = (v) => L + ((v - x0) / (x1 - x0)) * (w - L - R);
    const Y = (v) => T + (1 - v / sc.hi) * (H - T - B);
    let s = `<svg viewBox="0 0 ${w} ${H}" role="img" aria-label="Distribution des ventes par prix au m²">`;
    sc.ticks.forEach((t) => { s += `<line class="grid" x1="${L}" x2="${w - R}" y1="${px(Y(t))}" y2="${px(Y(t))}"/><text x="${L - 6}" y="${px(Y(t)) + 4}" text-anchor="end">${int(t)}</text>`; });
    const bw = Math.max(1, (w - L - R) / view.length);
    view.forEach((c, i) => {
      const x = X(x0 + i * step);
      if (c > 0) s += `<g class="b" data-i="${i}"><rect class="hit" x="${px(x)}" y="${T}" width="${px(bw)}" height="${H - T - B}"/><path class="bar c-market" d="${topRounded(x + 0.5, Y(c), Math.max(1, bw - 1), H - B - Y(c), 3)}"/></g>`;
    });
    s += `<line class="axis" x1="${L}" x2="${w - R}" y1="${H - B}" y2="${H - B}"/>`;
    const ticks = niceScale(x0, x1, w < 420 ? 3 : 5).ticks.filter((t) => t >= x0 && t <= x1);
    ticks.forEach((t) => { s += `<text x="${px(X(t))}" y="${H - 8}" text-anchor="middle">${int(t)}</text>`; });
    const lab = layoutLabels(markers.map((m) => ({ ...m, x: X(m.value), text: `${m.name} ${fmt(m.value)}` })), w);
    markers.forEach((m) => {
      if (m.value < x0 || m.value > x1) return;
      s += `<line class="c-${m.cls}" stroke-width="2.5" x1="${px(X(m.value))}" x2="${px(X(m.value))}" y1="${T - 6}" y2="${H - B}"/><circle class="c-${m.cls} ring" r="5" cx="${px(X(m.value))}" cy="${T - 6}"/>`;
    });
    lab.forEach((a) => { s += `<text class="ink lbl-pin" x="${px(a.cx)}" y="${T - 14 - a.row * 0}" text-anchor="middle" ${a.row ? 'dy="-14"' : ""}>${esc(a.text)}</text>`; });
    s += `</svg>`;
    el.innerHTML = s;
    el.querySelectorAll("g.b").forEach((g) => {
      const i = +g.dataset.i, c = view[i];
      const show = (e) => showTip(`<b>${fmt(x0 + i * step)} à ${fmt(x0 + (i + 1) * step)}</b>${int(c)} ${unitLabel}`, e.clientX, e.clientY);
      g.addEventListener("pointermove", show); g.addEventListener("pointerdown", show); g.addEventListener("pointerleave", hideTip);
    });
  });
}

/* ---------------------------------------------------------------
   Courbes (séries temporelles) avec repères horizontaux
   --------------------------------------------------------------- */
export function lineChart(el, { labels, series, refs = [], fmt, fmtTip, height = 210, minZero = false }) {
  autosize(el, (w) => {
    const L = 46, R = 14, T = 22, B = 26;
    const all = series.flatMap((s) => s.values.filter((v) => v != null)).concat(refs.map((r) => r.value));
    if (!all.length) { el.innerHTML = '<p class="muted">Pas assez de ventes pour tracer cette courbe.</p>'; return; }
    const sc = niceScale(minZero ? 0 : Math.min(...all) * 0.97, Math.max(...all) * 1.03, 4);
    const n = labels.length;
    const X = (i) => L + (n === 1 ? (w - L - R) / 2 : (i / (n - 1)) * (w - L - R));
    const Y = (v) => T + (1 - (v - sc.lo) / (sc.hi - sc.lo)) * (height - T - B);
    let s = `<svg viewBox="0 0 ${w} ${height}" role="img" aria-label="Évolution dans le temps">`;
    sc.ticks.forEach((t) => { s += `<line class="grid" x1="${L}" x2="${w - R}" y1="${px(Y(t))}" y2="${px(Y(t))}"/><text x="${L - 6}" y="${px(Y(t)) + 4}" text-anchor="end">${int(t)}</text>`; });
    const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor((w - L - R) / 62))));
    const shown = [];
    for (let i = 0; i < n; i += every) shown.push(i);
    if (shown[shown.length - 1] !== n - 1) { if (n - 1 - shown[shown.length - 1] >= every * 0.7) shown.push(n - 1); else shown[shown.length - 1] = n - 1; }
    shown.forEach((i) => { s += `<text x="${px(X(i))}" y="${height - 8}" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}">${esc(labels[i])}</text>`; });
    refs.forEach((r) => { s += `<line class="refline c-${r.cls}" x1="${L}" x2="${w - R}" y1="${px(Y(r.value))}" y2="${px(Y(r.value))}"/><text class="ink lbl-pin" x="${w - R}" y="${px(Y(r.value)) - 6}" text-anchor="end">${esc(r.label)}</text>`; });
    series.forEach((se) => {
      let d = "", pen = false;
      se.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${px(X(i))},${px(Y(v))}`; pen = true; });
      s += `<path class="line c-${se.cls}" d="${d}"/>`;
      se.values.forEach((v, i) => { if (v != null && (n <= 14 || i === n - 1)) s += `<circle class="c-${se.cls} ring" r="3.5" cx="${px(X(i))}" cy="${px(Y(v))}"/>`; });
    });
    s += `<line class="axis" x1="${L}" x2="${w - R}" y1="${height - B}" y2="${height - B}"/><line class="cross" id="xh" y1="${T - 6}" y2="${height - B}" style="display:none"/><rect class="hit" x="${L}" y="0" width="${w - L - R}" height="${height - B}"/></svg>`;
    el.innerHTML = s;
    const svg = el.querySelector("svg"), xh = svg.querySelector("#xh"), hit = svg.querySelector(".hit");
    const move = (e) => {
      const r = svg.getBoundingClientRect();
      const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - L) / (w - L - R)) * (n - 1))));
      xh.setAttribute("x1", px(X(i))); xh.setAttribute("x2", px(X(i))); xh.style.display = "";
      const rows = series.map((se) => `${esc(se.name)} : <b style="display:inline">${se.values[i] == null ? "peu de ventes" : (fmtTip || fmt)(se.values[i], se, i)}</b>`).join("<br>");
      showTip(`<b>${esc(labels[i])}</b>${rows}`, e.clientX, e.clientY);
    };
    hit.addEventListener("pointermove", move); hit.addEventListener("pointerdown", move);
    hit.addEventListener("pointerleave", () => { xh.style.display = "none"; hideTip(); });
  });
}

/* ---------------------------------------------------------------
   Colonnes (1 ou 2 séries groupées)
   --------------------------------------------------------------- */
export function barChart(el, { labels, series, fmt, tips, height = 200, dim = [], showValues = true, diverging = false }) {
  autosize(el, (w) => {
    const L = 46, R = 8, T = 18, B = 40;
    const all = series.flatMap((s) => s.values.filter((v) => v != null));
    if (!all.length) { el.innerHTML = '<p class="muted">Pas assez de ventes pour tracer ce graphique.</p>'; return; }
    const sc = niceScale(diverging ? Math.min(0, ...all) : 0, Math.max(0, ...all), 4);
    const n = labels.length, slot = (w - L - R) / n, gap = 2;
    const bw = Math.min(24, (slot - 10) / series.length - gap);
    const Y = (v) => T + (1 - (v - sc.lo) / (sc.hi - sc.lo)) * (height - T - B);
    const zero = Y(0);
    let s = `<svg viewBox="0 0 ${w} ${height}" role="img" aria-label="Graphique en colonnes">`;
    sc.ticks.forEach((t) => { s += `<line class="grid" x1="${L}" x2="${w - R}" y1="${px(Y(t))}" y2="${px(Y(t))}"/><text x="${L - 6}" y="${px(Y(t)) + 4}" text-anchor="end">${fmt ? fmt(t, true) : int(t)}</text>`; });
    labels.forEach((lb, i) => {
      const cx = L + slot * i + slot / 2, total = series.length * bw + (series.length - 1) * gap;
      if (slot < 30) lb = String(lb).charAt(0).toUpperCase();
      const words = String(lb).split(" ");
      const lines = words.length > 2 && slot < 70 ? [words.slice(0, Math.ceil(words.length / 2)).join(" "), words.slice(Math.ceil(words.length / 2)).join(" ")] : [lb];
      lines.slice(0, 2).forEach((ln, k) => { s += `<text x="${px(cx)}" y="${height - B + 15 + k * 13}" text-anchor="middle">${esc(ln)}</text>`; });
      series.forEach((se, k) => {
        const v = se.values[i];
        if (v == null) return;
        const x = cx - total / 2 + k * (bw + gap), y = Y(v), top = Math.min(y, zero), h = Math.max(1, Math.abs(y - zero));
        const cls = diverging ? (v >= 0 ? "pos" : "neg") : se.cls;
        const path = v >= 0 ? topRounded(x, top, bw, h, 4) : `M${px(x)},${px(top)}H${px(x + bw)}V${px(top + h - 4)}Q${px(x + bw)},${px(top + h)} ${px(x + bw - 4)},${px(top + h)}H${px(x + 4)}Q${px(x)},${px(top + h)} ${px(x)},${px(top + h - 4)}Z`;
        s += `<g class="b" data-i="${i}" data-k="${k}"><rect class="hit" x="${px(cx - slot / 2)}" y="${T}" width="${px(slot)}" height="${height - T - B}"/><path class="bar c-${cls}${dim.includes(i) ? " dim" : ""}" d="${path}"/></g>`;
        if (showValues && n * series.length <= 8) s += `<text class="ink" x="${px(x + bw / 2)}" y="${v >= 0 ? px(y) - 5 : px(y) + 13}" text-anchor="middle">${fmt ? fmt(v, true) : int(v)}</text>`;
      });
    });
    s += `<line class="axis" x1="${L}" x2="${w - R}" y1="${px(zero)}" y2="${px(zero)}"/></svg>`;
    el.innerHTML = s;
    el.querySelectorAll("g.b").forEach((g) => {
      const i = +g.dataset.i, k = +g.dataset.k, se = series[k];
      const txt = tips ? tips(i, k) : `<b>${esc(labels[i])}</b>${esc(se.name || "")} ${fmt ? fmt(se.values[i]) : int(se.values[i])}`;
      const show = (e) => showTip(txt, e.clientX, e.clientY);
      g.addEventListener("pointermove", show); g.addEventListener("pointerdown", show); g.addEventListener("pointerleave", hideTip);
    });
  });
}

/* ---------------------------------------------------------------
   Barres horizontales (classements courts) avec repère vertical
   --------------------------------------------------------------- */
export function hbarChart(el, { rows, fmt, ref, tips }) {
  autosize(el, (w) => {
    const rowH = 30, T = ref ? 26 : 6, nameW = Math.min(150, Math.max(96, w * 0.34)), valW = 74, L = nameW + 8, R = valW;
    const max = Math.max(...rows.map((r) => r.value), ref ? ref.value : 0) * 1.04;
    const X = (v) => L + (v / max) * (w - L - R);
    const H = T + rows.length * rowH + 4;
    let s = `<svg viewBox="0 0 ${w} ${H}" role="img" aria-label="Classement">`;
    rows.forEach((r, i) => {
      const y = T + i * rowH, bh = 16, bx = L, by = y + (rowH - bh) / 2;
      const name = r.label.length > Math.floor(nameW / 6.6) ? `${r.label.slice(0, Math.floor(nameW / 6.6) - 1)}…` : r.label;
      s += `<g class="b" data-i="${i}"><rect class="hit" x="0" y="${y}" width="${w}" height="${rowH}"/><text class="${r.highlight ? "ink lbl-pin" : ""}" x="0" y="${y + rowH / 2 + 4}">${esc(name)}</text>`;
      s += `<path class="bar c-${r.cls || "market"}${r.dim ? " dim" : ""}" d="${rightRounded(bx, by, Math.max(2, X(r.value) - bx), bh, 4)}"/>`;
      s += `<text class="ink" x="${w}" y="${y + rowH / 2 + 4}" text-anchor="end">${fmt(r.value)}</text></g>`;
    });
    if (ref) s += `<line class="refline c-${ref.cls}" x1="${px(X(ref.value))}" x2="${px(X(ref.value))}" y1="${T - 6}" y2="${H - 2}"/><text class="ink lbl-pin" x="${px(Math.min(Math.max(X(ref.value), L + 40), w - R - 40))}" y="${T - 12}" text-anchor="middle">${esc(ref.label)}</text>`;
    s += `</svg>`;
    el.innerHTML = s;
    el.querySelectorAll("g.b").forEach((g) => {
      const i = +g.dataset.i;
      if (!tips) return;
      const show = (e) => showTip(tips(i), e.clientX, e.clientY);
      g.addEventListener("pointermove", show); g.addEventListener("pointerdown", show); g.addEventListener("pointerleave", hideTip);
    });
  });
}
