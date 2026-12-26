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


# Noms des départements (sources : contours IGN Admin Express via gregoiredavid/france-geojson).
DEPARTEMENT_NAMES: dict[str, str] = {
    "01": "Ain",
    "02": "Aisne",
    "03": "Allier",
    "04": "Alpes-de-Haute-Provence",
    "05": "Hautes-Alpes",
    "06": "Alpes-Maritimes",
    "07": "Ardèche",
    "08": "Ardennes",
    "09": "Ariège",
    "10": "Aube",
    "11": "Aude",
    "12": "Aveyron",
    "13": "Bouches-du-Rhône",
    "14": "Calvados",
    "15": "Cantal",
    "16": "Charente",
    "17": "Charente-Maritime",
    "18": "Cher",
    "19": "Corrèze",
    "21": "Côte-d'Or",
    "22": "Côtes-d'Armor",
    "23": "Creuse",
    "24": "Dordogne",
    "25": "Doubs",
    "26": "Drôme",
    "27": "Eure",
    "28": "Eure-et-Loir",
    "29": "Finistère",
    "2A": "Corse-du-Sud",
    "2B": "Haute-Corse",
    "30": "Gard",
    "31": "Haute-Garonne",
    "32": "Gers",
    "33": "Gironde",
    "34": "Hérault",
    "35": "Ille-et-Vilaine",
    "36": "Indre",
    "37": "Indre-et-Loire",
    "38": "Isère",
    "39": "Jura",
    "40": "Landes",
    "41": "Loir-et-Cher",
    "42": "Loire",
    "43": "Haute-Loire",
    "44": "Loire-Atlantique",
    "45": "Loiret",
    "46": "Lot",
    "47": "Lot-et-Garonne",
    "48": "Lozère",
    "49": "Maine-et-Loire",
    "50": "Manche",
    "51": "Marne",
    "52": "Haute-Marne",
    "53": "Mayenne",
    "54": "Meurthe-et-Moselle",
    "55": "Meuse",
    "56": "Morbihan",
    "57": "Moselle",
    "58": "Nièvre",
    "59": "Nord",
    "60": "Oise",
    "61": "Orne",
    "62": "Pas-de-Calais",
    "63": "Puy-de-Dôme",
    "64": "Pyrénées-Atlantiques",
    "65": "Hautes-Pyrénées",
    "66": "Pyrénées-Orientales",
    "67": "Bas-Rhin",
    "68": "Haut-Rhin",
    "69": "Rhône",
    "70": "Haute-Saône",
    "71": "Saône-et-Loire",
    "72": "Sarthe",
    "73": "Savoie",
    "74": "Haute-Savoie",
    "75": "Paris",
    "76": "Seine-Maritime",
    "77": "Seine-et-Marne",
    "78": "Yvelines",
    "79": "Deux-Sèvres",
    "80": "Somme",
    "81": "Tarn",
    "82": "Tarn-et-Garonne",
    "83": "Var",
    "84": "Vaucluse",
    "85": "Vendée",
    "86": "Vienne",
    "87": "Haute-Vienne",
    "88": "Vosges",
    "89": "Yonne",
    "90": "Territoire de Belfort",
    "91": "Essonne",
    "92": "Hauts-de-Seine",
    "93": "Seine-Saint-Denis",
    "94": "Val-de-Marne",
    "95": "Val-d'Oise",
    "971": "Guadeloupe",
    "972": "Martinique",
    "973": "Guyane",
    "974": "La Réunion",
}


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
    out = (
        series.astype("string")
        .str.strip()
        .str.replace(r"\.0$", "", regex=True)
        .str.upper()
        .str.zfill(2)
    )
    return out.astype(
        object
    )  # valeurs manquantes conservées (pd.NA), jamais transformées en texte « NAN »


def normalize_code_postal(series: pd.Series) -> pd.Series:
    """Code postal en texte sur 5 chiffres (7501 -> '07501', 75015.0 -> '75015')."""
    return (
        series.astype(str).str.strip().str.replace(r"\.0$", "", regex=True).str.zfill(5)
    )
