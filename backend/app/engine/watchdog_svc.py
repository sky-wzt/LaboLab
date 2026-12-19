"""Background Watchdog observer for `labolab_data/inbox/`."""
from __future__ import annotations

import logging
import threading
import time
from pathlib import Path

from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer

from app.db.database import Database
from app.engine.ingest import ingest_file

logger = logging.getLogger("labolab.watchdog")
SUPPORTED_EXTS = {".fit", ".gpx"}


class _InboxHandler(FileSystemEventHandler):
    def __init__(self, db: Database) -> None:
        self.db = db

    def on_created(self, event) -> None:
        if event.is_directory:
            return
        path = Path(event.src_path)
        if path.suffix.lower() not in SUPPORTED_EXTS:
            return
        threading.Thread(target=self._process_delayed, args=(path,), daemon=True).start()

    def _process_delayed(self, path: Path) -> None:
        # Wait briefly for file copy to flush
        time.sleep(1.5)
        if not path.exists():
            return
        try:
            res = ingest_file(self.db, path)
            logger.info("Watchdog ingested %s -> %s", path.name, res)
            if res.get("status") in ("ingested", "duplicate"):
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass
        except Exception as exc:
            logger.warning("Watchdog failed for %s: %s", path.name, exc)


class InboxWatcher:
    def __init__(self, db: Database) -> None:
        self.db = db
        self._observer: Observer | None = None

    def start(self) -> None:
        inbox = self.db.paths.inbox_dir
        inbox.mkdir(parents=True, exist_ok=True)
        # Process any files already sitting in inbox on startup
        for p in sorted(inbox.iterdir()):
            if p.is_file() and p.suffix.lower() in SUPPORTED_EXTS:
                try:
                    res = ingest_file(self.db, p)
                    if res.get("status") in ("ingested", "duplicate"):
                        p.unlink(missing_ok=True)
                except Exception as exc:
                    logger.warning("Startup inbox ingest failed for %s: %s", p.name, exc)

        handler = _InboxHandler(self.db)
        obs = Observer()
        obs.schedule(handler, str(inbox), recursive=False)
        obs.daemon = True
        obs.start()
        self._observer = obs

    def stop(self) -> None:
        if self._observer:
            self._observer.stop()
            self._observer.join(timeout=3.0)
            self._observer = None
