"""Encodage des variables du modèle.

Cette classe vit dans son propre module (et non dans `build_features.py`, lancé comme script) : un objet
sauvegardé avec joblib mémorise le module de sa classe. Défini dans un script lancé par `python -m`, il serait
enregistré comme `__main__.FeatureEncoder` et l'API ne pourrait plus le recharger.
"""

from __future__ import annotations

import pandas as pd

NUMERIC_FEATURES = [
    "surface_reelle_bati",
    "nombre_pieces_principales",
    "surface_terrain",
]
CATEGORICAL_FEATURES = ["type_local", "code_departement"]
FEATURE_NAMES = NUMERIC_FEATURES + [
    "annee_mutation",
    "mois_mutation",
    "type_maison",
    "dept_prix_m2",
]
TARGET = "valeur_fonciere"


class FeatureEncoder:
    """Encode les variables catégorielles en nombres, sans one-hot (qui ferait ~100 colonnes avec 97 départements).

    - `type_maison` : 1 pour une maison, 0 pour un appartement ;
    - `dept_prix_m2` : prix médian au m² du département, calculé sur le jeu d'entraînement. Un département
      jamais vu à l'entraînement reçoit la médiane générale.

    Le résultat est en float32 : environ 30 fois moins de mémoire que l'ancienne version en one-hot float64.
    """

    def fit(self, df: pd.DataFrame) -> "FeatureEncoder":
        prix_m2 = df[TARGET] / df["surface_reelle_bati"]
        self.dept_level_ = prix_m2.groupby(df["code_departement"]).median().to_dict()
        self.default_level_ = float(prix_m2.median())
        self.feature_names = list(FEATURE_NAMES)
        return self

    def transform(self, df: pd.DataFrame) -> pd.DataFrame:
        out = {
            c: df[c].to_numpy(dtype="float32")
            for c in NUMERIC_FEATURES + ["annee_mutation", "mois_mutation"]
        }
        out["type_maison"] = (df["type_local"] == "Maison").to_numpy(dtype="float32")
        level = df["code_departement"].map(self.dept_level_).fillna(self.default_level_)
        out["dept_prix_m2"] = level.to_numpy(dtype="float32")
        return pd.DataFrame(out, columns=self.feature_names)
