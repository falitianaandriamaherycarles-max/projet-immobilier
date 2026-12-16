// Page « Comparer » : mon prix face au marché du secteur.
import { $, esc, api, predict, eur, eurM2, int, pct, percentileOf, bucketIndex, debounce, store } from "../util.js";
import { rangeStrip, histogram, lineChart, hbarChart, legendHtml, tableView } from "../charts.js";

const PLURAL = { Appartement: "appartements", Maison: "maisons" };

export async function render(root, { query }) {
  const [meta, sectors, overview] = await Promise.all([api("/stats/meta"), api("/stats/sectors"), api("/stats/overview")]);
  const saved = store("comparer") || {};
  const get = (k, d) => query.get(k) ?? saved[k] ?? d;
  const state = { t: get("t", "Appartement"), cp: get("cp", ""), s: get("s", ""), n: get("n", ""), g: get("g", ""), p: get("p", ""), basis: get("b", "size") };

  const options = sectors
    .slice()
    .sort((a, b) => a.cp.localeCompare(b.cp))
    .map((s) => `<option value="${esc(s.cp)}">${esc(s.nom || "")}</option>`)
    .join("");

  root.innerHTML = `
    <div class="page-head">
      <h1>Votre prix face au marché</h1>
      <p>Indiquez le bien et son prix : on le place parmi les ventes réelles du même secteur et de la même taille.</p>
    </div>
    <div class="comparer-layout">
      <form class="card formcard" id="f" autocomplete="off" novalidate>
        <div class="field"><span class="lbl" id="lt">Type de bien</span>
          <div class="seg" role="group" aria-labelledby="lt">
            <button type="button" data-t="Appartement" aria-pressed="false">Appartement</button>
            <button type="button" data-t="Maison" aria-pressed="false">Maison</button>
          </div></div>
        <div class="field"><label for="cp">Code postal</label>
          <input id="cp" type="text" inputmode="numeric" maxlength="5" list="cps" placeholder="ex. 75015" aria-describedby="cph">
          <datalist id="cps">${options}</datalist>
          <span class="hint" id="cph">${int(meta.sectors)} secteurs couverts (départements ${esc(meta.departements.join(", "))}).</span></div>
        <div class="row2">
          <div class="field"><label for="s">Surface</label><div class="unit"><input id="s" type="number" inputmode="decimal" min="9" max="500" step="1" placeholder="65"><span>m²</span></div></div>
          <div class="field"><label for="n">Pièces</label><input id="n" type="number" inputmode="numeric" min="1" max="12" step="1" placeholder="3"></div>
        </div>
        <div class="field" id="gw" hidden><label for="g">Terrain</label><div class="unit"><input id="g" type="number" inputmode="decimal" min="0" step="10" placeholder="300"><span>m²</span></div></div>
        <div class="field"><label for="p">Votre prix</label><div class="unit"><input id="p" type="number" inputmode="numeric" min="10000" step="1000" placeholder="450000"><span>€</span></div>
          <span class="hint">Prix de vente, hors frais de notaire : c'est ce que mesurent les ventes publiques.</span></div>
        <button type="button" class="example" id="ex">Essayer avec un exemple</button>
      </form>
      <div class="stack" id="res" aria-live="polite"></div>
    </div>`;

  const f = $("#f", root), res = $("#res", root);
  const els = { cp: $("#cp", root), s: $("#s", root), n: $("#n", root), g: $("#g", root), p: $("#p", root) };
  for (const k of Object.keys(els)) els[k].value = state[k];

  const syncType = () => {
    root.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === state.t)));
    $("#gw", root).hidden = state.t !== "Maison";
  };
  syncType();

  let run = 0;
  const update = debounce(async () => {
    const id = ++run;
    const cp = state.cp.trim(), surface = +state.s, prix = +state.p;
    store("comparer", state);
    const qs = new URLSearchParams({ t: state.t, cp, s: state.s, p: state.p, n: state.n, g: state.g, b: state.basis });
    history.replaceState(null, "", `#/comparer?${qs}`);
    if (!/^\d{5}$/.test(cp) || !(surface >= 9) || !(prix >= 10000)) {
      res.innerHTML = `<div class="card empty"><b>Renseignez le code postal, la surface et le prix</b>Le résultat s'affiche ici dès que ces trois champs sont remplis.</div>`;
      return;
    }
    try {
      const out = await analyse({ meta, sectors, overview, state, cp, surface, prix });
      if (id === run) { res.innerHTML = out.html; out.mount(res); }
    } catch (e) {
      if (id === run) res.innerHTML = `<div class="card empty"><b>Calcul impossible</b>${esc(e.message)}</div>`;
    }
  }, 220);

  f.addEventListener("input", (e) => { if (e.target.id in els) { state[e.target.id] = e.target.value; update(); } });
  f.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-t]");
    if (b) { state.t = b.dataset.t; syncType(); update(); }
  });
  $("#ex", root).addEventListener("click", () => {
    const best = sectors.filter((s) => s.types.Appartement).sort((a, b) => b.n - a.n)[0];
    state.t = "Appartement"; state.cp = best.cp; state.s = "55"; state.n = "3"; state.g = "";
    state.p = String(Math.round((best.types.Appartement.m2 * 55 * 1.12) / 1000) * 1000);
    for (const k of Object.keys(els)) els[k].value = state[k];
    syncType(); update();
  });
  update();
}

async function analyse({ meta, sectors, overview, state, cp, surface, prix }) {
  const type = state.t, plural = PLURAL[type], ppm = prix / surface;
  let sec = null;
  if (sectors.some((x) => x.cp === cp)) sec = await api(`/stats/sector/${cp}`);
  const dept = (meta.departements.find((d) => cp.startsWith(d)) || cp.slice(0, 2));
  const deptRow = overview.departements.find((d) => d.code === dept);
  const tb = sec?.types?.[type];

  let q, n, what, where, kind;
  if (tb) {
    const bi = bucketIndex(surface, meta.surface_edges), b = tb.buckets?.[bi];
    if (state.basis !== "all" && b) { q = b.q; n = b.n; kind = "size"; what = `${plural} de ${meta.surface_buckets[bi]}`; where = `${sec.nom || cp} (${cp})`; }
    else { q = tb.q; n = tb.n; kind = "sector"; what = `tous les ${plural}`; where = `${sec.nom || cp} (${cp})`; }
  } else if (deptRow?.[type]) {
    q = deptRow[type].q; n = deptRow[type].n; kind = "dept"; what = `tous les ${plural}`; where = `département ${dept}`;
  } else {
    return { html: `<div class="card empty"><b>Pas assez de ventes pour ce secteur</b>Aucune statistique fiable pour des ${plural} au ${esc(cp)}. Départements couverts : ${esc(meta.departements.join(", "))}.</div>`, mount() {} };
  }

  const median = q[4], gap = ppm / median - 1, position = percentileOf(q, ppm);
  const band = position < 5 ? "Très bas dans le marché" : position < 25 ? "Bas de fourchette" : position <= 75 ? "Dans la fourchette courante" : position <= 95 ? "Haut de fourchette" : "Très haut dans le marché";
  const headline = Math.abs(gap) < 0.02 ? "Votre prix est au niveau de la médiane du marché" : `Votre prix est ${Math.abs(gap * 100).toFixed(0)} % ${gap > 0 ? "au-dessus" : "en dessous"} de la médiane du marché`;

  let ai = null, aiNote = "";
  try {
    const pieces = +state.n || Math.max(1, Math.round(surface / (type === "Maison" ? 25 : 22)));
    ai = (await predict({ surface_reelle_bati: surface, type_local: type, code_postal: cp, nombre_pieces_principales: pieces, surface_terrain: type === "Maison" ? +state.g || 0 : 0 })).prix_estime;
  } catch (e) { aiNote = e.status === 503 ? "Le modèle d'estimation n'est pas disponible pour le moment." : ""; }

  const markers = [
    { name: "Médiane", value: q[4], side: "below", kind: "median", cls: "market" },
    { name: "Mon bien", value: ppm, side: "above", cls: "mine" },
  ];
  if (ai) markers.push({ name: "Estimation IA", value: ai / surface, side: "below", cls: "ai" });
  const fmt = (v) => int(v);

  // Secteurs voisins à ce prix
  const same = sectors.filter((s) => s.dept === (sec?.dept || dept) && s.types[type]);
  let neighbours = same.slice().sort((a, b) => Math.abs(a.types[type].m2 - ppm) - Math.abs(b.types[type].m2 - ppm)).slice(0, 8);
  if (sec && !neighbours.some((s) => s.cp === sec.cp) && tb) neighbours.push(same.find((s) => s.cp === sec.cp) || { cp: sec.cp, nom: sec.nom, types: { [type]: tb } });
  neighbours = neighbours.sort((a, b) => b.types[type].m2 - a.types[type].m2);

  const series = tb?.series?.length >= 2 ? tb.series : null;
  const basisSwitch = kind !== "dept" && tb?.buckets
    ? `<button type="button" class="example" id="basis">${state.basis === "all" ? "Comparer aux biens de taille comparable" : `Comparer à tous les ${plural} du secteur`}</button>` : "";

  const html = `
    <section class="card verdict" aria-labelledby="vt">
      <div class="kicker"><span class="chip"><span class="dot" style="background:var(--mine)"></span>${esc(band)}</span><span class="muted small">${int(n)} ventes comparées</span></div>
      <h2 id="vt">${esc(headline)}</h2>
      <p class="lead">Il revient plus cher que ${Math.round(position)} % des ${esc(what.replace("tous les ", ""))} vendus ${kind === "dept" ? `dans le département ${esc(dept)}` : "dans le secteur"}.</p>
      ${kind === "dept" ? `<div class="note warn">Pas assez de ventes dans le code postal ${esc(cp)} : la comparaison porte sur tout le département ${esc(dept)}.</div>` : ""}
      <div class="chart" id="strip" style="margin-top:8px"></div>
      ${legendHtml([{ cls: "market", label: "Fourchette du marché (9 ventes sur 10)" }, { cls: "mine", label: "Mon bien", dot: true }, ...(ai ? [{ cls: "ai", label: "Estimation du modèle", dot: true }] : [])])}
      <div class="facts">
        <div class="fact"><b>${eurM2(ppm)}</b><span>votre prix au m²</span></div>
        <div class="fact"><b>${eurM2(median)}</b><span>médiane du marché</span></div>
        <div class="fact"><b>${pct(gap * 100, 0)}</b><span>${gap >= 0 ? "+" : "−"}${eur(Math.abs(prix - median * surface))} pour ${int(surface)} m²</span></div>
        <div class="fact"><b>${eur(median * surface)}</b><span>prix médian pour cette surface</span></div>
      </div>
      <p class="small muted" style="margin-top:10px">Basé sur : ${esc(what)} · ${esc(where)}. ${basisSwitch}</p>
      ${tableView(["Niveau", "Prix au m²"], [["5 % des ventes sous", eurM2(q[1])], ["25 % sous", eurM2(q[3])], ["Médiane", eurM2(q[4])], ["75 % sous", eurM2(q[5])], ["95 % sous", eurM2(q[7])], ["Votre bien", eurM2(ppm)]])}
    </section>
    ${ai ? `<section class="card"><header><h3>Ce qu'estime le modèle</h3></header>
      <p><b>${eur(ai)}</b> <span class="muted">(${eurM2(ai / surface)})</span> — votre prix est <b>${pct((prix / ai - 1) * 100, 0)}</b> par rapport à cette estimation.</p>
      <div class="note">Le modèle ne connaît que le type de bien, la surface, les pièces, le terrain et le <b>département</b>. Il ne voit ni l'étage, ni l'état, ni la rue : servez-vous-en comme d'un second repère, pas comme d'une expertise.</div></section>` : aiNote ? `<div class="note">${esc(aiNote)}</div>` : ""}
    ${tb?.hist ? `<section class="card"><header><h3>Où se situent les ventes</h3><p>Nombre de ventes de ${esc(plural)} par prix au m² · ${esc(sec.nom || cp)}</p></header><div class="chart" id="hist"></div></section>` : ""}
    ${neighbours.length > 1 ? `<section class="card"><header><h3>Secteurs voisins à votre prix au m²</h3><p>Prix médian au m² des ${esc(plural)}, département ${esc(sec?.dept || dept)}</p></header><div class="chart" id="nb"></div>
      ${tableView(["Secteur", "Médiane €/m²", "Ventes"], neighbours.map((s) => [`${s.nom || ""} ${s.cp}`, int(s.types[type].m2), int(s.types[type].n)]))}</section>` : ""}
    ${series ? `<section class="card"><header><h3>Évolution dans le secteur</h3><p>Prix médian au m² par trimestre</p></header><div class="chart" id="tr"></div>
      ${legendHtml([{ cls: type === "Maison" ? "house" : "market", label: `${type}s · médiane` }, { cls: "mine", label: "Mon bien" }])}
      ${tableView(["Trimestre", "Médiane €/m²", "Ventes"], series.map((r) => [r[0], int(r[2]), int(r[1])]))}</section>` : ""}`;

  return {
    html,
    mount(r) {
      rangeStrip($("#strip", r), { q, markers, fmt });
      if (tb?.hist) histogram($("#hist", r), { counts: tb.hist, start: meta.hist.start, step: meta.hist.step, fmt, markers: markers.filter((m) => m.kind !== "median") });
      if (neighbours.length > 1) {
        hbarChart($("#nb", r), {
          rows: neighbours.map((s) => ({ label: `${s.nom || ""} ${s.cp}`.trim(), value: s.types[type].m2, cls: type === "Maison" ? "house" : "market", highlight: s.cp === sec?.cp, dim: s.cp !== sec?.cp })),
          fmt: (v) => int(v), ref: { value: ppm, label: `Mon bien ${int(ppm)}`, cls: "mine" },
          tips: (i) => `<b>${esc(neighbours[i].nom || "")} ${esc(neighbours[i].cp)}</b>${int(neighbours[i].types[type].m2)} €/m² · ${int(neighbours[i].types[type].n)} ventes`,
        });
      }
      if (series) lineChart($("#tr", r), { labels: series.map((x) => x[0]), series: [{ name: type, cls: type === "Maison" ? "house" : "market", values: series.map((x) => x[2]) }], refs: [{ value: ppm, label: `Mon bien ${int(ppm)}`, cls: "mine" }], fmt: (v) => `${int(v)} €/m²` });
      const sw = $("#basis", r);
      if (sw) sw.addEventListener("click", () => { state.basis = state.basis === "all" ? "size" : "all"; $("#p").dispatchEvent(new Event("input", { bubbles: true })); });
    },
  };
}
