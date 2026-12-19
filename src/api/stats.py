"""Routes /stats/* : statistiques de marché précalculées (data/stats/stats.json).

Le fichier est produit par `src.analytics.build_stats` (étape DVC `stats`). L'API ne lit jamais
les données brutes : elle ne sert que des agrégats, ce qui la garde légère et rapide.
"""

from __future__ import annotations

import json
import os
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, HTTPException

router = APIRouter(prefix="/stats", tags=["statistiques"])

DEFAULT_STATS_PATH = "data/stats/stats.json"


def stats_path() -> Path:
    return Path(os.getenv("STATS_PATH", DEFAULT_STATS_PATH))


@lru_cache(maxsize=1)
def _load(path: str, mtime: float) -> dict:
    # `mtime` fait partie de la clé de cache : un nouveau fichier est relu sans redémarrage.
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def get_stats() -> dict:
    path = stats_path()
    if not path.exists():
        raise HTTPException(
            status_code=503,
            detail="Statistiques indisponibles : lancez `dvc repro` (ou `make stats`) puis redéployez.",
        )
    return _load(str(path), path.stat().st_mtime)


def compact_sector(entry: dict) -> dict:
    """Version légère d'un secteur pour les listes et classements (sans histogrammes ni séries)."""
    types = {
        t: {k: v for k, v in b.items() if k in ("n", "m2", "price", "surface", "q")}
        for t, b in entry["types"].items()
    }
    out = {
        "cp": entry["cp"],
        "nom": entry["nom"],
        "dept": entry["dept"],
        "n": entry["n"],
        "types": types,
        "evo": entry["evo"],
    }
    if "lat" in entry:
        out["lat"], out["lon"] = entry["lat"], entry["lon"]
    return out


@router.get("/meta", summary="Informations sur les données et le nettoyage")
def meta() -> dict:
    return get_stats()["meta"]


@router.get("/overview", summary="Vue d'ensemble du marché")
def overview() -> dict:
    return get_stats()["overview"]


@router.get("/sectors", summary="Liste compacte des secteurs (codes postaux)")
def sectors() -> list[dict]:
    return [compact_sector(s) for s in get_stats()["sectors"].values()]


@router.get("/sector/{code_postal}", summary="Détail d'un secteur")
def sector(code_postal: str) -> dict:
    entry = get_stats()["sectors"].get(code_postal.zfill(5))
    if entry is None:
        raise HTTPException(
            status_code=404,
            detail=f"Pas assez de ventes pour publier des statistiques sur le secteur {code_postal}.",
        )
    return entry
