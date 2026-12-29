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

const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/`([^`]+)`/g, "<code>$1</code>");

// Petit rendu Markdown : paragraphes, listes à puces ou numérotées, tableaux, gras. Tout est échappé d'abord.
function md(text) {
  const lines = String(text).replace(/\r/g, "").split("\n");
  const isRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  const isSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  const isUl = (l) => /^\s*[-*•]\s+/.test(l);
  const isOl = (l) => /^\s*\d+[.)]\s+/.test(l);
  const isH = (l) => /^#{1,4}\s+/.test(l);
  const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  let out = "", i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (isRow(l) && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = cells(l);
      i += 2;
      const body = [];
      while (i < lines.length && isRow(lines[i])) body.push(cells(lines[i++]));
      out += `<div class="md-table"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    } else if (isUl(l) || isOl(l)) {
      const ordered = isOl(l), test = ordered ? isOl : isUl, strip = ordered ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/;
      const li = [];
      while (i < lines.length && test(lines[i])) li.push(`<li>${inline(lines[i++].replace(strip, ""))}</li>`);
      out += `<${ordered ? "ol" : "ul"} class="md-list">${li.join("")}</${ordered ? "ol" : "ul"}>`;
    } else if (isH(l)) {
      out += `<p class="md-h">${inline(l.replace(/^#{1,4}\s+/, ""))}</p>`;
      i++;
    } else {
      const para = [];
      while (i < lines.length && lines[i].trim() && !isUl(lines[i]) && !isOl(lines[i]) && !isH(lines[i]) && !(isRow(lines[i]) && i + 1 < lines.length && isSep(lines[i + 1]))) para.push(inline(lines[i++]));
      out += `<p>${para.join("<br>")}</p>`;
    }
  }
  return out;
}

const plain = (v) => pct(Math.abs(v)).replace("+", "").replace("−", "").replace("-", "");
function gapBadge(g) {
  if (Math.abs(g) < 0.05) return `<span class="bd flat">≈ à l'estimation</span>`;
  return g < 0 ? `<span class="bd good">▼ ${plain(g)} sous l'estimation</span>` : `<span class="bd bad">▲ ${plain(g)} au-dessus</span>`;
}
function evoBadge(e) {
  if (Math.abs(e) < 0.05) return `<span class="bd flat">stable</span>`;
  return e > 0 ? `<span class="bd up">▲ ${plain(e)} en 12 mois</span>` : `<span class="bd down">▼ ${plain(e)} en 12 mois</span>`;
}

function itemCard(it, i, maxN) {
  const tile = (k, v) => `<div class="mt"><span>${k}</span><b>${v}</b></div>`;
  const tiles = [];
  if (it.n != null) tiles.push(`<div class="mt"><span>Ventes</span><b>${int(it.n)}</b><i style="width:${Math.max(4, (it.n / maxN) * 100)}%"></i></div>`);
  if (it.m2 != null) tiles.push(tile("Prix au m²", `${int(it.m2)} €`));
  if (it.price != null) tiles.push(tile("Prix estimé", eurFmt(it.price)));
  if (it.estimate != null) tiles.push(tile("Estimation modèle", eurFmt(it.estimate)));
  const badges = [it.gap != null ? gapBadge(it.gap) : "", it.evo != null ? evoBadge(it.evo) : ""].join("");
  return `<li><a href="#/secteurs/${esc(it.cp)}"><div class="ic-head"><span class="rk">${i + 1}</span><span class="nm"><b>${esc(it.nom)}</b><small>${esc(it.cp)} · ${esc(it.dept_nom || it.dept)}</small></span></div><div class="ic-tiles">${tiles.join("")}</div>${badges ? `<div class="ic-badges">${badges}</div>` : ""}</a></li>`;
}

function itemTable(items) {
  const hasPrice = items.some((i) => i.price != null), hasGap = items.some((i) => i.gap != null), hasEvo = items.some((i) => i.evo != null);
  const head = ["Secteur", "Ventes", "€/m²", hasPrice ? "Prix" : "", hasGap ? "Écart" : "", hasEvo ? "12 mois" : ""].filter(Boolean);
  const rows = items.map((it) => `<tr><td><a href="#/secteurs/${esc(it.cp)}"><b>${esc(it.nom)}</b></a><small>${esc(it.cp)}</small></td><td>${it.n != null ? int(it.n) : "—"}</td><td>${it.m2 != null ? int(it.m2) : "—"}</td>${hasPrice ? `<td>${it.price != null ? eurFmt(it.price) : "—"}</td>` : ""}${hasGap ? `<td class="${it.gap == null ? "" : it.gap <= 0 ? "good" : "bad"}">${it.gap != null ? pct(it.gap) : "—"}</td>` : ""}${hasEvo ? `<td class="${it.evo == null ? "" : it.evo >= 0 ? "up" : "down"}">${it.evo != null ? pct(it.evo) : "—"}</td>` : ""}</tr>`).join("");
  return `<div class="md-table"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function results(m, idx) {
  const maxN = Math.max(1, ...m.items.map((i) => i.n || 0));
  const table = m.view === "table";
  return `<div class="results"><div class="res-bar"><b>${m.items.length} secteur${m.items.length > 1 ? "s" : ""}</b><div class="seg mini" role="group" aria-label="Affichage"><button type="button" data-view="cards" data-i="${idx}" aria-pressed="${!table}">Fiches</button><button type="button" data-view="table" data-i="${idx}" aria-pressed="${table}">Tableau</button></div></div>${table ? itemTable(m.items) : `<ol class="chat-items">${m.items.map((it, i) => itemCard(it, i, maxN)).join("")}</ol>`}<p class="res-foot"><a class="btn" href="${mapLink(m.items, m.type)}">Voir ces secteurs sur la carte</a></p></div>`;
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
    logEl.innerHTML = log.map((m, idx) => {
      if (m.role === "user") return `<div class="msg me"><p>${esc(m.content)}</p></div>`;
      const rich = m.items?.length;
      return `<div class="msg bot ${m.error ? "err" : ""}${rich ? " rich" : ""}"><div class="md">${md(m.content)}</div>${rich ? results(m, idx) : ""}</div>`;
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
    history.push({ role: "user", content: text }, { role: "assistant", content: String(data.answer).slice(0, 700) });
    log.push({ role: "assistant", content: data.answer, items: data.items || [], type: slots.type });
    $("#chat-mode", root).textContent = data.mode === "llm" ? " · assistant IA" : " · assistant à règles";
  } catch (e) {
    const msg = e.status === 429 ? "Trop de messages d'un coup : patientez une minute."
      : e.status === 503 ? "Les statistiques ne sont pas encore prêtes. Lancez `dvc repro`, puis redéployez."
      : e.status === 422 ? "Votre message n'a pas pu être traité (500 caractères maximum). Reformulez-le plus court."
      : e.status >= 500 ? "Le serveur est momentanément indisponible. Réessayez dans un instant."
      : e.status ? "Je n'arrive pas à répondre pour le moment. Réessayez."
      : "Connexion perdue. Vérifiez votre réseau et réessayez.";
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
logEl.addEventListener("click", (e) => {
  const v = e.target.closest("[data-view]");
  if (v) { log[Number(v.dataset.i)].view = v.dataset.view; persist(); const keep = logEl.scrollTop; paint(); logEl.scrollTop = keep; return; }
  if (e.target.closest("a") && innerWidth < 820) close();
});

fetch(BASE + "/chat/status").then((r) => r.json()).then((s) => {
  $("#chat-mode", root).textContent = s.mode === "llm" ? " · assistant IA" : " · assistant à règles";
}).catch(() => {});