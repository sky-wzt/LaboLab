"""AES-256-GCM local credential vault (ported from garmin-icu-dashboard vault.ts).

Stores a 32-byte random master key in `<labolab_data>/.master.key`
and encrypts/decrypts JSON credential payloads using AES-256-GCM.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives.ciphers.aead import AESGCM


class LocalVault:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = data_dir
        self.key_file = data_dir / ".master.key"

    def _get_master_key(self) -> bytes:
        env_secret = os.environ.get("LABOLAB_VAULT_SECRET")
        if env_secret:
            return hashlib.sha256(env_secret.encode("utf-8")).digest()

        self.data_dir.mkdir(parents=True, exist_ok=True)
        if self.key_file.exists():
            hex_str = self.key_file.read_text(encoding="utf-8").strip()
            if len(hex_str) == 64:
                return bytes.fromhex(hex_str)

        key = os.urandom(32)
        self.key_file.write_text(key.hex(), encoding="utf-8")
        try:
            os.chmod(self.key_file, 0o600)
        except OSError:
            pass
        return key

    def encrypt_json(self, payload: Any) -> str:
        key = self._get_master_key()
        iv = os.urandom(12)
        aesgcm = AESGCM(key)
        plaintext = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        ct_and_tag = aesgcm.encrypt(iv, plaintext, None)
        return base64.b64encode(iv + ct_and_tag).decode("ascii")

    def decrypt_json(self, ciphertext_b64: str) -> Any | None:
        if not ciphertext_b64:
            return None
        try:
            key = self._get_master_key()
            raw = base64.b64decode(ciphertext_b64)
            if len(raw) < 28:
                return None
            iv, ct_and_tag = raw[:12], raw[12:]
            aesgcm = AESGCM(key)
            plaintext = aesgcm.decrypt(iv, ct_and_tag, None)
            return json.loads(plaintext.decode("utf-8"))
        except Exception:
            return None
