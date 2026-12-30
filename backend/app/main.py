from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import APP_VERSION, get_frontend_dist_dir
from app.db.seeds import seed_builtin_workouts
from app.deps import get_db
from app.engine.watchdog_svc import InboxWatcher
from app.routers import activities, analytics, calendar, fitness, garage, geo, integrations, overview, settings, toolbox

logging.basicConfig(level=logging.INFO, format="[%(asctime)s] %(levelname)s %(name)s: %(message)s")

_watcher: InboxWatcher | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _watcher
    db = get_db()
    db.init_schema()
    seed_builtin_workouts(db)
    _watcher = InboxWatcher(db)
    _watcher.start()
    yield
    if _watcher:
        _watcher.stop()
        _watcher = None


def create_app() -> FastAPI:
    app = FastAPI(title="Labolab", version=APP_VERSION, lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(overview.router)
    app.include_router(activities.router)
    app.include_router(calendar.router)
    app.include_router(fitness.router)
    app.include_router(analytics.router)
    app.include_router(geo.router)
    app.include_router(garage.router)
    app.include_router(toolbox.router)
    app.include_router(integrations.router)
    app.include_router(settings.router)

    @app.get("/api/health")
    def health():
        return {"status": "ok", "version": APP_VERSION}

    # Mount built React SPA if available (production web & Windows desktop exe)
    dist_dir = get_frontend_dist_dir()
    if dist_dir and (dist_dir / "index.html").exists():
        assets_dir = dist_dir / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        def serve_spa(full_path: str):
            candidate = dist_dir / full_path
            if full_path and candidate.exists() and candidate.is_file():
                return FileResponse(str(candidate))
            return FileResponse(str(dist_dir / "index.html"))

    return app


app = create_app()
