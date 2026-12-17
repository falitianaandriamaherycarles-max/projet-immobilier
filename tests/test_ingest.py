import pandas as pd
import pytest
import yaml

from src.data import ingest
from src.data.geo import (
    DEPARTEMENTS_DVF,
    departement_from_code_postal,
    normalize_code_postal,
    normalize_departement,
)
from src.data.preprocess import main as preprocess_main

PP = {
    "types_locaux_valides": ["Maison", "Appartement"],
    "nature_mutation_valide": "Vente",
    "prix_min": 10000,
    "prix_max": 3000000,
    "surface_min": 9,
    "surface_max": 500,
    "prix_m2_min": 500,
    "prix_m2_max": 20000,
}
COLUMNS = ["date_mutation", "nature_mutation", "valeur_fonciere", "code_postal", "code_departement",
           "type_local", "surface_reelle_bati"]  # fmt: skip


def test_departements_list_matches_dvf_coverage():
    assert len(DEPARTEMENTS_DVF) == 97
    assert len(set(DEPARTEMENTS_DVF)) == 97
    assert not {"57", "67", "68", "976", "20"} & set(DEPARTEMENTS_DVF)
    assert {"2A", "2B", "971", "974", "01", "95"} <= set(DEPARTEMENTS_DVF)


@pytest.mark.parametrize(
    "cp, dept",
    [("75015", "75"), ("01000", "01"), ("20090", "2A"), ("20000", "2A"), ("20200", "2B"), ("20600", "2B"),
     ("97100", "971"), ("97400", "974"), (7501, "07"), ("75015.0", "75")],
)  # fmt: skip
def test_departement_from_code_postal(cp, dept):
    assert departement_from_code_postal(cp) == dept


def test_normalizers_keep_codes_as_text():
    assert list(normalize_departement(pd.Series([1, "2a", 75.0, "971", None]))[:4]) == [
        "01",
        "2A",
        "75",
        "971",
    ]
    assert pd.isna(normalize_departement(pd.Series([None])).iloc[0])
    assert list(normalize_code_postal(pd.Series([7501, 75015.0, "01000"]))) == ["07501", "75015", "01000"]


def test_resolve_years_and_departements():
    assert ingest.resolve_years([2023, 2024]) == [2023, 2024]
    assert ingest.resolve_years({"start": 2014, "end": 2016}) == [2014, 2015, 2016]
    assert ingest.resolve_years("2019-2021") == [2019, 2020, 2021]
    assert ingest.resolve_years(2024) == [2024]
    assert ingest.resolve_departements("all") == DEPARTEMENTS_DVF
    assert ingest.resolve_departements([1, "2a", "75", 971]) == ["01", "2A", "75", "971"]


def write_dept_csv(path, dept, rows):
    pd.DataFrame(
        [
            dict(date_mutation="2023-04-02", nature_mutation=nat, valeur_fonciere=value, code_postal=cp,
                 code_departement=dept, type_local=typ, surface_reelle_bati=surf, autre="x")
            for nat, value, cp, typ, surf in rows
        ]
    ).to_csv(path, index=False)  # fmt: skip


@pytest.fixture()
def cfg_file(tmp_path, monkeypatch):
    """Faux serveur DVF : 01 et 2A existent en 2023 ; 2024 n'existe pas."""
    files = {}
    for year, dept, rows in [
        (2023, "01", [("Vente", 200000, "01000", "Maison", 100), ("Échange", 200000, "01000", "Maison", 100),
                      ("Vente", 90000, "01000", None, 0)]),
        (2023, "2A", [("Vente", 150000, "20090", "Appartement", 50)]),
    ]:  # fmt: skip
        p = tmp_path / f"src_{year}_{dept}.csv"
        write_dept_csv(p, dept, rows)
        files[(year, dept)] = p

    monkeypatch.setattr(
        ingest, "fetch_departement_year", lambda base, year, dept, raw: files.get((year, dept))
    )
    cfg = {
        "data": {"base_url": "http://x", "years": {"start": 2023, "end": 2024}, "departements": ["01", "2A", "75"],
                 "raw_dir": str(tmp_path / "raw"), "processed_dir": str(tmp_path / "processed"),
                 "columns_keep": COLUMNS},
        "preprocess": PP,
    }  # fmt: skip
    path = tmp_path / "config.yaml"
    path.write_text(yaml.safe_dump(cfg), encoding="utf-8")
    return path


def test_ingest_streams_filters_and_keeps_codes_as_text(cfg_file, tmp_path):
    out = ingest.main(str(cfg_file))
    raw = pd.read_csv(out, dtype=str)
    assert list(raw.columns) == COLUMNS  # colonnes identiques pour tous les fichiers
    assert len(raw) == 2  # ni l'échange, ni la ligne sans type de bien
    assert set(raw["code_departement"]) == {"01", "2A"}  # « 01 » n'est pas devenu 1
    assert not list((tmp_path / "raw").glob("*.tmp"))


def test_ingest_fails_clearly_when_nothing_is_available(cfg_file, monkeypatch):
    monkeypatch.setattr(ingest, "fetch_departement_year", lambda *a: None)
    with pytest.raises(RuntimeError, match="Aucune vente"):
        ingest.main(str(cfg_file))


def test_preprocess_chunked_matches_and_keeps_text_codes(cfg_file, tmp_path, monkeypatch):
    ingest.main(str(cfg_file))
    from src.data import preprocess

    monkeypatch.setattr(preprocess, "CHUNK_ROWS", 1)  # force plusieurs morceaux
    out = preprocess_main(str(cfg_file))
    clean = pd.read_parquet(out)
    assert sorted(clean["code_departement"]) == ["01", "2A"]
    assert sorted(clean["code_postal"]) == ["01000", "20090"]
    assert len(clean) == 2
