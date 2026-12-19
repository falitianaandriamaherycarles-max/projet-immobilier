// Routeur minimal par hash : #/comparer, #/secteurs[/code_postal], #/carte[/departement], #/marche, #/comprendre
import { $, $$, api, dateFr, int, esc } from "./util.js";
import { hideTip } from "./charts.js";
import "./chat.js";

const routes = {
  comparer: () => import("./views/comparer.js"),
  secteurs: () => import("./views/secteurs.js"),
  carte: () => import("./views/carte.js"),
  marche: () => import("./views/marche.js"),
  comprendre: () => import("./views/comprendre.js"),
};
const titles = { comparer: "Comparer un prix", secteurs: "Secteurs", carte: "Carte des ventes", marche: "Le marché", comprendre: "Comprendre les données" };

let current = null;
async function go() {
  hideTip();
  const [path, qs = ""] = location.hash.replace(/^#/, "").split("?");
  const [, rawName = "comparer", arg = ""] = path.split("/");
  const name = routes[rawName] ? rawName : "comparer";
  $$(".nav a").forEach((a) => (a.dataset.route === name ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.title = `${titles[name]} · Repères immobilier`;
  const view = $("#view");
  if (!(name === current && (name === "secteurs" || name === "carte"))) view.innerHTML = '<p class="loading">Chargement…</p>';
  try {
    const mod = await routes[name]();
    if (location.hash.replace(/^#/, "").split("?")[0] !== path) return; // navigation plus récente
    if (name === current && mod.update) { mod.update({ arg, query: new URLSearchParams(qs) }); return; }
    current = name;
    await mod.render(view, { arg, query: new URLSearchParams(qs) });
    if (!arg) scrollTo({ top: 0 });
  } catch (e) {
    current = null;
    view.innerHTML = e.status === 503
      ? `<div class="card empty"><b>Les statistiques ne sont pas encore prêtes</b>${esc(e.message)}</div>`
      : `<div class="card empty"><b>Impossible de charger cette page</b>${esc(e.message || "Vérifiez votre connexion puis rechargez.")}</div>`;
  }
}

addEventListener("hashchange", go);
if (!location.hash) history.replaceState(null, "", "#/comparer");
go();

api("/stats/meta")
  .then((m) => {
    $("#foot-meta").textContent = `Données : ventes DVF du ${dateFr(m.date_min)} au ${dateFr(m.date_max)} · ${int(m.transactions)} ventes analysées · ${int(m.sectors)} secteurs.`;
  })
  .catch(() => {});
