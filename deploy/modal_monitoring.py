import modal

APP_NAME = "projet-immobilier-monitoring"

image = (
    modal.Image.debian_slim(python_version="3.11")
    .pip_install("fastapi>=0.111.0")
    .add_local_dir("reports", remote_path="/root/reports")
)

app = modal.App(APP_NAME, image=image)


@app.function(min_containers=0, scaledown_window=300)
@modal.asgi_app()
def web():
    from pathlib import Path

    from fastapi import FastAPI, HTTPException
    from fastapi.responses import FileResponse, RedirectResponse

    api = FastAPI(title="Monitoring Evidently", docs_url=None, redoc_url=None)
    reports = Path("/root/reports")

    @api.get("/")
    def root():
        return RedirectResponse("/drift_report.html")

    @api.get("/{name}")
    def report(name: str):
        path = reports / name
        if path.suffix not in {".html", ".json"} or not path.is_file() or path.parent != reports:
            raise HTTPException(status_code=404, detail="Rapport introuvable")
        return FileResponse(path)

    return api