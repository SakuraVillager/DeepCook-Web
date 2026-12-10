#!/usr/bin/env python3
"""Import the recipe image URL map into the community catalog_images table.

Reads the Web catalog (public/catalog/recipes.json + public/catalog/photos),
builds one row per cover/step image with an absolute CDN URL, sha256 and byte
size, and upserts into the SQLite table read by:
    GET /deepcook-api/v1/catalog/image-map

Self-contained inside the web repo. Idempotent. Use --dry-run to preview.
"""
import argparse
import hashlib
import json
import os
import sqlite3
import time
from pathlib import Path

DEFAULT_CATALOG = str(Path(__file__).resolve().parent.parent / "public" / "catalog")
DEFAULT_BASE = "https://deepcook.jijiz.cn/catalog/"
DEFAULT_DB = os.environ.get(
    "DEEPCOOK_DATABASE",
    str(Path(__file__).resolve().parent.parent / "server" / "community.sqlite3"),
)

CREATE = """
CREATE TABLE IF NOT EXISTS catalog_images (
    recipe_id TEXT NOT NULL, kind TEXT NOT NULL,
    step_order INTEGER NOT NULL, url TEXT NOT NULL,
    sha256 TEXT, bytes INTEGER, source_url TEXT, license TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(recipe_id, kind, step_order)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS catalog_images_sha ON catalog_images(sha256);
"""

UPSERT = """
INSERT INTO catalog_images
(recipe_id, kind, step_order, url, sha256, bytes, source_url, license, updated_at)
VALUES (?,?,?,?,?,?,?,?,?)
ON CONFLICT(recipe_id, kind, step_order) DO UPDATE SET
  url=excluded.url, sha256=excluded.sha256, bytes=excluded.bytes,
  source_url=excluded.source_url, license=excluded.license, updated_at=excluded.updated_at
"""


def sha256(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_sources(catalog):
    """Best-effort license/source index keyed by bundled relative path."""
    index = {}
    for name in ("photo_sources.json", "catalog_sources.json"):
        path = catalog / name
        if not path.is_file():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue

        def walk(node):
            if isinstance(node, dict):
                bundled = node.get("bundled") or node.get("image")
                if isinstance(bundled, str):
                    index.setdefault(
                        bundled,
                        (node.get("source") or node.get("url"), node.get("license")),
                    )
                for value in node.values():
                    walk(value)
            elif isinstance(node, list):
                for value in node:
                    walk(value)

        walk(data)
    return index


def build_records(catalog, base):
    catalog = Path(catalog)
    recipes = json.loads((catalog / "recipes.json").read_text(encoding="utf-8"))
    base = base if base.endswith("/") else base + "/"
    sources = load_sources(catalog)
    now = int(time.time() * 1000)

    refs, missing = [], []
    for r in recipes:
        rid = r["id"]
        cover = r.get("cover")
        if cover:
            refs.append((rid, "cover", -1, base + cover, cover))
        for s in r["steps"]:
            img = s.get("image")
            if img:
                refs.append((rid, "step", int(s["order"]), base + img, img))

    records = []
    for rid, kind, order, url, rel in refs:
        path = catalog / rel
        if path.is_file():
            src_url, lic = sources.get(rel, (None, None))
            records.append((rid, kind, order, url, sha256(path), path.stat().st_size, src_url, lic, now))
        else:
            missing.append(rel)
            records.append((rid, kind, order, url, None, None, None, None, now))
    return len(recipes), records, missing


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--catalog", default=DEFAULT_CATALOG, help="Web public/catalog directory")
    ap.add_argument("--base", default=DEFAULT_BASE, help="CDN base URL, e.g. https://host/catalog/")
    ap.add_argument("--db", default=DEFAULT_DB)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--sql", metavar="FILE", help="Write an idempotent SQL script instead of touching a db")
    args = ap.parse_args()

    count, records, missing = build_records(args.catalog, args.base)
    unique = len({rec[3] for rec in records})
    print(f"recipes={count} refs={len(records)} unique_urls={unique} missing_files={len(missing)}")
    if missing[:5]:
        print("missing sample:", missing[:5])

    if args.sql:
        lines = [CREATE.strip(), "BEGIN;"]
        for rec in records:
            vals = ",".join("NULL" if v is None else (str(v) if isinstance(v, int) else "'" + str(v).replace("'", "''") + "'") for v in rec)
            lines.append(f"INSERT INTO catalog_images VALUES({vals}) ON CONFLICT(recipe_id,kind,step_order) DO UPDATE SET url=excluded.url,sha256=excluded.sha256,bytes=excluded.bytes,source_url=excluded.source_url,license=excluded.license,updated_at=excluded.updated_at;")
        lines.append("COMMIT;")
        Path(args.sql).write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"wrote SQL -> {args.sql}")
        return

    if args.dry_run:
        print("DRY RUN, no database write.")
        return

    db = sqlite3.connect(args.db)
    db.executescript(CREATE)
    db.executemany(UPSERT, records)
    db.commit()
    db.close()
    print(f"wrote {len(records)} rows to {args.db}")


if __name__ == "__main__":
    main()
