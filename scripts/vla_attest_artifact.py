#!/usr/bin/env python3
"""Print the SHA-256 of a local VLA checkpoint so a School Administrator can paste it into AI Models → Validate.
Read-only: opens the file, hashes it, prints the digest. It does not load the model, contact any network, or touch a robot."""
import hashlib, sys
from pathlib import Path

def main() -> int:
    if len(sys.argv) != 2 or not Path(sys.argv[1]).is_file():
        print("usage: vla_attest_artifact.py <path-to-model.safetensors>", file=sys.stderr); return 2
    h = hashlib.sha256()
    with open(sys.argv[1], "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    print(h.hexdigest()); return 0

if __name__ == "__main__":
    raise SystemExit(main())
