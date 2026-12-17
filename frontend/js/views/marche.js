// Page « Marché » : la vue d'ensemble, en chiffres clés et en graphiques.
import { $, esc, api, int, eur, eurM2, eurK, pct, monthLabel, MONTHS, store } from "../util.js";
import { lineChart, barChart, histogram, legendHtml, tableView } from "../charts.js";

const TYPES = ["Appartement", "Maison"];
const CLS = { Appartement: "market", Maison: "house", all: "market" };
const plural = { Appartement: "Appartements", Maison: "Maisons", all: "Tous biens" };

export async function render(root) {
  const [meta, ov] = await Promise.all([api("/stats/meta"), api("/stats/overview")]);
  let type = store("marche-type") || "all";
  const both = legendHtml(TYPES.map((t) => ({ cls: CLS[t], label: plural[t] })));

  const months = ov.monthly.map((r) => monthLabel(r.m));
  const allDepts = ov.departements.filter((d) => TYPES.some((t) => d[t]));
  const depts = allDepts.slice(0, 15); // le graphique montre les 15 départements les plus actifs ; le tableau les contient tous
  const sizeLabels = ov.surface_buckets.labels.map((l) => l.replace(" m²", ""));
  const sizeInsight = (() => {
    const a = ov.surface_buckets.Appartement, i0 = a.findIndex(Boolean), ref = a[3] || a[2];
    return i0 >= 0 && ref && i0 < 3 ? `Un appartement de ${ov.surface_buckets.labels[i0]} se vend en médiane ${pct((a[i0].m2 / ref.m2 - 1) * 100, 0)} au m² par rapport à un ${ov.surface_buckets.labels[a[3] ? 3 : 2]}.` : "";
  })();
  const seasonTop = (t) => ov.season[t].indexOf(Math.max(...ov.season[t]));
  const dp = allDepts.filter((d) => d.Appartement).sort((a, b) => b.Appartement.m2 - a.Appartement.m2);
  const deptInsight = dp.length > 1 ? `Pour les appartements, le département ${dp[0].code} est le plus cher (${eurM2(dp[0].Appartement.m2)}) et le ${dp.at(-1).code} le moins cher (${eurM2(dp.at(-1).Appartement.m2)}).` : "";

  root.innerHTML = `
    <div class="page-head"><h1>Le marché en un coup d'œil</h1>
      <p>Ventes réelles du ${esc(meta.date_min.slice(0, 4))} au ${esc(meta.date_max.slice(0, 4))}, regroupées pour répondre à des questions simples : combien ça coûte, où, et comment ça bouge.</p></div>
    <div class="stack">
      <section aria-label="Chiffres clés">
        <div class="seg" style="max-width:420px;margin-bottom:10px" role="group" aria-label="Type de bien">${["all", ...TYPES].map((t) => `<button type="button" data-t="${t}" aria-pressed="false">${plural[t]}</button>`).join("")}</div>
        <div class="kpis" id="kpis"></div>
      </section>
      <section class="card"><header><h2>Prix au m² mois par mois</h2><p>Médiane mensuelle ; un mois avec trop peu de ventes n'est pas tracé</p></header>${both}<div class="chart" id="c-m2"></div>
        ${tableView(["Mois", "Appartements €/m²", "Maisons €/m²"], ov.monthly.map((r, i) => [months[i], r.Appartement.m2 ?? "—", r.Maison.m2 ?? "—"]))}</section>
      <section class="card"><header><h2>Nombre de ventes par mois</h2><p>Le volume dit si le marché est actif, donc si les prix sont solides</p></header>${both}<div class="chart" id="c-n"></div></section>
      <div class="grid2">
        <section class="card"><header><h2>Par département</h2><p>Prix médian au m²${allDepts.length > depts.length ? ` · les ${depts.length} plus actifs` : ""}</p></header>${both}<div class="chart" id="c-d"></div><p class="small muted">${esc(deptInsight)}</p>
          ${tableView(["Département", "Appartements €/m²", "Maisons €/m²", "Ventes"], allDepts.map((d) => [d.code, d.Appartement ? int(d.Appartement.m2) : "—", d.Maison ? int(d.Maison.m2) : "—", int(d.n)]))}</section>
        <section class="card"><header><h2>Selon la taille du bien</h2><p>Prix médian au m² par tranche de surface</p></header>${both}<div class="chart" id="c-s"></div><p class="small muted">${esc(sizeInsight)}</p></section>
        <section class="card"><header><h2>Selon le nombre de pièces</h2><p>Prix médian du bien entier</p></header>${both}<div class="chart" id="c-r"></div></section>
        <section class="card"><header><h2>Quand vend-on ?</h2><p>Ventes par mois de l'année</p></header>${both}<div class="chart" id="c-se"></div><p class="small muted">Mois le plus actif : ${esc(MONTHS[seasonTop("Appartement")])} pour les appartements, ${esc(MONTHS[seasonTop("Maison")])} pour les maisons.</p></section>
      </div>
      <section class="card"><header><h2>Répartition des prix</h2><p id="dist-sub"></p></header><div class="chart" id="c-h"></div>
        <p class="small muted">Chaque barre compte les ventes dont le prix au m² tombe dans la classe. Plus la barre est haute, plus ce prix est courant.</p></section>
    </div>`;

  const kpis = () => {
    const k = ov.kpis[type], evo = ov.evo[type];
    $("#kpis", root).innerHTML = k ? [
      [eurM2(k.m2), "prix médian au m²", evo == null ? "" : `<span class="evo" style="color:var(--${evo >= 0 ? "pos" : "neg"})">${evo >= 0 ? "▲" : "▼"} ${pct(evo)} sur 12 mois</span>`],
      [eurK(k.price), "prix médian d'un bien", ""],
      [`${int(k.surface)} m²`, "surface médiane", ""],
      [int(k.n), "ventes analysées", `<span class="muted">${int(meta.multi_property_excluded)} ventes groupées écartées</span>`],
    ].map(([b, s, x]) => `<div class="kpi"><b>${b}</b><span>${s}</span> ${x}</div>`).join("") : '<div class="kpi"><span>Pas de données</span></div>';
    $("#dist-sub", root).textContent = `Ventes par prix au m² · ${plural[type].toLowerCase()}`;
  };
  const dist = () => {
    const c = type === "all" ? ov.distribution.Appartement.map((v, i) => v + ov.distribution.Maison[i]) : ov.distribution[type];
    histogram($("#c-h", root), { counts: c, start: meta.hist.start, step: meta.hist.step, fmt: (v) => int(v) });
  };
  const sync = () => root.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === type)));
  root.querySelector(".seg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-t]");
    if (b) { type = b.dataset.t; store("marche-type", type); sync(); kpis(); dist(); }
  });
  sync(); kpis(); dist();

  const ser = (key) => TYPES.map((t) => ({ name: plural[t], cls: CLS[t], values: ov.monthly.map((r) => r[t][key]) }));
  lineChart($("#c-m2", root), { labels: months, series: ser("m2"), fmt: (v) => `${int(v)} €/m²` });
  lineChart($("#c-n", root), { labels: months, series: ser("n"), fmt: (v) => `${int(v)} ventes`, minZero: true, height: 190 });
  barChart($("#c-d", root), { labels: depts.map((d) => d.code), series: TYPES.map((t) => ({ name: plural[t], cls: CLS[t], values: depts.map((d) => d[t]?.m2 ?? null) })), fmt: (v, ax) => (ax ? int(v) : `${int(v)} €/m²`), showValues: depts.length <= 4 });
  barChart($("#c-s", root), { labels: sizeLabels, series: TYPES.map((t) => ({ name: plural[t], cls: CLS[t], values: ov.surface_buckets[t].map((b) => b?.m2 ?? null) })), fmt: (v, ax) => (ax ? int(v) : `${int(v)} €/m²`), showValues: false });
  if (ov.rooms) barChart($("#c-r", root), { labels: ov.rooms.labels.map((l) => l.replace(" pièces", "").replace(" pièce", "").replace(" et +", "+")), series: TYPES.map((t) => ({ name: plural[t], cls: CLS[t], values: ov.rooms[t].map((b) => b?.price ?? null) })), fmt: (v, ax) => (ax ? eurK(v).replace(" ", "") : eur(v)), showValues: false });
  barChart($("#c-se", root), { labels: MONTHS.map((m) => m.replace(".", "")), series: TYPES.map((t) => ({ name: plural[t], cls: CLS[t], values: ov.season[t] })), fmt: (v) => int(v), showValues: false, height: 190 });
}
