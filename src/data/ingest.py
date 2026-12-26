"""Ingestion des fichiers DVF (data.gouv.fr), département par département et année par année.

Les fichiers sont lus par morceaux et ajoutés un à un au fichier consolidé `dvf_raw.csv` : la mémoire
utilisée ne dépend pas du nombre de départements ni d'années. Seules les lignes que le prétraitement
conserverait de toute façon (ventes de maisons et d'appartements) sont écrites, ce qui réduit fortement
la taille du fichier consolidé sans changer le résultat final.
"""

from __future__ import annotations

import argparse
import gzip
import logging
import shutil
import time
from collections import Counter
from pathlib import Path

import pandas as pd
import requests
import yaml

from src.data.geo import DEPARTEMENTS_DVF

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s"
)
logger = logging.getLogger(__name__)

CHUNK_ROWS = 200_000
# Codes lus comme du texte : sinon « 01 » devient 1, « 75015 » devient 75015.0 et « 2A » casse la colonne.
TEXT_COLUMNS = {"code_postal": str, "code_commune": str, "code_departement": str}


def load_config(config_path: str) -> dict:
    with open(config_path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def resolve_years(value) -> list[int]:
    """Années à télécharger : `[2023, 2024]`, `2024`, `{start: 2014, end: 2024}` ou `"2014-2024"`."""
    if isinstance(value, int):
        return [value]
    if isinstance(value, str):
        a, _, b = value.partition("-")
        return list(range(int(a), int(b or a) + 1))
    if isinstance(value, dict):
        return list(range(int(value["start"]), int(value["end"]) + 1))
    return [int(y) for y in value]


def resolve_departements(value) -> list[str]:
    """Départements à télécharger : une liste de codes, ou `all` pour les 97 départements couverts par DVF."""
    if isinstance(value, str) and value.strip().lower() in {"all", "tous", "toutes"}:
        return list(DEPARTEMENTS_DVF)
    out = []
    for d in value:
        d = str(d).strip().upper()
        out.append(
            d.zfill(2) if d.isdigit() and len(d) < 3 else d
        )  # YAML lit 01 comme 1
    return out


def download_file(
    url: str, dest: Path, timeout: int = 60, retries: int = 3
) -> Path | None:
    """Télécharge un fichier. Renvoie None si le serveur répond 404 (fichier inexistant)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(1, retries + 1):
        try:
            with requests.get(url, stream=True, timeout=timeout) as r:
                if r.status_code == 404:
                    return None
                r.raise_for_status()
                with open(dest, "wb") as f:
                    for chunk in r.iter_content(chunk_size=1 << 20):
                        f.write(chunk)
            logger.info("Enregistré : %s (%.1f Mo)", dest, dest.stat().st_size / 1e6)
            return dest
        except requests.RequestException as exc:
            if attempt == retries:
                raise
            logger.warning(
                "Échec (%s), nouvel essai %d/%d : %s", exc, attempt + 1, retries, url
            )
            time.sleep(2 * attempt)
    return None


def gunzip(src: Path, dest: Path) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(src, "rb") as f_in, open(dest, "wb") as f_out:
        shutil.copyfileobj(f_in, f_out)
    return dest


def fetch_departement_year(
    base_url: str, year: int, dept: str, raw_dir: Path
) -> Path | None:
    """Télécharge et décompresse le fichier d'un département pour une année. None si inexistant."""
    gz_url = f"{base_url}/{year}/departements/{dept}.csv.gz"
    gz_path = raw_dir / f"{year}_{dept}.csv.gz"
    csv_path = raw_dir / f"{year}_{dept}.csv"

    if csv_path.exists():
        logger.info("Déjà présent, on saute : %s", csv_path)
        return csv_path

    logger.info("Téléchargement : %s", gz_url)
    if download_file(gz_url, gz_path) is None:
        return None
    gunzip(gz_path, csv_path)
    gz_path.unlink(missing_ok=True)
    return csv_path


def keep_relevant(chunk: pd.DataFrame, pp: dict | None) -> pd.DataFrame:
    """Ne garde que les lignes qui survivraient à la première étape du prétraitement."""
    if not pp:
        return chunk
    mask = pd.Series(True, index=chunk.index)
    if "nature_mutation" in chunk.columns and "nature_mutation_valide" in pp:
        mask &= chunk["nature_mutation"].eq(pp["nature_mutation_valide"])
    if "type_local" in chunk.columns and "types_locaux_valides" in pp:
        mask &= chunk["type_local"].isin(pp["types_locaux_valides"])
    return chunk[mask]


def append_file(
    csv_path: Path,
    columns: list[str],
    pp: dict | None,
    out_path: Path,
    write_header: bool,
) -> int:
    """Ajoute un fichier DVF au fichier consolidé, par morceaux. Renvoie le nombre de lignes écrites."""
    written = 0
    for chunk in pd.read_csv(
        csv_path, sep=",", low_memory=False, chunksize=CHUNK_ROWS, dtype=TEXT_COLUMNS
    ):
        chunk = keep_relevant(
            chunk.reindex(columns=columns), pp
        )  # mêmes colonnes dans tous les fichiers
        if chunk.empty:
            continue
        chunk.to_csv(
            out_path, mode="a", header=write_header and written == 0, index=False
        )
        written += len(chunk)
    return written


def main(config_path: str = "configs/config.yaml") -> Path:
    cfg = load_config(config_path)
    dcfg = cfg["data"]
    raw_dir = Path(dcfg["raw_dir"])
    raw_dir.mkdir(parents=True, exist_ok=True)

    years = resolve_years(dcfg["years"])
    departements = resolve_departements(dcfg["departements"])
    columns = dcfg.get("columns_keep") or None
    pp = cfg.get("preprocess")
    delete_downloads = bool(dcfg.get("delete_downloads", False))
    logger.info(
        "Ingestion : %d année(s) x %d département(s)", len(years), len(departements)
    )

    out_path = raw_dir / "dvf_raw.csv"
    tmp_path = raw_dir / "dvf_raw.csv.tmp"
    tmp_path.unlink(missing_ok=True)

    missing: list[tuple[int, str]] = []
    errors: list[tuple[int, str]] = []
    rows_by_year: Counter = Counter()
    wrote_header = False
    for year in years:
        for dept in departements:
            try:
                csv_path = fetch_departement_year(dcfg["base_url"], year, dept, raw_dir)
            except Exception as exc:  # réseau coupé, disque plein...
                logger.warning("Échec pour %s/%s : %s", year, dept, exc)
                errors.append((year, dept))
                continue
            if csv_path is None:
                missing.append((year, dept))
                continue
            cols = columns or list(pd.read_csv(csv_path, nrows=0).columns)
            n = append_file(csv_path, cols, pp, tmp_path, write_header=not wrote_header)
            wrote_header = wrote_header or n > 0
            rows_by_year[year] += n
            if delete_downloads:
                csv_path.unlink(missing_ok=True)

    if missing:
        by_year = Counter(y for y, _ in missing)
        logger.warning(
            "Fichiers introuvables (404) : %s. Une année absente partout n'est probablement plus publiée.",
            ", ".join(f"{y} : {n} département(s)" for y, n in sorted(by_year.items())),
        )
    if errors:
        logger.warning(
            "%d fichier(s) en échec réseau : relancez la commande pour les reprendre.",
            len(errors),
        )

    total = sum(rows_by_year.values())
    if total == 0:
        tmp_path.unlink(missing_ok=True)
        raise RuntimeError(
            "Aucune vente n'a pu être ingérée. Vérifiez la connexion réseau, les années et les départements "
            "demandés, et l'URL de configuration (data.base_url)."
        )
    tmp_path.replace(out_path)
    logger.info(
        "Fichier brut consolidé : %s (%d lignes) — par année : %s",
        out_path,
        total,
        ", ".join(f"{y} : {n}" for y, n in sorted(rows_by_year.items())),
    )
    return out_path


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Ingestion des données DVF")
    parser.add_argument("--config", default="configs/config.yaml")
    args = parser.parse_args()
    main(args.config)
