from __future__ import annotations

import argparse
import logging
from pathlib import Path

import joblib
import pandas as pd
import pyarrow.parquet as pq
import yaml
from sklearn.model_selection import train_test_split

from src.data.geo import departement_from_code_postal
from src.features.encoder import (
    CATEGORICAL_FEATURES,
    NUMERIC_FEATURES,
    TARGET,
    FeatureEncoder,
)

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s"
)
logger = logging.getLogger(__name__)


def load_config(config_path: str) -> dict:
    with open(config_path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def add_calendar_features(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["annee_mutation"] = df["date_mutation"].dt.year
    df["mois_mutation"] = df["date_mutation"].dt.month
    return df


def build_feature_frame(df: pd.DataFrame) -> pd.DataFrame:
    df = add_calendar_features(df)
    if "code_departement" not in df.columns and "code_postal" in df.columns:
        df["code_departement"] = df["code_postal"].map(departement_from_code_postal)

    cols = (
        NUMERIC_FEATURES
        + CATEGORICAL_FEATURES
        + ["annee_mutation", "mois_mutation", TARGET]
    )
    cols = [c for c in cols if c in df.columns]
    return df[cols].dropna()


def fit_preprocessor(df: pd.DataFrame) -> tuple[FeatureEncoder, list[str]]:
    encoder = FeatureEncoder().fit(df)
    return encoder, encoder.feature_names


def transform(df: pd.DataFrame, encoder: FeatureEncoder) -> pd.DataFrame:
    return encoder.transform(df)  # index 0..n-1, dans l'ordre des lignes de df


def main(config_path: str = "configs/config.yaml"):
    cfg = load_config(config_path)
    dcfg = cfg["data"]
    pp = cfg["preprocess"]

    clean_path = Path(dcfg["processed_dir"]) / "dvf_clean.parquet"
    # Seules les colonnes utiles sont lues : le fichier nettoyé peut contenir des millions de lignes.
    wanted = [
        "date_mutation",
        "code_postal",
        TARGET,
        *NUMERIC_FEATURES,
        *CATEGORICAL_FEATURES,
    ]
    available = set(pq.read_schema(clean_path).names)
    df = pd.read_parquet(clean_path, columns=[c for c in wanted if c in available])

    feat_df = build_feature_frame(df)
    del df

    train_df, test_df = train_test_split(
        feat_df, test_size=pp["test_size"], random_state=pp["random_state"]
    )

    encoder, feature_names = fit_preprocessor(train_df)

    X_train = transform(train_df, encoder)
    X_test = transform(test_df, encoder)
    y_train = train_df[TARGET]
    y_test = test_df[TARGET]

    out_dir = Path(dcfg["features_dir"])
    out_dir.mkdir(parents=True, exist_ok=True)

    X_train[TARGET] = y_train.to_numpy()
    X_test[TARGET] = y_test.to_numpy()
    X_train.to_parquet(out_dir / "train.parquet", index=False)
    X_test.to_parquet(out_dir / "test.parquet", index=False)
    X_train = X_train.drop(columns=[TARGET])
    X_test = X_test.drop(columns=[TARGET])

    models_dir = Path(cfg["train"]["model_dir"])
    models_dir.mkdir(parents=True, exist_ok=True)
    joblib.dump(
        {"encoder": encoder, "feature_names": feature_names},
        cfg["train"]["preprocessor_path"],
    )

    logger.info(
        "Features enregistrées dans %s (train=%d, test=%d)",
        out_dir,
        len(X_train),
        len(X_test),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Feature engineering")
    parser.add_argument("--config", default="configs/config.yaml")
    args = parser.parse_args()
    main(args.config)
