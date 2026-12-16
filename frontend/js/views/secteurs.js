// Page « Secteurs » : les plus vendus, les moins chers, ceux qui montent, les plus rentables.
import { $, $$, esc, api, int, eur, eurM2, eurK, pct, store } from "../util.js";
import { lineChart, barChart, legendHtml, tableView } from "../charts.js";

const TABS = [
  { id: "ventes", label: "Les plus vendus" },
  { id: "prix", label: "Prix au m²" },
  { id: "evo", label: "Évolution" },
  { id: "rend", label: "Rendement" },
];
const TYPE_LABEL = { all: "Tous biens", Appartement: "Appartements", Maison: "Maisons" };
const TYPE_CLS = { all: "market", Appartement: "market", Maison: "house" };

export async function render(root, { arg }) {
  const [meta, sectors] = await Promise.all([api("/stats/meta"), api("/stats/sectors")]);
  const saved = store("secteurs") || {};
  const st = { type: "all", dept: "", budget: "", surface: "50", loyer: "20", tab: "ventes", asc: true, shown: 15, ...saved, shown: 15 };
  const rents = store("rents") || {};

  root.innerHTML = `
    <div class="page-head">
      <h1>Les secteurs qui comptent</h1>
      <p>Classez les codes postaux par nombre de ventes, par prix, par évolution ou par rendement estimé. Touchez un secteur pour voir le détail.</p>
    </div>
    <div class="stack">
      <section class="card filters" aria-label="Filtres">
        <div class="field"><span class="lbl" id="lt">Type de bien</span>
          <div class="seg" role="group" aria-labelledby="lt">${["all", "Appartement", "Maison"].map((t) => `<button type="button" data-type="${t}" aria-pressed="false">${TYPE_LABEL[t]}</button>`).join("")}</div></div>
        <div class="field"><label for="dept">Département</label>
          <select id="dept"><option value="">Tous</option>${meta.departements.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("")}</select></div>
        <div class="field"><label for="budget">Mon budget maximum</label><div class="unit"><input id="budget" type="number" inputmode="numeric" min="0" step="10000" placeholder="facultatif"><span>€</span></div></div>
        <div class="field"><label for="surface">Surface visée</label><div class="unit"><input id="surface" type="number" inputmode="numeric" min="9" max="500" step="5"><span>m²</span></div></div>
      </section>
      <section class="card">
        <div class="tabs" role="tablist" aria-label="Classement">${TABS.map((t) => `<button role="tab" data-tab="${t.id}" aria-selected="false">${t.label}</button>`).join("")}</div>
        <div id="ctl"></div>
        <div id="list"></div>
      </section>
    </div>
    <dialog id="sheet" aria-label="Détail du secteur"></dialog>`;

  const dlg = $("#sheet", root);
  const set = (k, v) => { st[k] = v; st.shown = 15; store("secteurs", st); draw(); };
  const sync = () => {
    $$(".seg button", root).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.type === st.type)));
    $$(".tabs button", root).forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === st.tab)));
    $("#dept", root).value = st.dept; $("#budget", root).value = st.budget; $("#surface", root).value = st.surface;
  };

  const yieldOf = (s, blk) => ((rents[s.cp] ?? +st.loyer) * 12) / blk.m2 * 100;

  function rows() {
    const surface = +st.surface || 50, budget = +st.budget || 0;
    let list = sectors.filter((s) => s.types[st.type] && (!st.dept || s.dept === st.dept));
    if (budget) list = list.filter((s) => s.types[st.type].m2 * surface <= budget);
    list = list.map((s) => ({ s, b: s.types[st.type], evo: s.evo[st.type] }));
    if (st.tab === "ventes") list.sort((a, b) => b.b.n - a.b.n);
    if (st.tab === "prix") list.sort((a, b) => (st.asc ? a.b.m2 - b.b.m2 : b.b.m2 - a.b.m2));
    if (st.tab === "evo") { list = list.filter((r) => r.evo != null); list.sort((a, b) => (st.asc ? b.evo - a.evo : a.evo - b.evo)); }
    if (st.tab === "rend") list.sort((a, b) => yieldOf(b.s, b.b) - yieldOf(a.s, a.b));
    return list;
  }

  function draw(onlyList = false) {
    sync();
    const list = rows(), surface = +st.surface || 50, budget = +st.budget || 0;
    const ctl = $("#ctl", root);
    if (!onlyList) ctl.innerHTML = {
      ventes: `<p class="small muted">Nombre de ventes sur la période : là où le marché est le plus actif et le plus facile à comparer.</p>`,
      prix: `<div class="seg" style="max-width:340px;margin:8px 0" role="group" aria-label="Ordre"><button type="button" data-asc="1" aria-pressed="${st.asc}">Les moins chers</button><button type="button" data-asc="0" aria-pressed="${!st.asc}">Les plus chers</button></div>`,
      evo: `<div class="seg" style="max-width:340px;margin:8px 0" role="group" aria-label="Sens"><button type="button" data-asc="1" aria-pressed="${st.asc}">Plus fortes hausses</button><button type="button" data-asc="0" aria-pressed="${!st.asc}">Plus fortes baisses</button></div><p class="small muted">Prix médian au m² des 12 derniers mois comparé aux 12 mois d'avant. Affiché seulement si les deux périodes comptent assez de ventes.</p>`,
      rend: `<div class="field" style="margin:8px 0 4px"><label for="loyer">Loyer supposé : <b>${esc(st.loyer)} €/m²/mois</b></label><input id="loyer" type="range" min="8" max="45" step="1" value="${esc(st.loyer)}"></div>
        <div class="note warn inline-note">Les données publiques contiennent des prix de vente, <b>pas de loyers</b>. Ce rendement brut = loyer × 12 ÷ prix d'achat, avec le loyer ci-dessus pour tous les secteurs : il met donc en tête les secteurs les moins chers. Ouvrez un secteur pour y saisir son loyer réel (annonces locales) et affiner le classement.</div>`,
    }[st.tab];

    const max = Math.max(1, ...list.slice(0, st.shown).map((r) => (st.tab === "ventes" ? r.b.n : st.tab === "prix" ? r.b.m2 : st.tab === "evo" ? Math.abs(r.evo) : yieldOf(r.s, r.b))));
    const cls = TYPE_CLS[st.type];
    const li = list.slice(0, st.shown).map((r, i) => {
      const { s, b } = r;
      let val, bar, sub, divClass = "";
      if (st.tab === "ventes") { val = `${int(b.n)} ventes`; bar = `<i class="c-${cls}" style="width:${(b.n / max) * 100}%;background:var(--${cls})"></i>`; sub = `${eurM2(b.m2)} · bien médian ${eurK(b.price)}`; }
      if (st.tab === "prix") { val = eurM2(b.m2); bar = `<i style="width:${(b.m2 / max) * 100}%;background:var(--${cls})"></i>`; sub = `${int(b.n)} ventes · bien médian ${eurK(b.price)}`; }
      if (st.tab === "evo") {
        val = pct(r.evo); const w = (Math.abs(r.evo) / max) * 50;
        bar = `<i style="width:${w}%;margin-left:${r.evo >= 0 ? 50 : 50 - w}%;background:var(--${r.evo >= 0 ? "pos" : "neg"})"></i>`; sub = `${r.evo >= 0 ? "▲ hausse" : "▼ baisse"} · ${eurM2(b.m2)} · ${int(b.n)} ventes`; divClass = "diverge";
      }
      if (st.tab === "rend") { const y = yieldOf(s, b); val = `${y.toFixed(1).replace(".", ",")} %`; bar = `<i style="width:${(y / max) * 100}%;background:var(--${cls})"></i>`; sub = `achat ${eurM2(b.m2)} · loyer ${rents[s.cp] ?? st.loyer} €/m²/mois${rents[s.cp] != null ? " (saisi)" : " (supposé)"}`; }
      if (budget) sub += ` · ≈ ${int(budget / b.m2)} m² pour ${eurK(budget)}`;
      return `<li class="${divClass}"><button type="button" data-cp="${esc(s.cp)}" aria-label="${esc(`${s.nom || ""} ${s.cp} : ${val}`)}"><span class="pos">${i + 1}</span><span class="nm">${esc(s.nom || s.cp)}<small>${esc(s.cp)}</small></span><span class="val">${esc(val)}</span><span class="barrow">${bar}</span><span class="sub">${esc(sub)}</span></button></li>`;
    }).join("");

    const empty = `<div class="empty"><b>Aucun secteur ne correspond</b>${budget ? "Augmentez le budget ou réduisez la surface visée." : "Changez de filtre."}</div>`;
    const tbl = tableView(["Secteur", "Ventes", "€/m²", "Bien médian", "Évolution 12 mois"], list.slice(0, 200).map((r) => [`${r.s.nom || ""} ${r.s.cp}`, int(r.b.n), int(r.b.m2), eur(r.b.price), r.evo == null ? "n.d." : pct(r.evo)]), "Voir le tableau complet");
    $("#list", root).innerHTML = list.length
      ? `<p class="small muted" style="margin-top:8px">${int(list.length)} secteurs · ${esc(TYPE_LABEL[st.type].toLowerCase())}${st.dept ? ` · département ${esc(st.dept)}` : ""}${budget ? ` · budget ${eurK(budget)} pour ${int(surface)} m²` : ""}</p><ol class="rank">${li}</ol>${list.length > st.shown ? '<button type="button" class="btn more" id="more">Afficher plus</button>' : ""}${tbl}`
      : empty;
  }

  root.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.type) set("type", t.dataset.type);
    else if (t.dataset.tab) { st.asc = true; set("tab", t.dataset.tab); }
    else if (t.dataset.asc != null) set("asc", t.dataset.asc === "1");
    else if (t.id === "more") { st.shown += 15; draw(); }
    else if (t.dataset.cp) location.hash = `#/secteurs/${t.dataset.cp}`;
  });
  root.addEventListener("input", (e) => {
    if (e.target.id === "dept") set("dept", e.target.value);
    if (e.target.id === "budget") set("budget", e.target.value);
    if (e.target.id === "surface") set("surface", e.target.value);
    if (e.target.id === "loyer") { st.loyer = e.target.value; store("secteurs", st); const lab = $('label[for="loyer"] b', root); if (lab) lab.textContent = `${st.loyer} €/m²/mois`; draw(true); }
  });

  async function openSheet(cp) {
    let sec;
    try { sec = await api(`/stats/sector/${cp}`); } catch { dlg.innerHTML = `<div class="sheet"><button class="btn close" type="button" data-close>Fermer</button><div class="empty"><b>Secteur introuvable</b>Pas assez de ventes pour ${esc(cp)}.</div></div>`; if (!dlg.open) dlg.showModal(); return; }
    const types = ["Appartement", "Maison"].filter((t) => sec.types[t]);
    const series = types.map((t) => ({ t, rows: sec.types[t].series })).filter((x) => x.rows.length >= 2);
    const labels = [...new Set(series.flatMap((x) => x.rows.map((r) => r[0])))].sort();
    const mk = (t) => ({ name: t, cls: TYPE_CLS[t], values: labels.map((l) => series.find((x) => x.t === t)?.rows.find((r) => r[0] === l)?.[2] ?? null) });
    const bucketTypes = types.filter((t) => sec.types[t].buckets?.some(Boolean));
    dlg.innerHTML = `<div class="sheet"><button class="btn close" type="button" data-close>Fermer</button>
      <h2>${esc(sec.nom || sec.cp)} <span class="muted">${esc(sec.cp)}</span></h2>
      <p class="muted small">${int(sec.n)} ventes · département ${esc(sec.dept)}</p>
      <div class="facts" style="grid-template-columns:repeat(${Math.min(2, types.length)},1fr)">${types.map((t) => {
        const b = sec.types[t];
        return `<div class="fact"><span><span class="dot" style="background:var(--${TYPE_CLS[t]})"></span> ${t === "Maison" ? "Maisons" : "Appartements"}</span><b>${eurM2(b.m2)}</b><span>${int(b.n)} ventes · 50 % entre ${int(b.q[3])} et ${int(b.q[5])} · évolution ${sec.evo[t] == null ? "n.d." : pct(sec.evo[t])}</span></div>`;
      }).join("")}</div>
      ${labels.length >= 2 ? `<h3 style="margin:16px 0 6px">Prix au m² par trimestre</h3>${legendHtml(types.map((t) => ({ cls: TYPE_CLS[t], label: t === "Maison" ? "Maisons" : "Appartements" })))}<div class="chart" id="s-tr"></div>${tableView(["Trimestre", ...types.map((t) => `${t} €/m²`)], labels.map((l) => [l, ...types.map((t) => { const v = mk(t).values[labels.indexOf(l)]; return v == null ? "—" : int(v); })]))}` : ""}
      ${bucketTypes.length ? `<h3 style="margin:16px 0 6px">Prix selon la taille du bien</h3>${legendHtml(bucketTypes.map((t) => ({ cls: TYPE_CLS[t], label: t === "Maison" ? "Maisons" : "Appartements" })))}<div class="chart" id="s-bk"></div><p class="small muted">Les petites surfaces se vendent plus cher au m² : comparez toujours des biens de taille voisine.</p>` : ""}
      <h3 style="margin:16px 0 6px">Rendement brut estimé</h3>
      <div class="field"><label for="rent">Loyer réel du secteur (€/m²/mois)</label><input id="rent" type="number" inputmode="decimal" min="3" max="80" step="0.5" value="${rents[sec.cp] ?? ""}" placeholder="${esc(st.loyer)} (supposé)"><span class="hint">Cherchez le loyer moyen dans les annonces locales, puis saisissez-le : il sert à ce secteur dans le classement « Rendement ».</span></div>
      <p id="rend-out" class="small"></p>
      <p style="margin-top:12px"><a class="btn primary" style="text-decoration:none;display:inline-block" href="#/comparer?cp=${esc(sec.cp)}">Comparer mon bien dans ce secteur</a></p></div>`;
    const rent = () => rents[sec.cp] ?? +st.loyer;
    const out = () => { $("#rend-out", dlg).innerHTML = types.map((t) => `${t === "Maison" ? "Maisons" : "Appartements"} : <b>${(rent() * 12 / sec.types[t].m2 * 100).toFixed(1).replace(".", ",")} %</b> brut`).join(" · ") + ` <span class="muted">(loyer ${rent()} €/m²/mois${rents[sec.cp] != null ? ", saisi" : ", supposé"})</span>`; };
    out();
    $("#rent", dlg).addEventListener("input", (e) => {
      const v = parseFloat(e.target.value.replace(",", "."));
      if (v > 0) rents[sec.cp] = v; else delete rents[sec.cp];
      store("rents", rents); out(); draw();
    });
    if (!dlg.open) dlg.showModal();
    if (labels.length >= 2) lineChart($("#s-tr", dlg), { labels, series: types.map(mk), fmt: (v) => `${int(v)} €/m²`, height: 190 });
    if (bucketTypes.length) barChart($("#s-bk", dlg), { labels: meta.surface_buckets.map((b) => b.replace(" m²", "")), series: bucketTypes.map((t) => ({ name: t, cls: TYPE_CLS[t], values: sec.types[t].buckets.map((b) => (b ? b.q[4] : null)) })), fmt: (v, axis) => (axis ? int(v) : `${int(v)} €/m²`), height: 190, showValues: false });
  }
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  dlg.addEventListener("close", () => { if (/^#\/secteurs\/\d/.test(location.hash)) history.replaceState(null, "", "#/secteurs"); });

  ctrl = { open: openSheet, close: () => dlg.open && dlg.close() };
  draw();
  if (arg) openSheet(arg);
}

let ctrl = null;
// Appelé par le routeur quand seul le code postal change : on garde la liste (et le défilement) en place.
export function update({ arg }) {
  if (!ctrl) return;
  if (arg) ctrl.open(arg); else ctrl.close();
}
