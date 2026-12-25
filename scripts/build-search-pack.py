"""Regenerate after editing public product CSVs. Run with --check before publishing.
Only source CSVs listed by the search loader are included. Stock, CrossRef and
manufacturer supplements have separate update cycles and must stay live.
"""
import argparse
import base64
import csv
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import tempfile

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "assets/catalog-pack.json"
JS = ROOT / "data/ceranix-catalog.js"
MANIFEST = "product-manifest.csv"
PIN = re.compile(r"const PACK_SHA256 = '[0-9a-f]{64}';")


def sources():
    data = ROOT / "data"
    rows = csv.DictReader(io.StringIO((data / MANIFEST).read_text("utf-8-sig")))
    names = [MANIFEST, "fe-ranges.csv"]
    for row in rows:
        name = row["File"]
        if name == "products-csr.csv":  # Excluded by the public loader.
            continue
        if not re.fullmatch(r"products?-[A-Za-z0-9-]+\.csv", name) or name in names:
            raise ValueError(f"Unexpected product file: {name}")
        names.append(name)
    for name in names:
        path = data / name
        if path.is_symlink() or not path.is_file():
            raise ValueError(f"Not a public CSV: {name}")
    # Avoid universal newline or BOM conversion. Byte equality is checked below.
    return {name: (data / name).read_bytes().decode("utf-8") for name in names}


def replace(path, content):
    if path.exists() and path.read_bytes() == content:
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(content)
    tmp = Path(f.name)
    try:
        tmp.chmod(path.stat().st_mode & 0o777 if path.exists() else 0o644)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--check", action="store_true")
    args = cli.parse_args()
    files = sources()
    script = JS.read_bytes().decode("utf-8")
    if len(PIN.findall(script)) != 1:
        raise SystemExit("Catalog loader digest marker missing or duplicated.")
    if args.check:
        compressed = base64.b64decode(json.loads(PACK.read_bytes())["gzip"], validate=True)
    else:
        raw = json.dumps(files, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        compressed = gzip.compress(raw, compresslevel=9, mtime=0)
    pin = "const PACK_SHA256 = '" + hashlib.sha256(compressed).hexdigest() + "';"
    if json.loads(gzip.decompress(compressed)) != files or (args.check and pin not in script):
        raise SystemExit("Stale catalog pack. Run python3 scripts/build-search-pack.py")
    if not args.check:
        payload = json.dumps({"gzip": base64.b64encode(compressed).decode("ascii")})
        replace(PACK, (payload + "\n").encode("ascii"))
        replace(JS, PIN.sub(pin, script).encode("utf-8"))
    size = sum(len(s.encode("utf-8")) for s in files.values())
    print(f"{len(files)} public CSVs verified ({size} bytes); pack {PACK.stat().st_size} bytes.")


if __name__ == "__main__":
    main()
