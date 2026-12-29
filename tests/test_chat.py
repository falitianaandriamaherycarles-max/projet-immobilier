import json

import httpx
import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from src.analytics.build_stats import build_stats
from src.api import chat
from src.api.chat import find_dept, fmt_eur, parse_numbers
from tests.test_stats import CFG, make_df


def multi_dept_df() -> pd.DataFrame:
    """Trois départements avec des prix et des volumes différents."""
    rng = np.random.default_rng(1)
    frames = []
    for cp, dept, nom, price, n, lat, lon in [
        ("75015", "75", "Paris 15e", 10500, 400, 48.84, 2.30),
        ("69003", "69", "Lyon 3e", 5200, 300, 45.76, 4.85),
        ("69100", "69", "Villeurbanne", 4300, 250, 45.77, 4.88),
        ("13001", "13", "Marseille 1er", 3600, 150, 43.30, 5.38),
        ("2A004", "2A", "Ajaccio", 4100, 80, 41.92, 8.74),
    ]:
        df = make_df(n, seed=hash(cp) % 1000)
        df["code_postal"], df["code_departement"], df["nom_commune"] = cp, dept, nom
        df["code_commune"] = cp
        df["prix_m2"] = rng.normal(price, price * 0.1, n).clip(600, 19000)
        df["valeur_fonciere"] = (df["prix_m2"] * df["surface_reelle_bati"]).round()
        df["latitude"], df["longitude"] = lat, lon
        frames.append(df)
    return pd.concat(frames, ignore_index=True)


@pytest.fixture()
def stats_file(tmp_path, monkeypatch):
    stats = build_stats(multi_dept_df(), CFG)
    path = tmp_path / "stats.json"
    path.write_text(json.dumps(stats), encoding="utf-8")
    monkeypatch.setenv("STATS_PATH", str(path))
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("CHAT_API_KEY", raising=False)
    chat._INDEX = None
    chat._model_estimate.cache_clear()
    chat._hits.clear()
    return path


@pytest.fixture()
def client(stats_file):
    from src.api.main import app

    return TestClient(app)


def test_parse_numbers():
    assert parse_numbers("Où acheter avec 250 000 € ?")["budget"] == 250_000
    assert parse_numbers("j'ai 300k pour une maison")["budget"] == 300_000
    assert parse_numbers("budget 1,2 M")["budget"] == 1_200_000
    assert parse_numbers("1.250.000 euros")["budget"] == 1_250_000
    out = parse_numbers("appartement 60 m² 3 pièces")
    assert out["surface"] == 60 and out["pieces"] == 3 and out["type"] == "Appartement"
    assert "budget" not in out  # 60 m² n'est pas un budget
    assert parse_numbers("une maison")["type"] == "Maison"


def test_find_dept_names_codes_and_ambiguous_words():
    assert find_dept("dans le Rhône") == "69"
    assert find_dept("département 2A") == "2A"
    assert find_dept("à Paris") == "75"
    assert find_dept("quelque chose de pas cher") is None  # « cher » est aussi un département
    assert find_dept("dans le Cher") == "18"
    assert find_dept("en Haute-Corse") == "2B"


def test_budget_question_returns_affordable_sectors_sorted_by_sales(stats_file):
    out = chat.respond_rules("Où acheter un appartement de 50 m² avec 250 000 € ?", {})
    assert out["mode"] == "rules" and out["items"]
    prices = [i["price"] for i in out["items"]]
    assert all(p <= 250_000 for p in prices)
    ventes = [i["n"] for i in out["items"]]
    assert ventes == sorted(ventes, reverse=True)
    assert "75015" not in {i["cp"] for i in out["items"]}  # Paris dépasse le budget
    assert out["slots"]["budget"] == 250_000


def test_follow_up_keeps_context_and_department_filter(stats_file):
    first = chat.respond_rules("Où acheter avec 400 000 € ?", {})
    second = chat.respond_rules("et dans le Rhône ?", first["slots"])
    assert second["slots"]["budget"] == 400_000
    assert second["items"] and {i["dept"] for i in second["items"]} == {"69"}


def test_most_sold(stats_file):
    out = chat.respond_rules("Quels sont les secteurs les plus vendus ?", {})
    assert out["items"][0]["cp"] == "75015"  # 400 ventes, le plus actif


def test_estimate_without_model_falls_back_to_department_median(stats_file, monkeypatch):
    monkeypatch.setattr(chat, "_model_estimate", lambda *a, **k: None)
    out = chat.respond_rules("Où mon appartement de 60 m² est le plus avantageux selon l'estimation ?", {})
    assert out["items"] and "médian du département" in out["answer"]
    gaps = [i["gap"] for i in out["items"]]
    assert gaps == sorted(gaps)  # du plus sous-estimé au moins sous-estimé
    # Villeurbanne (4 300 €/m²) est moins chère que la médiane du Rhône
    assert next(i for i in out["items"] if i["cp"] == "69100")["gap"] < 0


def test_estimate_uses_model_when_available(stats_file, monkeypatch):
    monkeypatch.setattr(chat, "_model_estimate", lambda t, s, p, cp: 400_000.0)
    out = chat.respond_rules("estimation pour un appartement de 50 m²", {})
    assert out["items"] and all(i["estimate"] == 400_000 for i in out["items"])
    assert "estimation du modèle" in out["answer"]


def test_yield_question_explains_missing_rents(stats_file):
    out = chat.respond_rules("Quel secteur a le meilleur rendement locatif ?", {})
    assert "loyers" in out["answer"]


def test_unknown_message_gives_help(stats_file):
    out = chat.respond_rules("blabla", {})
    assert not out["items"] and "Essayez" in out["answer"]


def test_chat_endpoint_validates_and_limits(client, monkeypatch):
    ok = client.post("/chat", json={"message": "Secteurs les plus vendus"})
    assert ok.status_code == 200 and ok.json()["items"]
    assert client.post("/chat", json={"message": "x" * 501}).status_code == 422
    assert client.post("/chat", json={"message": ""}).status_code == 422
    assert client.get("/chat/status").json() == {"mode": "rules"}
    monkeypatch.setattr(chat, "RATE_PER_MIN", 2)
    chat._hits.clear()
    codes = [client.post("/chat", json={"message": "bonjour"}).status_code for _ in range(3)]
    assert codes == [200, 200, 429]


def test_chat_endpoint_503_without_stats(tmp_path, monkeypatch):
    monkeypatch.setenv("STATS_PATH", str(tmp_path / "absent.json"))
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    from src.api.main import app

    assert TestClient(app).post("/chat", json={"message": "bonjour"}).status_code == 503


def llm_transport(calls: list):
    """Faux serveur Anthropic : demande un outil, puis conclut avec les résultats reçus."""

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append(body)
        assert request.headers["x-api-key"] == "test-key"
        if len(calls) == 1:
            return httpx.Response(
                200,
                json={
                    "stop_reason": "tool_use",
                    "content": [
                        {
                            "type": "tool_use",
                            "id": "t1",
                            "name": "affordable_sectors",
                            "input": {
                                "budget": 250000,
                                "surface": 50,
                                "type": "Appartement",
                                "dept": "Rhône",
                            },
                        }
                    ],
                },
            )
        result = json.loads(body["messages"][-1]["content"][0]["content"])
        assert result["items"] and {i["dept"] for i in result["items"]} == {"69"}
        return httpx.Response(
            200,
            json={
                "stop_reason": "end_turn",
                "content": [{"type": "text", "text": "Voici des secteurs du Rhône."}],
            },
        )

    return httpx.MockTransport(handler)


def test_llm_mode_runs_tools_over_real_stats(stats_file, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    calls: list = []
    out = chat.respond_llm("Où acheter dans le Rhône ?", [], transport=llm_transport(calls))
    assert out["mode"] == "llm" and out["answer"] == "Voici des secteurs du Rhône."
    assert out["items"] and len(calls) == 2
    assert calls[0]["system"].startswith("Tu es l'assistant")


def openai_transport(calls: list, arguments_as_string: bool = True):
    """Faux serveur compatible OpenAI : demande un outil, puis conclut."""

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        calls.append((str(request.url), request.headers["authorization"], body))
        if len(calls) == 1:
            args = {"budget": 250000, "surface": 50, "type": "Appartement", "dept": "69"}
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "content": None,
                                "tool_calls": [
                                    {
                                        "id": "c1",
                                        "type": "function",
                                        "function": {
                                            "name": "affordable_sectors",
                                            "arguments": json.dumps(args) if arguments_as_string else args,
                                        },
                                    }
                                ],
                            }
                        }
                    ]
                },
            )
        tool_msg = body["messages"][-1]
        assert tool_msg["role"] == "tool" and tool_msg["tool_call_id"] == "c1"
        assert json.loads(tool_msg["content"])["items"]
        return httpx.Response(
            200, json={"choices": [{"message": {"content": "Voici des secteurs du Rhône."}}]}
        )

    return httpx.MockTransport(handler)


@pytest.mark.parametrize("as_string", [True, False])
def test_openai_compatible_mode_for_free_providers(stats_file, monkeypatch, as_string):
    monkeypatch.setenv("CHAT_API_KEY", "free-key")
    monkeypatch.setenv("CHAT_API_URL", "https://exemple.test/v1/")
    monkeypatch.setenv("CHAT_MODEL", "un-modele")
    calls: list = []
    out = chat.respond_llm("Où acheter dans le Rhône ?", [], transport=openai_transport(calls, as_string))
    assert out["mode"] == "llm" and out["answer"] == "Voici des secteurs du Rhône." and out["items"]
    url, auth, body = calls[0]
    assert url == "https://exemple.test/v1/chat/completions" and auth == "Bearer free-key"
    assert body["model"] == "un-modele" and body["messages"][0]["role"] == "system"
    assert body["tools"][0]["type"] == "function"
    assert chat.llm_provider() == "openai"


def test_openai_mode_wins_over_anthropic_and_rate_limit_falls_back(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "a")
    monkeypatch.setenv("CHAT_API_KEY", "b")
    assert chat.llm_provider() == "openai"
    assert client.get("/chat/status").json() == {"mode": "llm"}

    def too_many(*a, **k):
        raise httpx.HTTPStatusError(
            "429", request=httpx.Request("POST", "https://x"), response=httpx.Response(429)
        )

    monkeypatch.setattr(chat, "respond_llm", too_many)  # quota gratuit épuisé
    r = client.post("/chat", json={"message": "Secteurs les plus vendus"})
    assert r.status_code == 200 and r.json()["mode"] == "rules"


def test_llm_failure_falls_back_to_rules(client, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")

    def boom(*a, **k):
        raise httpx.ConnectError("réseau coupé")

    monkeypatch.setattr(chat, "respond_llm", boom)
    r = client.post("/chat", json={"message": "Secteurs les plus vendus"})
    assert r.status_code == 200 and r.json()["mode"] == "rules"


def test_llm_daily_cap(monkeypatch):
    monkeypatch.setenv("CHAT_DAILY_LIMIT", "2")
    chat._llm_day.update(day="", n=0)
    assert [chat.llm_budget_left() for _ in range(3)] == [True, True, False]


def test_fmt_eur():
    assert fmt_eur(250000) == "250\u00a0000\u00a0€"


def test_suggested_question_avantageux_triggers_estimate(stats_file, monkeypatch):
    monkeypatch.setattr(chat, "_model_estimate", lambda *a, **k: None)
    out = chat.respond_rules("Où mon appartement de 60 m² est le plus avantageux ?", {})
    assert out["items"] and out["items"][0]["gap"] is not None


def test_long_history_is_trimmed_not_rejected(client):
    long_answer = "x" * 5000
    history = [{"role": "assistant" if i % 2 else "user", "content": long_answer} for i in range(12)]
    r = client.post("/chat", json={"message": "secteurs les plus vendus", "history": history, "slots": {}})
    assert r.status_code == 200
    r = client.post("/chat", json={"message": "a" * 501, "history": [], "slots": {}})
    assert r.status_code == 422
