// Assistant de conversation : bouton flottant + panneau, sur toutes les pages.
// Le serveur répond avec des secteurs réels (POST /chat) ; ce fichier ne fait que l'affichage.
import { $, esc, int, pct, store } from "./util.js";

const BASE = window.API_BASE || "";
const eurFmt = (n) => `${int(n)} €`;
const START = [
  "Où acheter avec 250 000 € ?",
  "Secteurs les plus vendus",
  "Où mon appartement de 60 m² est le plus avantageux ?",
  "Où les prix montent le plus ?",
];

const saved = store("chat") || {};
let history = saved.history || []; // [{role, content}] : renvoyé au serveur (6 derniers tours)
let slots = saved.slots || {};
let log = saved.log || []; // messages affichés
let busy = false;

const root = document.createElement("div");
root.innerHTML = `
  <button type="button" class="chat-fab" id="chat-open" aria-haspopup="dialog" aria-expanded="false">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/></svg><span>Assistant</span>
  </button>
  <section class="chat-panel" id="chat" role="dialog" aria-label="Assistant immobilier" hidden>
    <header>
      <div><b>Assistant</b><small id="chat-mode" class="muted"></small></div>
      <div class="chat-tools"><button type="button" class="btn" id="chat-reset" aria-label="Nouvelle conversation">Effacer</button><button type="button" class="btn" id="chat-close" aria-label="Fermer l'assistant">Fermer</button></div>
    </header>
    <div class="chat-log" id="chat-log" role="log" aria-live="polite"></div>
    <div class="chat-sugg" id="chat-sugg"></div>
    <form id="chat-form" autocomplete="off">
      <label class="sr" for="chat-input">Votre question</label>
      <input id="chat-input" type="text" maxlength="500" placeholder="Posez votre question…" enterkeyhint="send">
      <button type="submit" class="btn primary" id="chat-send">Envoyer</button>
    </form>
    <p class="chat-foot small muted">Réponses calculées sur les ventes réelles (DVF). Repère statistique, pas un conseil d'achat.</p>
  </section>`;
document.body.append(root);

const panel = $("#chat", root), logEl = $("#chat-log", root), input = $("#chat-input", root), fab = $("#chat-open", root);
const persist = () => store("chat", { history: history.slice(-6), slots, log: log.slice(-30) });

function itemRow(it) {
  const bits = [];
  if (it.n != null) bits.push(`${int(it.n)} ventes`);
  if (it.m2 != null) bits.push(`${int(it.m2)} €/m²`);
  if (it.price != null) bits.push(`≈ ${eurFmt(it.price)}`);
  if (it.gap != null) bits.push(`${pct(it.gap)} vs estimation${it.estimate ? ` (${eurFmt(it.estimate)})` : ""}`);
  else if (it.evo != null) bits.push(`${pct(it.evo)} sur 12 mois`);
  return `<li><a href="#/secteurs/${esc(it.cp)}"><span><b>${esc(it.nom)}</b> <span class="muted">${esc(it.cp)} · ${esc(it.dept_nom || it.dept)}</span></span><span class="sub">${esc(bits.join(" · "))}</span></a></li>`;
}

function mapLink(items, type) {
  const cps = [...new Set(items.map((i) => i.cp))];
  const depts = new Set(items.map((i) => i.dept));
  const path = depts.size === 1 ? `#/carte/${[...depts][0]}` : "#/carte";
  return `${path}?cps=${cps.join(",")}${type ? `&t=${type}` : ""}`;
}

function paint() {
  if (!log.length) {
    logEl.innerHTML = `<div class="msg bot"><p>Bonjour ! Je réponds à partir des ventes réelles : budget, secteurs les plus vendus, estimation du modèle. Par exemple :</p></div>`;
  } else {
    logEl.innerHTML = log.map((m) => {
      if (m.role === "user") return `<div class="msg me"><p>${esc(m.content)}</p></div>`;
      const items = m.items?.length ? `<ol class="chat-items">${m.items.map(itemRow).join("")}</ol><p class="small"><a href="${mapLink(m.items, m.type)}">Voir ces secteurs sur la carte</a></p>` : "";
      return `<div class="msg bot ${m.error ? "err" : ""}"><p>${esc(m.content)}</p>${items}</div>`;
    }).join("");
  }
  if (busy) logEl.innerHTML += `<div class="msg bot"><p class="muted">Je calcule…</p></div>`;
  // on montre le début de la dernière réponse (la phrase), pas la fin de la liste
  const last = logEl.querySelector(".msg:last-child");
  logEl.scrollTop = last && !busy ? Math.max(0, last.offsetTop - 8) : logEl.scrollHeight;
  $("#chat-sugg", root).innerHTML = (lastSuggestions || START).map((s) => `<button type="button" class="chip" data-q="${esc(s)}">${esc(s)}</button>`).join("");
  $("#chat-send", root).disabled = busy;
}
let lastSuggestions = null;

async function ask(text) {
  text = text.trim();
  if (!text || busy) return;
  log.push({ role: "user", content: text });
  busy = true;
  paint();
  try {
    const r = await fetch(BASE + "/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: text, history: history.slice(-6), slots }),
    });
    if (!r.ok) {
      let detail = "";
      try { detail = (await r.json()).detail; } catch { /* corps non JSON */ }
      throw Object.assign(new Error(detail || "Erreur"), { status: r.status });
    }
    const data = await r.json();
    slots = data.slots || {};
    lastSuggestions = data.suggestions || null;
    history.push({ role: "user", content: text }, { role: "assistant", content: data.answer });
    log.push({ role: "assistant", content: data.answer, items: data.items || [], type: slots.type });
    $("#chat-mode", root).textContent = data.mode === "llm" ? " · assistant IA" : " · assistant à règles";
  } catch (e) {
    const msg = e.status === 429 ? "Trop de messages d'un coup : patientez une minute."
      : e.status === 503 ? "Les statistiques ne sont pas encore prêtes. Lancez `dvc repro`, puis redéployez."
      : "Je n'arrive pas à répondre pour le moment. Vérifiez votre connexion et réessayez.";
    log.push({ role: "assistant", content: msg, error: true });
  }
  busy = false;
  persist();
  paint();
}

function open() {
  panel.hidden = false;
  fab.setAttribute("aria-expanded", "true");
  fab.hidden = true;
  paint();
  input.focus();
}
function close() {
  panel.hidden = true;
  fab.hidden = false;
  fab.setAttribute("aria-expanded", "false");
  fab.focus();
}

fab.addEventListener("click", open);
$("#chat-close", root).addEventListener("click", close);
$("#chat-reset", root).addEventListener("click", () => { history = []; slots = {}; log = []; lastSuggestions = null; persist(); paint(); input.focus(); });
panel.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
$("#chat-form", root).addEventListener("submit", (e) => { e.preventDefault(); const v = input.value; input.value = ""; ask(v); });
$("#chat-sugg", root).addEventListener("click", (e) => { const b = e.target.closest("[data-q]"); if (b) ask(b.dataset.q); });
// Un clic sur un lien de résultat referme le panneau sur mobile pour laisser voir la page.
logEl.addEventListener("click", (e) => { if (e.target.closest("a") && innerWidth < 820) close(); });

fetch(BASE + "/chat/status").then((r) => r.json()).then((s) => {
  $("#chat-mode", root).textContent = s.mode === "llm" ? " · assistant IA" : " · assistant à règles";
}).catch(() => {});
