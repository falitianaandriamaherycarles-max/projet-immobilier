"""Codes géographiques français : départements et codes postaux."""

from __future__ import annotations

import pandas as pd

# Départements couverts par DVF : tous sauf le Bas-Rhin (67), le Haut-Rhin (68), la Moselle (57)
# et Mayotte (976), qui relèvent d'un autre système (livre foncier) et ne figurent pas dans DVF.
DEPARTEMENTS_DVF: list[str] = (
    [f"{i:02d}" for i in range(1, 20)]
    + ["2A", "2B"]
    + [f"{i:02d}" for i in range(21, 96) if i not in (57, 67, 68)]
    + ["971", "972", "973", "974"]
)


def departement_from_code_postal(code_postal: str | int) -> str:
    """Département d'un code postal : 75015 -> 75, 20090 -> 2A, 20200 -> 2B, 97100 -> 971."""
    cp = str(code_postal).strip().removesuffix(".0").zfill(5)
    if cp[:2] in ("97", "98"):
        return cp[:3]
    if cp[:2] == "20":
        return "2A" if int(cp) < 20200 else "2B"
    return cp[:2]


def normalize_departement(series: pd.Series) -> pd.Series:
    """Code département en texte sur 2 caractères (1 -> '01', 75.0 -> '75', '2a' -> '2A', '971' inchangé)."""
    out = series.astype("string").str.strip().str.replace(r"\.0$", "", regex=True).str.upper().str.zfill(2)
    return out.astype(object)  # valeurs manquantes conservées (pd.NA), jamais transformées en texte « NAN »


def normalize_code_postal(series: pd.Series) -> pd.Series:
    """Code postal en texte sur 5 chiffres (7501 -> '07501', 75015.0 -> '75015')."""
    return series.astype(str).str.strip().str.replace(r"\.0$", "", regex=True).str.zfill(5)
