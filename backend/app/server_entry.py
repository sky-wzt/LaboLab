"""Headless FastAPI server entry point spawned by the Electron desktop shell."""
from __future__ import annotations

import os
import sys

import uvicorn

from app.config import DEFAULT_HOST, DEFAULT_PORT, get_data_dir


def main() -> None:
    data_dir = get_data_dir()
    if sys.stdout is None or sys.stderr is None:
        log_file = open(data_dir / "labolab-server.log", "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = log_file  # type: ignore[assignment]
        if sys.stderr is None:
            sys.stderr = log_file  # type: ignore[assignment]

    host = os.environ.get("LABOLAB_HOST", DEFAULT_HOST)
    port = int(os.environ.get("LABOLAB_PORT", str(DEFAULT_PORT)))

    from app.main import app as fastapi_app

    config = uvicorn.Config(fastapi_app, host=host, port=port, log_config=None)
    server = uvicorn.Server(config)
    server.run()


if __name__ == "__main__":
    main()
