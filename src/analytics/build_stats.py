"""Statistiques de marché pour le front : agrégats par secteur, type, trimestre, taille...

Lit data/processed/dvf_clean.parquet (sortie de `src.data.preprocess`) et écrit un
unique fichier JSON compact, data/stats/stats.json, servi par l'API (routes /stats/*)
et lu par l'interface web.

Règles de lecture (affichées dans la page « Comprendre les données ») :
- une vente = une transaction ne portant que sur UN bien retenu (Maison ou Appartement).
  Dans DVF, le prix est celui de la transaction entière : quand une transaction contient
  plusieurs biens, le prix ne peut pas être attribué à un seul d'entre eux, on l'exclut ;
- un secteur = un code postal ;
- aucune statistique n'est publiée sous un seuil minimal de ventes.
"""

from __future__ import annotations

import argparse
import json
import logging
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow.parquet as pq
import yaml

from src.data.geo import (
    departement_from_code_postal,
    normalize_code_postal,
    normalize_departement,
)

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s"
)
logger = logging.getLogger(__name__)

TYPES = ["Maison", "Appartement"]
QUANTILE_LEVELS = [0, 5, 10, 25, 50, 75, 90, 95, 100]
SURFACE_BUCKETS = [
    (0, 30, "moins de 30 m²"),
    (30, 50, "30 à 50 m²"),
    (50, 80, "50 à 80 m²"),
    (80, 120, "80 à 120 m²"),
    (120, 10**6, "120 m² et plus"),
]
ROOM_LABELS = ["1 pièce", "2 pièces", "3 pièces", "4 pièces", "5 pièces et +"]

DEFAULTS = {
    "min_sales_sector": 10,  # ventes minimales pour publier un secteur (par type)
    "min_sales_bucket": 8,  # ... pour publier une tranche de surface d'un secteur
    "min_sales_quarter": 3,  # ... pour publier un point trimestriel
    "min_sales_month": 5,  # ... pour publier un point mensuel (vue d'ensemble)
    "min_sales_evolution": 5,  # ... par période de 12 mois pour calculer une évolution
    "hist_step": 250,  # largeur des classes d'histogramme, en €/m²
}


def load_yaml(path: str) -> dict:
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def keep_single_property_sales(df: pd.DataFrame) -> tuple[pd.DataFrame, int]:
    """Ne garde que les transactions à un seul bien (voir l'en-tête du module)."""
    commune = "code_commune" if "code_commune" in df.columns else "code_postal"
    keys = ["date_mutation", "valeur_fonciere", commune]
    size = df.groupby(keys, dropna=False)["valeur_fonciere"].transform("size")
    kept = df[size == 1]
    return kept.reset_index(drop=True), int(len(df) - len(kept))


def _int(x: float) -> int:
    return int(round(float(x)))


def block(df: pd.DataFrame) -> dict:
    """Résumé d'un groupe de ventes : effectif, médianes et quantiles du prix au m²."""
    m2 = df["prix_m2"].to_numpy(dtype=float)
    return {
        "n": int(len(df)),
        "m2": _int(np.median(m2)),
        "price": _int(df["valeur_fonciere"].median()),
        "surface": _int(df["surface_reelle_bati"].median()),
        "q": [_int(v) for v in np.percentile(m2, QUANTILE_LEVELS)],
    }


def hist_counts(m2: pd.Series, start: int, step: int, bins: int) -> list[int]:
    edges = start + step * np.arange(bins + 1)
    counts, _ = np.histogram(
        np.clip(m2.to_numpy(dtype=float), start, edges[-1] - 1e-6), bins=edges
    )
    return [int(c) for c in counts]


def quarter_series(df: pd.DataFrame, min_n: int) -> list[list]:
    q = df["date_mutation"].dt.to_period("Q")
    out = []
    for period, g in df.groupby(q):
        if len(g) >= min_n:
            out.append(
                [
                    f"{period.year} T{period.quarter}",
                    int(len(g)),
                    _int(g["prix_m2"].median()),
                ]
            )
    return out


def evolution(df: pd.DataFrame, end: pd.Timestamp, min_n: int) -> float | None:
    """Variation du prix médian au m² : 12 derniers mois contre les 12 mois précédents (en %)."""
    recent = df[df["date_mutation"] > end - pd.Timedelta(days=365)]
    prev = df[
        (df["date_mutation"] <= end - pd.Timedelta(days=365))
        & (df["date_mutation"] > end - pd.Timedelta(days=730))
    ]
    if len(recent) < min_n or len(prev) < min_n:
        return None
    return round(
        float(recent["prix_m2"].median() / prev["prix_m2"].median() - 1) * 100, 1
    )


def bucket_index(surface: pd.Series) -> np.ndarray:
    idx = np.full(len(surface), len(SURFACE_BUCKETS) - 1)
    values = surface.to_numpy(dtype=float)
    for i, (lo, hi, _) in enumerate(SURFACE_BUCKETS):
        idx[(values >= lo) & (values < hi)] = i
    return idx


def subset(df: pd.DataFrame, t: str) -> pd.DataFrame:
    return df if t == "all" else df[df["type_local"] == t]


def centroid(g: pd.DataFrame) -> tuple[float, float] | None:
    """Position du secteur : médiane des coordonnées des ventes (robuste aux adresses aberrantes)."""
    if "latitude" not in g.columns or "longitude" not in g.columns:
        return None
    pts = g[["latitude", "longitude"]].apply(pd.to_numeric, errors="coerce").dropna()
    pts = pts[pts["latitude"].between(-30, 55) & pts["longitude"].between(-65, 60)]
    if pts.empty:
        return None
    return round(float(pts["latitude"].median()), 3), round(
        float(pts["longitude"].median()), 3
    )


def sector_entry(
    g: pd.DataFrame, end: pd.Timestamp, hist: dict, th: dict
) -> dict | None:
    nom = (
        g["nom_commune"].mode().iat[0]
        if "nom_commune" in g.columns and g["nom_commune"].notna().any()
        else None
    )
    entry: dict = {
        "cp": g["code_postal"].iat[0],
        "nom": nom,
        "dept": g["dept"].iat[0],
        "n": int(len(g)),
        "types": {},
        "evo": {},
    }
    pos = centroid(g)
    if pos:
        entry["lat"], entry["lon"] = pos
    for t in ["all", *TYPES]:
        gt = subset(g, t)
        if len(gt) < th["min_sales_sector"]:
            continue
        b = block(gt)
        if t != "all":
            b["hist"] = hist_counts(
                gt["prix_m2"], hist["start"], hist["step"], hist["bins"]
            )
            idx = bucket_index(gt["surface_reelle_bati"])
            b["buckets"] = [
                (
                    {
                        "n": int((idx == i).sum()),
                        "q": [
                            _int(v)
                            for v in np.percentile(
                                gt.loc[idx == i, "prix_m2"], QUANTILE_LEVELS
                            )
                        ],
                    }
                    if (idx == i).sum() >= th["min_sales_bucket"]
                    else None
                )
                for i in range(len(SURFACE_BUCKETS))
            ]
            b["series"] = quarter_series(gt, th["min_sales_quarter"])
        entry["types"][t] = b
        entry["evo"][t] = evolution(gt, end, th["min_sales_evolution"])
    return entry if entry["types"] else None


def overview(df: pd.DataFrame, end: pd.Timestamp, hist: dict, th: dict) -> dict:
    out: dict = {"kpis": {}, "evo": {}}
    for t in ["all", *TYPES]:
        gt = subset(df, t)
        out["kpis"][t] = block(gt) if len(gt) else None
        out["evo"][t] = (
            evolution(gt, end, th["min_sales_evolution"]) if len(gt) else None
        )

    # Série mensuelle par type
    months = df["date_mutation"].dt.to_period("M")
    monthly = []
    for period in sorted(months.unique()):
        row: dict = {"m": str(period)}
        for t in TYPES:
            g = df[(months == period) & (df["type_local"] == t)]
            row[t] = {
                "n": int(len(g)),
                "m2": _int(g["prix_m2"].median())
                if len(g) >= th["min_sales_month"]
                else None,
            }
        monthly.append(row)
    out["monthly"] = monthly

    # Départements
    depts = []
    for code, g in df.groupby("dept"):
        row = {"code": str(code), "n": int(len(g))}
        for t in TYPES:
            gt = g[g["type_local"] == t]
            row[t] = block(gt) if len(gt) >= th["min_sales_sector"] else None
        row["evo"] = {
            t: evolution(subset(g, t), end, th["min_sales_evolution"])
            if len(subset(g, t))
            else None
            for t in ["all", *TYPES]
        }
        row["all"] = block(g)
        depts.append(row)
    out["departements"] = sorted(depts, key=lambda r: -r["n"])

    # Effet de la taille du bien
    idx = bucket_index(df["surface_reelle_bati"])
    out["surface_buckets"] = {
        "labels": [b[2] for b in SURFACE_BUCKETS],
        **{
            t: [
                (
                    {
                        "n": int(
                            ((idx == i) & (df["type_local"] == t).to_numpy()).sum()
                        ),
                        "m2": _int(g["prix_m2"].median()),
                    }
                    if len(g := df[(idx == i) & (df["type_local"] == t).to_numpy()])
                    >= th["min_sales_sector"]
                    else None
                )
                for i in range(len(SURFACE_BUCKETS))
            ]
            for t in TYPES
        },
    }

    # Effet du nombre de pièces
    rooms = (
        df["nombre_pieces_principales"].clip(upper=5)
        if "nombre_pieces_principales" in df.columns
        else None
    )
    if rooms is not None:
        out["rooms"] = {"labels": ROOM_LABELS}
        for t in TYPES:
            rows = []
            for k in range(1, 6):
                g = df[(rooms == k) & (df["type_local"] == t)]
                rows.append(
                    {
                        "n": int(len(g)),
                        "m2": _int(g["prix_m2"].median()),
                        "price": _int(g["valeur_fonciere"].median()),
                    }
                    if len(g) >= th["min_sales_sector"]
                    else None
                )
            out["rooms"][t] = rows

    # Saisonnalité : ventes par mois de l'année
    month = df["date_mutation"].dt.month
    out["season"] = {
        t: [int(((month == m) & (df["type_local"] == t)).sum()) for m in range(1, 13)]
        for t in TYPES
    }

    # Distribution des prix au m²
    out["distribution"] = {
        t: hist_counts(
            df.loc[df["type_local"] == t, "prix_m2"],
            hist["start"],
            hist["step"],
            hist["bins"],
        )
        for t in TYPES
    }
    return out


def build_stats(
    df: pd.DataFrame,
    cfg: dict,
    overrides: dict | None = None,
    model_metrics: dict | None = None,
) -> dict:
    th = {**DEFAULTS, **cfg.get("analytics", {}), **(overrides or {})}
    pp = cfg.get("preprocess", {})
    n_clean = int(len(df))

    df = df.copy()
    df["date_mutation"] = pd.to_datetime(df["date_mutation"], errors="coerce")
    df = df.dropna(
        subset=[
            "date_mutation",
            "prix_m2",
            "valeur_fonciere",
            "surface_reelle_bati",
            "code_postal",
        ]
    )
    df["code_postal"] = normalize_code_postal(df["code_postal"])
    df["dept"] = (
        normalize_departement(df["code_departement"])
        if "code_departement" in df.columns
        else df["code_postal"].map(departement_from_code_postal)
    )
    df = df.dropna(subset=["dept"])
    df = df[df["type_local"].isin(TYPES)]

    df, excluded = keep_single_property_sales(df)
    if df.empty:
        raise RuntimeError(
            "Aucune vente exploitable : lancez d'abord `dvc repro` (ou `make pipeline`)."
        )

    end = df["date_mutation"].max()
    low = int(pp.get("prix_m2_min", 500))
    high = int(pp.get("prix_m2_max", 20000))
    step = int(th["hist_step"])
    hist = {"start": low, "step": step, "bins": int(np.ceil((high - low) / step))}

    sectors = {}
    for cp, g in df.groupby("code_postal"):
        entry = sector_entry(g, end, hist, th)
        if entry:
            sectors[cp] = entry

    meta = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": cfg.get("data", {}).get("source", "DVF - data.gouv.fr"),
        "rows_clean": n_clean,
        "transactions": int(len(df)),
        "multi_property_excluded": excluded,
        "date_min": df["date_mutation"].min().date().isoformat(),
        "date_max": end.date().isoformat(),
        "departements": sorted(df["dept"].unique().tolist()),
        "types": TYPES,
        "sectors": len(sectors),
        "quantile_levels": QUANTILE_LEVELS,
        "surface_buckets": [b[2] for b in SURFACE_BUCKETS],
        "surface_edges": [b[1] for b in SURFACE_BUCKETS[:-1]],
        "hist": hist,
        "thresholds": {k: th[k] for k in DEFAULTS},
        "cleaning": {
            k: pp[k]
            for k in [
                "nature_mutation_valide",
                "types_locaux_valides",
                "prix_min",
                "prix_max",
                "surface_min",
                "surface_max",
                "prix_m2_min",
                "prix_m2_max",
            ]
            if k in pp
        },
        "model_metrics": model_metrics,
    }
    return {"meta": meta, "overview": overview(df, end, hist, th), "sectors": sectors}


def main(
    config_path: str = "configs/config.yaml", out_path: str = "data/stats/stats.json"
) -> Path:
    cfg = load_yaml(config_path)
    clean_path = Path(cfg["data"]["processed_dir"]) / "dvf_clean.parquet"
    # Seules les colonnes utiles sont lues : le fichier nettoyé peut contenir des millions de lignes.
    wanted = ["date_mutation", "valeur_fonciere", "code_postal", "code_commune", "nom_commune", "code_departement",
              "type_local", "surface_reelle_bati", "nombre_pieces_principales", "prix_m2", "latitude", "longitude"]  # fmt: skip
    available = set(pq.read_schema(clean_path).names)
    df = pd.read_parquet(clean_path, columns=[c for c in wanted if c in available])

    metrics_path = Path("reports/eval_metrics.json")
    metrics = (
        json.loads(metrics_path.read_text(encoding="utf-8"))
        if metrics_path.exists()
        else None
    )

    stats = build_stats(df, cfg, model_metrics=metrics)
    out = Path(out_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        json.dumps(stats, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )
    logger.info(
        "Statistiques écrites : %s (%d transactions, %d secteurs, %.0f Ko)",
        out,
        stats["meta"]["transactions"],
        stats["meta"]["sectors"],
        out.stat().st_size / 1024,
    )
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Statistiques de marché pour le front")
    parser.add_argument("--config", default="configs/config.yaml")
    parser.add_argument("--out", default="data/stats/stats.json")
    args = parser.parse_args()
    main(args.config, args.out)
