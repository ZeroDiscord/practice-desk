"""Stable export for integration tooling and CI."""

import json
import sys

from .api import app

sys.stdout.write(json.dumps(app.openapi(), indent=2, sort_keys=True, ensure_ascii=False) + "\n")
