"""Windows Desktop System Tray Launcher for Labolab.

Runs the FastAPI + React SPA server on http://127.0.0.1:8765,
auto-opens the user's default browser (Chrome/Edge natively supports Web Bluetooth on localhost),
and provides a clean system tray icon with quick actions.
"""
from __future__ import annotations

import os
import socket
import subprocess
import sys
import threading
import time
import webbrowser

import uvicorn
from PIL import Image, ImageDraw

from app.config import APP_VERSION, DEFAULT_HOST, DEFAULT_PORT, get_data_dir


def _find_available_port(host: str, preferred: int) -> int:
    for port in (preferred, preferred + 1, preferred + 2, 0):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind((host, port))
                return s.getsockname()[1]
            except OSError:
                continue
    return preferred


def _create_tray_icon_image() -> Image.Image:
    size = 64
    img = Image.new("RGBA", (size, size), (9, 11, 16, 255))
    draw = ImageDraw.Draw(img)
    # Outer cyan ring
    draw.ellipse((4, 4, size - 4, size - 4), outline=(34, 211, 238, 255), width=4)
    # Stylized pulse / mountain waveform inside
    pts = [(12, 42), (22, 42), (28, 22), (35, 44), (42, 28), (52, 28)]
    draw.line(pts, fill=(16, 185, 129, 255), width=4)
    return img


def _open_folder(path_str: str) -> None:
    os.makedirs(path_str, exist_ok=True)
    if sys.platform == "win32":
        os.startfile(path_str)  # type: ignore[attr-defined]
    else:
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", path_str])


def run_desktop_app() -> None:
    # Ensure stdout/stderr exist when running as a windowless Windows executable (console=False)
    data_dir = get_data_dir()
    if sys.stdout is None or sys.stderr is None:
        log_file = open(data_dir / "labolab.log", "a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = log_file  # type: ignore[assignment]
        if sys.stderr is None:
            sys.stderr = log_file  # type: ignore[assignment]

    host = DEFAULT_HOST
    port = _find_available_port(host, DEFAULT_PORT)
    url = f"http://{host}:{port}"

    from app.main import app as fastapi_app

    config = uvicorn.Config(fastapi_app, host=host, port=port, log_config=None)
    server = uvicorn.Server(config)

    server_thread = threading.Thread(target=server.run, daemon=True)
    server_thread.start()

    # Wait briefly for server to listen then open browser
    def _open_when_ready() -> None:
        if os.environ.get("LABOLAB_NO_BROWSER") == "1":
            return
        for _ in range(40):
            try:
                with socket.create_connection((host, port), timeout=0.25):
                    webbrowser.open(url)
                    return
            except OSError:
                time.sleep(0.15)
        webbrowser.open(url)

    threading.Thread(target=_open_when_ready, daemon=True).start()

    try:
        import pystray

        def on_open(icon, item):
            webbrowser.open(url)

        def on_open_data(icon, item):
            _open_folder(str(get_data_dir()))

        def on_open_inbox(icon, item):
            _open_folder(str(get_data_dir() / "inbox"))

        def on_quit(icon, item):
            server.should_exit = True
            icon.stop()

        menu = pystray.Menu(
            pystray.MenuItem(f"打开 Labolab ({url})", on_open, default=True),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("打开数据目录 (labolab_data)", on_open_data),
            pystray.MenuItem("打开自动导入目录 (inbox)", on_open_inbox),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("退出 Labolab", on_quit),
        )
        tray = pystray.Icon(
            "Labolab",
            _create_tray_icon_image(),
            f"Labolab v{APP_VERSION} ({url})",
            menu,
        )
        tray.run()
    except Exception:
        # Fallback: keep running until interrupted
        server_thread.join()


if __name__ == "__main__":
    run_desktop_app()
