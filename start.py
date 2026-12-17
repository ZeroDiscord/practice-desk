"""Create local-only credentials once, then launch the backend."""

import os
import secrets
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

if not Path(".env").exists():
    with open(".env", "x", encoding="utf-8") as file:
        for key in ("POSTGRES_PASSWORD", "DEMO_PASSWORD"):
            print(f"{key}={secrets.token_hex(20)}", file=file)


def compose(*args):
    subprocess.run(["docker", "compose", *args], check=True)


if os.name == "nt":
    # BuildKit can reject OneDrive reparse points. Stage regular files outside the sync root.
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copytree(
            "backend",
            tmp,
            dirs_exist_ok=True,
            copy_function=shutil.copyfile,
            ignore=shutil.ignore_patterns(".venv", ".env", "__pycache__"),
        )
        subprocess.run(["docker", "build", "-t", "practice-desk:local", tmp], check=True)
else:
    compose("build", "api")
compose("up", "-d", "--no-build", *sys.argv[1:])
compose("run", "--rm", "--no-deps", "seed")
