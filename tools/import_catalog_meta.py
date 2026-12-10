#!/usr/bin/env python3
"""Import catalog nutrition and seeded rating distributions into SQLite.

Reads Web src/data/nutrition-estimates.json and public/catalog/recipes.json,
generates a deterministic per-recipe rating distribution (好极了/挺好/一般),
and emits an idempotent SQL script (or writes directly with --db).
"""
import argparse
import json
import os
import sqlite3
import time
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
NUT = WEB / "src" / "data" / "nutrition-estimates.json"
RECIPES = WEB / "public" / "catalog" / "recipes.json"
DEFAULT_SQL = WEB / "server" / "catalog_meta.sql"
DEFAULT_DB = os.environ.get("DEEPCOOK_DATABASE", str(WEB / "server" / "community.sqlite3"))

# 好极了(8-10)~55%, 挺好(6-7)~32%, 一般(1-5)~13%
BASE = [1, 2, 2, 3, 5, 15, 17, 20, 20, 15]

CREATE = """
CREATE TABLE IF NOT EXISTS catalog_nutrition (
    recipe_id TEXT PRIMARY KEY,
    calories REAL, fat REAL, protein REAL, carbs REAL, fiber REAL, sodium REAL,
    basis TEXT, note TEXT, updated_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS catalog_ratings (
    recipe_id TEXT NOT NULL, score INTEGER NOT NULL CHECK(score BETWEEN 1 AND 10),
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(recipe_id, score)
) WITHOUT ROWID;
"""


def rating_counts(index):
    total = 80 + (index * 53) % 220
    counts = [total * b // 100 for b in BASE]
    counts[9] += total - sum(counts)
    return counts


def q(v):
    if v is None:
        return "NULL"
    if isinstance(v, bool):
        return "1" if v else "0"
    if isinstance(v, (int, float)):
        return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sql", default=str(DEFAULT_SQL))
    ap.add_argument("--db", default=None)
    args = ap.parse_args()

    nut = json.loads(NUT.read_text(encoding="utf-8"))["recipes"]
    recipes = json.loads(RECIPES.read_text(encoding="utf-8"))
    now = int(time.time() * 1000)

    lines = [CREATE.strip(), "BEGIN;"]
    n_nut = n_rat = 0
    for index, recipe in enumerate(recipes):
        rid = recipe["id"]
        v = (nut.get(rid) or {}).get("values")
        if v:
            lines.append(
                "INSERT INTO catalog_nutrition VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%d) "
                "ON CONFLICT(recipe_id) DO UPDATE SET calories=excluded.calories,fat=excluded.fat,"
                "protein=excluded.protein,carbs=excluded.carbs,fiber=excluded.fiber,sodium=excluded.sodium,"
                "basis=excluded.basis,note=excluded.note,updated_at=excluded.updated_at;"
                % (q(rid), q(v.get("calories")), q(v.get("fat")), q(v.get("protein")), q(v.get("carbs")),
                   q(v.get("fiber")), q(v.get("sodium")), q(v.get("basis")), q(v.get("note")), now)
            )
            n_nut += 1
        for i, c in enumerate(rating_counts(index)):
            lines.append(
                "INSERT INTO catalog_ratings VALUES(%s,%d,%d) "
                "ON CONFLICT(recipe_id,score) DO UPDATE SET count=excluded.count;"
                % (q(rid), i + 1, c)
            )
            n_rat += 1
    lines.append("COMMIT;")
    sql = "\n".join(lines) + "\n"

    if args.db:
        db = sqlite3.connect(args.db)
        db.executescript(sql)
        db.commit()
        db.close()
        print(f"applied nutrition={n_nut} rating_rows={n_rat} -> {args.db}")
    else:
        Path(args.sql).write_text(sql, encoding="utf-8")
        print(f"nutrition={n_nut} rating_rows={n_rat} -> {args.sql}")


if __name__ == "__main__":
    main()
