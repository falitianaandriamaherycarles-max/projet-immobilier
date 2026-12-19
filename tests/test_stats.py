import json

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from src.analytics.build_stats import build_stats, keep_single_property_sales

CFG = {"preprocess": {"prix_m2_min": 500, "prix_m2_max": 20000}, "data": {"source": "test"}}


def make_df(n=240, seed=0):
    rng = np.random.default_rng(seed)
    cps = np.array(["75015", "75016", "92100"])
    cp = rng.choice(cps, n)
    surface = rng.uniform(15, 120, n).round()
    prix_m2 = rng.normal(8000, 900, n).clip(1500, 18000)
    df = pd.DataFrame(
        {
            "date_mutation": pd.Timestamp("2023-01-01") + pd.to_timedelta(rng.integers(0, 700, n), unit="D"),
            "valeur_fonciere": (surface * prix_m2).round(),
            "code_postal": cp,
            "code_commune": [c[:2] + "0" + c[2:] for c in cp],
            "nom_commune": ["Ville " + c for c in cp],
            "code_departement": [c[:2] for c in cp],
            "type_local": rng.choice(["Appartement", "Maison"], n, p=[0.8, 0.2]),
            "surface_reelle_bati": surface,
            "nombre_pieces_principales": np.clip((surface / 22).round(), 1, 6),
            "latitude": 48.85 + rng.normal(0, 0.01, n),
            "longitude": 2.30 + rng.normal(0, 0.01, n),
        }
    )
    df["prix_m2"] = df["valeur_fonciere"] / df["surface_reelle_bati"]
    return df


def test_multi_property_sales_are_excluded():
    df = make_df(50)
    dup = df.iloc[[0]].copy()
    both = pd.concat([df, dup], ignore_index=True)  # même date, même prix, même commune
    kept, excluded = keep_single_property_sales(both)
    assert excluded == 2
    assert len(kept) == len(both) - 2


def test_build_stats_structure_and_privacy_thresholds():
    stats = build_stats(make_df(), CFG)
    meta, sectors = stats["meta"], stats["sectors"]
    assert meta["transactions"] > 0 and meta["departements"] == ["75", "92"]
    assert set(sectors) <= {"75015", "75016", "92100"}
    for entry in sectors.values():
        for block in entry["types"].values():
            assert block["n"] >= meta["thresholds"]["min_sales_sector"]
            assert block["q"] == sorted(block["q"])  # quantiles croissants
            assert len(block["q"]) == len(meta["quantile_levels"])
    assert {"kpis", "monthly", "departements", "surface_buckets", "season", "distribution"} <= set(
        stats["overview"]
    )
    json.dumps(stats)  # sérialisable


def test_build_stats_fails_clearly_without_sales():
    df = make_df(10)
    df["type_local"] = "Terrain"
    with pytest.raises(RuntimeError):
        build_stats(df, CFG)


@pytest.fixture()
def client(tmp_path, monkeypatch):
    stats_file = tmp_path / "stats.json"
    stats_file.write_text(json.dumps(build_stats(make_df(), CFG)), encoding="utf-8")
    monkeypatch.setenv("STATS_PATH", str(stats_file))
    from src.api.main import app

    return TestClient(app)


def test_stats_routes(client):
    assert client.get("/stats/meta").json()["types"] == ["Maison", "Appartement"]
    assert "kpis" in client.get("/stats/overview").json()
    listing = client.get("/stats/sectors").json()
    assert listing and "hist" not in next(iter(listing[0]["types"].values()))  # version compacte
    cp = listing[0]["cp"]
    detail = client.get(f"/stats/sector/{cp}").json()
    assert detail["cp"] == cp
    assert client.get("/stats/sector/00000").status_code == 404


def test_stats_unavailable_returns_503(tmp_path, monkeypatch):
    monkeypatch.setenv("STATS_PATH", str(tmp_path / "absent.json"))
    from src.api.main import app

    assert TestClient(app).get("/stats/meta").status_code == 503


def test_sectors_have_position_and_departements_have_evolution():
    stats = build_stats(make_df(), CFG)
    for entry in stats["sectors"].values():
        assert 48.5 < entry["lat"] < 49.2 and 2.0 < entry["lon"] < 2.6
    for row in stats["overview"]["departements"]:
        assert set(row["evo"]) == {"all", "Maison", "Appartement"}
        assert row["all"]["n"] == row["n"]


def test_sector_without_coordinates_is_still_published():
    df = make_df().drop(columns=["latitude", "longitude"])
    stats = build_stats(df, CFG)
    assert stats["sectors"] and all("lat" not in e for e in stats["sectors"].values())
