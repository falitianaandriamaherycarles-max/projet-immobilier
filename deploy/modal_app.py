import os

import modal

APP_NAME = "projet-immobilier-api"

USE_AI_CHAT = os.environ.get("USE_AI_CHAT") == "1"
USE_CLAUDE_CHAT = os.environ.get("USE_CLAUDE_CHAT") == "1"

image = (
    modal.Image.debian_slim(python_version="3.11")
    .pip_install(
        "fastapi>=0.111.0",
        "pydantic>=2.12.0,<3",
        "pandas>=2.3.3,<3",
        "numpy>=2.3.2,<3",
        "scikit-learn>=1.8.0,<2",
        "pyarrow>=22.0.0",
        "joblib>=1.4.2",
        "pyyaml>=6.0.2",
        "httpx>=0.27.0",
    )
    .env(
        {
            "MODEL_PATH": "/root/models/model.pkl",
            "PREPROCESSOR_PATH": "/root/models/preprocessor.pkl",
            "MODEL_VERSION": "modal",
            "FRONTEND_DIR": "/root/frontend",
            "STATS_PATH": "/root/data/stats/stats.json",
            "USE_AI_CHAT": "1" if USE_AI_CHAT else "0",
            "USE_CLAUDE_CHAT": "1" if USE_CLAUDE_CHAT else "0",
        }
    )
    .add_local_python_source("src")
    .add_local_dir("configs", remote_path="/root/configs")
    .add_local_dir("models", remote_path="/root/models")
    .add_local_dir("frontend", remote_path="/root/frontend")
    .add_local_dir("data/stats", remote_path="/root/data/stats")
)

app = modal.App(APP_NAME, image=image)

SECRETS = []
if USE_AI_CHAT:
    SECRETS.append(modal.Secret.from_name("chat-llm"))
if USE_CLAUDE_CHAT:
    SECRETS.append(modal.Secret.from_name("anthropic-api"))


@app.function(min_containers=0, scaledown_window=300, secrets=SECRETS)
@modal.asgi_app()
def fastapi_app():
    from src.api.main import app as api

    return api
