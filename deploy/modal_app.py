import os

import modal

APP_NAME = "projet-immobilier-api"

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
        "httpx>=0.27.0",  # assistant : appels à l'API Claude (mode IA, facultatif)
    )
    .env(
        {
            "MODEL_PATH": "/root/models/model.pkl",
            "PREPROCESSOR_PATH": "/root/models/preprocessor.pkl",
            "MODEL_VERSION": "modal",
            "FRONTEND_DIR": "/root/frontend",
            "STATS_PATH": "/root/data/stats/stats.json",
        }
    )
    .add_local_python_source("src")
    .add_local_dir("configs", remote_path="/root/configs")
    .add_local_dir("models", remote_path="/root/models")
    .add_local_dir("frontend", remote_path="/root/frontend")
    .add_local_dir("data/stats", remote_path="/root/data/stats")
)

app = modal.App(APP_NAME, image=image)


# Assistant en « mode IA » (facultatif). Sans cela, il fonctionne en mode « règles » : gratuit, sans clé.
#   Offre gratuite (Groq, Gemini...) : modal secret create chat-llm CHAT_API_KEY=...   puis  USE_AI_CHAT=1 modal deploy ...
#   Claude (payant)                  : modal secret create anthropic-api ANTHROPIC_API_KEY=...  puis  USE_CLAUDE_CHAT=1 modal deploy ...
SECRETS = []
if os.environ.get("USE_AI_CHAT") == "1":
    SECRETS.append(modal.Secret.from_name("chat-llm"))
if os.environ.get("USE_CLAUDE_CHAT") == "1":
    SECRETS.append(modal.Secret.from_name("anthropic-api"))


@app.function(min_containers=0, scaledown_window=300, secrets=SECRETS)
@modal.asgi_app()
def fastapi_app():
    from src.api.main import app as api

    return api
