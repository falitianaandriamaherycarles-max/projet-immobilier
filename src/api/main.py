from __future__ import annotations

import logging
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles

from src.api.chat import router as chat_router
from src.api.model_loader import MODEL_VERSION, get_predictor
from src.api.schemas import HealthResponse, PredictionRequest, PredictionResponse
from src.api.stats import router as stats_router

logging.basicConfig(
    level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s"
)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="API Prédiction Prix Immobilier",
    description="Prédit le prix d'un bien à partir de ses caractéristiques (données DVF).",
    version="1.0.0",
)

app.add_middleware(
    GZipMiddleware, minimum_size=1000
)  # /stats/sectors pèse plusieurs Mo sur toute la France
app.include_router(stats_router)
app.include_router(chat_router)

TYPES_VALIDES = {"Maison", "Appartement"}
FRONTEND_DIR = Path(os.getenv("FRONTEND_DIR", "frontend"))


@app.get("/health", response_model=HealthResponse, tags=["monitoring"])
def health() -> HealthResponse:
    try:
        get_predictor()
        loaded = True
    except Exception as exc:  # modèle absent / non entraîné
        logger.error("Modèle non chargé : %s", exc)
        loaded = False
    return HealthResponse(status="ok" if loaded else "degraded", model_loaded=loaded)


@app.post("/predict", response_model=PredictionResponse, tags=["prediction"])
def predict(req: PredictionRequest) -> PredictionResponse:
    if req.type_local not in TYPES_VALIDES:
        raise HTTPException(
            status_code=422, detail=f"type_local doit être parmi {TYPES_VALIDES}"
        )

    try:
        predictor = get_predictor()
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Modèle indisponible, avez-vous lancé l'entraînement ? ({exc})",
        )

    prix = predictor.predict(
        surface_reelle_bati=req.surface_reelle_bati,
        type_local=req.type_local,
        code_postal=req.code_postal,
        nombre_pieces_principales=req.nombre_pieces_principales,
        surface_terrain=req.surface_terrain,
    )
    return PredictionResponse(prix_estime=round(prix, 2), model_version=MODEL_VERSION)


@app.get("/", include_in_schema=False)
def root():
    if FRONTEND_DIR.is_dir():
        return RedirectResponse(url="/app/")
    return {
        "message": "API Prédiction Prix Immobilier — voir /docs pour la documentation interactive"
    }


# Interface web (fichiers statiques). Montée en dernier : les routes de l'API ont la priorité.
if FRONTEND_DIR.is_dir():
    app.mount("/app", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
