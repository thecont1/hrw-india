#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Extract India's V-Dem scores into the lightweight JSON the timeline embeds.

    python3 build/vdem_extract.py

Reads src/data/V-Dem-CY-Core-v16.csv (the official Core v16 file, truncated to
India), keeps country_text_id == 'IND' for 2013-2025, and writes
src/data/vdemIndia.json. The extra lead-in year (2013) sits outside the
timeline's crop and is never plotted; it travels with the data so the extract
stays a faithful slice of the source.

Scales: the v2x* indices are already bounded [0, 1]. The two measurement-model
scales (Transparent & Predictable Enforcement, Social Group Equality) are taken
from their rescaled _osp variants (bounded 0-4) and divided by 4, so every lane
shares one vertical coordinate scale. Indices round to 3 decimals, the
normalized osp scores to 4.

The build (build.py) validates and embeds the JSON; this script only runs when
the source dataset changes.
"""
import csv
import io
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "src", "data", "V-Dem-CY-Core-v16.csv")
OUT = os.path.join(ROOT, "src", "data", "vdemIndia.json")

YEARS = list(range(2013, 2026))

MACRO = [
    ("liberalDemocracy", "v2x_libdem"),
    ("electoralDemocracy", "v2x_polyarchy"),
]
# lane key -> (variable, reader-facing label, normalized?)
LANES = [
    ("laws-parliament",      "v2xlg_legcon",        "Legislative Constraints",     False),
    ("investigations",       "v2cltrnslw_osp",      "Predictable Law Enforcement", True),
    ("courts",               "v2x_jucon",           "Judicial Constraints",        False),
    ("elections",            "v2xel_frefair",       "Clean Elections",             False),
    ("rights-groups",        "v2xcs_ccsi",          "Core Civil Society",          False),
    ("media-speech",         "v2x_freexp_altinf",   "Freedom of Expression",       False),
    ("religious-minorities", "v2clsocgrp_osp",      "Social Group Equality",       True),
]


def main():
    with io.open(SRC, encoding="utf-8") as f:
        rows = [r for r in csv.DictReader(f) if r.get("country_text_id") == "IND"]
    by_year = {int(r["year"]): r for r in rows}
    missing = [y for y in YEARS if y not in by_year]
    if missing:
        raise SystemExit("V-Dem source has no India rows for %s" % missing)

    def values(col, normalized):
        out = {}
        for y in YEARS:
            v = float(by_year[y][col])
            out[str(y)] = round(v / 4, 4) if normalized else round(v, 3)
        return out

    doc = {
        "meta": {
            "source": "V-Dem Dataset v16 (March 2026)",
            "country": "India",
            "coverage": [YEARS[0], YEARS[-1]],
            "note": "2026 scores release in March 2027",
        },
        "macro": {},
        "lanes": {},
    }
    for key, col in MACRO:
        doc["macro"][key] = {"id": col, "values": values(col, False)}
    for key, col, label, normalized in LANES:
        entry = {"id": col, "label": label}
        if normalized:
            entry["normalized"] = True
        entry["values"] = values(col, normalized)
        doc["lanes"][key] = entry

    text = json.dumps(doc, ensure_ascii=False, indent=2)
    with io.open(OUT, "w", encoding="utf-8", newline="") as f:
        f.write(text)
    print("wrote %s (%d bytes)" % (os.path.relpath(OUT, ROOT), len(text)))


if __name__ == "__main__":
    main()