"""Explicit one-time provisioning. No downloads inside workers."""

import os
from functools import lru_cache


def load_reader(download=False):
    import easyocr
    import torch

    torch.set_num_threads(1)
    return easyocr.Reader(
        ["hi", "en"],
        gpu=False,
        verbose=False,
        model_storage_directory=os.getenv("OCR_MODELS", "/home/desk/models"),
        download_enabled=download,
    )


@lru_cache(maxsize=1)
def reader():
    try:
        return load_reader()
    except (ImportError, OSError, RuntimeError, ValueError, AssertionError, EOFError):
        return None


if __name__ == "__main__":
    load_reader(download=True)
    print("Offline Hindi and English OCR models installed")
