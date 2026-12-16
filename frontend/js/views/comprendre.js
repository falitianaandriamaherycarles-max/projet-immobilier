// Page « Comprendre » : d'où viennent les chiffres, comment les lire, quelles sont leurs limites.
import { esc, api, int, eur, dateFr } from "../util.js";

export async function render(root) {
  const meta = await api("/stats/meta");
  const c = meta.cleaning || {}, th = meta.thresholds, m = meta.model_metrics;
  const modelBlock = m
    ? `<p>Sur des ventes que le modèle n'a jamais vues, son estimation s'écarte en moyenne de <b>${eur(m.mae)}</b> du prix réel (erreur absolue moyenne). Son R² est de <b>${(+m.r2).toFixed(2).replace(".", ",")}</b> : 1 serait parfait, 0 ne ferait pas mieux qu'une moyenne.</p>`
    : `<p class="muted">Les mesures de précision du modèle ne sont pas disponibles dans cette version.</p>`;

  root.innerHTML = `
    <div class="page-head"><h1>Comprendre les données</h1>
      <p>Ce que contiennent les chiffres de ce site, comment ils sont préparés, et ce qu'il ne faut pas leur faire dire.</p></div>
    <div class="stack">
      <section class="card prose"><h2>D'où viennent les prix</h2>
        <p>Les prix proviennent de la base publique <b>DVF</b> (« demandes de valeurs foncières ») : l'État y publie chaque vente immobilière enregistrée chez le notaire. Ce sont des <b>prix réellement payés</b>, pas des prix d'annonces.</p>
        <p>Cette version couvre les ventes du <b>${esc(dateFr(meta.date_min))}</b> au <b>${esc(dateFr(meta.date_max))}</b>, dans les départements ${esc(meta.departements.join(", "))}.</p></section>

      <section class="card prose"><h2>Ce qu'on garde, ce qu'on écarte</h2>
        <ol class="steps">
          <li><div><b>Ventes uniquement.</b> Les donations, échanges et ventes en l'état futur d'achèvement sont exclus.</div></li>
          <li><div><b>Maisons et appartements.</b> Les terrains, locaux commerciaux et dépendances ne sont pas comparables.</div></li>
          <li><div><b>Valeurs plausibles.</b> Prix entre ${c.prix_min != null ? eur(c.prix_min) : "—"} et ${c.prix_max != null ? eur(c.prix_max) : "—"}, surface entre ${esc(c.surface_min ?? "—")} et ${esc(c.surface_max ?? "—")} m², prix au m² entre ${c.prix_m2_min != null ? int(c.prix_m2_min) : "—"} et ${c.prix_m2_max != null ? int(c.prix_m2_max) : "—"} €. Cela retire les erreurs de saisie et les ventes symboliques.</div></li>
          <li><div><b>Un seul bien par vente.</b> Quand une même vente porte sur plusieurs biens, DVF ne donne qu'un prix global : impossible de savoir ce qui revient à chacun. Ces <b>${int(meta.multi_property_excluded)}</b> lignes sont écartées, il reste <b>${int(meta.transactions)}</b> ventes.</div></li>
          <li><div><b>Un secteur = un code postal.</b> Aucune statistique n'est publiée en dessous de ${th.min_sales_sector} ventes dans un secteur (${th.min_sales_bucket} pour une tranche de surface), pour éviter des chiffres trompeurs.</div></li>
        </ol></section>

      <section class="card prose"><h2>Comment lire une fourchette de prix</h2>
        <p>Plutôt qu'une moyenne, souvent tirée par quelques ventes très chères, le site utilise la <b>médiane</b> : la moitié des ventes est en dessous, la moitié au-dessus.</p>
        <ul><li><b>Fourchette courante</b> : le quart des ventes les moins chères au quart des plus chères (de 25 % à 75 %). La moitié des biens s'y trouve.</li>
        <li><b>Fourchette large</b> : de 5 % à 95 %. Neuf ventes sur dix s'y trouvent ; en dehors, le prix est vraiment atypique.</li>
        <li><b>« Plus cher que 70 % des ventes »</b> : votre prix au m² dépasse celui de 70 ventes sur 100 comparables.</li></ul>
        <p>On compare des biens de <b>taille voisine</b> (moins de 30, 30 à 50, 50 à 80, 80 à 120, 120 m² et plus), parce que les petites surfaces coûtent plus cher au m².</p></section>

      <section class="card prose"><h2>L'estimation du modèle</h2>
        <p>Un modèle d'apprentissage automatique (forêt d'arbres de décision) a appris sur ces ventes à estimer un prix à partir de : le type de bien, la surface, le nombre de pièces, la surface de terrain, le <b>département</b> et la date.</p>
        ${modelBlock}
        <div class="note warn">Il ne distingue pas deux quartiers d'un même département et ne voit ni l'étage, ni l'état, ni les travaux, ni le diagnostic énergétique. L'écart avec un bien précis peut donc être important : utilisez-le comme un deuxième repère.</div></section>

      <section class="card prose"><h2>Rendement et évolution</h2>
        <p><b>Évolution</b> : variation du prix médian au m² entre les 12 derniers mois et les 12 mois précédents, calculée seulement si chaque période compte au moins ${th.min_sales_evolution} ventes.</p>
        <p><b>Rendement brut</b> : loyer annuel ÷ prix d'achat. Les données publiques ne contiennent pas les loyers : le classement part d'un loyer que vous choisissez, et vous pouvez saisir le loyer réel de chaque secteur. Il est brut : sans charges, taxe foncière, vacance locative ni frais d'achat.</p></section>

      <section class="card prose"><h2>Ce que ces chiffres ne disent pas</h2>
        <ul><li>Ce sont des ventes <b>passées</b> : elles décrivent le marché d'hier, pas un prix à venir.</li>
        <li>Les prix sont <b>hors frais de notaire</b>.</li>
        <li>Un même secteur mélange des rues et des états de bien très différents.</li>
        <li>Une vente de ${int(meta.transactions)} biens ne remplace pas un avis de professionnel pour une décision d'achat.</li></ul></section>

      <section class="card"><h2 style="margin-bottom:6px">Petit lexique</h2>
        <details class="gloss"><summary>DVF</summary><p>Demandes de valeurs foncières : fichier public des ventes immobilières, publié par la DGFiP sur data.gouv.fr.</p></details>
        <details class="gloss"><summary>Prix au m²</summary><p>Prix de vente divisé par la surface bâtie déclarée du bien.</p></details>
        <details class="gloss"><summary>Médiane</summary><p>Valeur du milieu : autant de ventes moins chères que de ventes plus chères.</p></details>
        <details class="gloss"><summary>Percentile</summary><p>Part des ventes en dessous d'un prix. Le 75<sup>e</sup> percentile est dépassé par un quart des ventes.</p></details>
        <details class="gloss"><summary>Secteur</summary><p>Un code postal. Les arrondissements de Paris ont chacun le leur (75001 à 75020).</p></details>
        <details class="gloss"><summary>Rendement brut</summary><p>Loyers annuels divisés par le prix d'achat, avant toute charge.</p></details>
      </section>
    </div>`;
}
