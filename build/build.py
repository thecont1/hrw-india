#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Regenerate the single-file timeline from the CSV sources.

    python3 build/build.py            build hrw_india_timeline.html and the markdown table
    python3 build/build.py --check    validate the sources and the last build, write nothing
    python3 build/build.py --watch    rebuild whenever either source CSV changes

Sources
    hrw_india_timeline.csv   the events: Date, Date Precision, Event Title, Category,
                             Key Entities, Event Summary, Citation Numbers
    hrw_citations.csv        the endnotes: Citation_Number, Citation_Text (verbatim)

Output
    hrw_india_timeline.html  one self-contained file: React + htm + fonts + data
    hrw_india_timeline.md    the same events as a markdown table

Every problem is reported, not just the first one, and nothing is written unless
the build is clean: a broken source can never overwrite a working page.
"""
import argparse
import base64
import csv
import datetime
import hashlib
import html as html_lib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import unicodedata
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.join(ROOT, "build")
VENDOR = os.path.join(BUILD, "vendor")

EVENTS_CSV = os.path.join(ROOT, "hrw_india_timeline.csv")
CITES_CSV = os.path.join(ROOT, "hrw_citations.csv")
VDEM_JSON = os.path.join(ROOT, "src", "data", "vdemIndia.json")
TEMPLATE = os.path.join(BUILD, "app.html")
APP_JS = os.path.join(BUILD, "app.js")
ASSETS = os.path.join(BUILD, "assets")   # favicon, OG image, etc. — served from public/
I18N = os.path.join(BUILD, "i18n")       # strings.en.json is the source of truth;
                                         # the other files are language packs, served
                                         # from public/i18n/ and fetched once per switch
OUT_HTML = os.path.join(ROOT, "hrw_india_timeline.html")
OUT_MD = os.path.join(ROOT, "hrw_india_timeline.md")
PUBLIC_DIR = os.path.join(ROOT, "public")
PUBLIC_HTML = os.path.join(PUBLIC_DIR, "index.html")   # what the Worker serves at /
PUBLIC_OVERVIEW_HTML = os.path.join(PUBLIC_DIR, "overview", "index.html")
PUBLIC_LOGBOOK_HTML = os.path.join(PUBLIC_DIR, "logbook", "index.html")
PUBLIC_DATA_HTML = os.path.join(PUBLIC_DIR, "data", "index.html")
PUBLIC_TIMELINE_JSON = os.path.join(PUBLIC_DIR, "data", "timeline.json")
PUBLIC_CITATIONS_JSON = os.path.join(PUBLIC_DIR, "data", "citations.json")
DATA_TEMPLATE = os.path.join(BUILD, "data.html")
BASE_URL = "https://hrw.thecontrarian.in"
REPORT_URL = "https://www.hrw.org/report/2026/11/23/so-whats-this-democracy-were-talking-about/modis-authoritarian-playbook-in-india"
SITE_NAME = "India's Authoritarian Playbook Timeline"
PROJECT_NAME = "India's Authoritarian Playbook — Interactive Timeline"
PERSON_URL = "https://thecontrarian.in/"
GITHUB_REPO_URL = "https://github.com/thecont1/hrw-india"
VDEM_URL = "https://www.v-dem.net/"
VDEM_DATASET_URL = "https://www.v-dem.net/data/the-v-dem-dataset/"
VDEM_DOI_URL = "https://doi.org/10.23696/vdemds26"
OG_IMAGE_URL = BASE_URL + "/og.png"
OG_IMAGE_ALT = ("“So What’s This Democracy We’re Talking About?” — independent interactive "
                "timeline by Mahesh Shantaram, based on the Human Rights Watch report.")
MIN_DATE = "2014-04-01"
DATA_URL = BASE_URL + "/data/"
TIMELINE_JSON_URL = DATA_URL + "timeline.json"
CITATIONS_JSON_URL = DATA_URL + "citations.json"
EVENTS_DATA_LICENSE = "https://creativecommons.org/licenses/by-sa/4.0/"
ENDNOTES_DATA_LICENSE = "https://creativecommons.org/licenses/by-nc-nd/3.0/us/"
HRW_PERMISSIONS_URL = "https://www.hrw.org/permissions"

EVENT_COLUMNS = ["Date", "Date Precision", "Event Title", "Category",
                  "Key Entities", "Event Summary", "Citation Numbers"]
CITE_COLUMNS = ["Citation_Number", "Date", "Date Precision", "Citation_Text"]
PRECISIONS = ("Year", "Month", "Exact")
DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")

SLOTS = {
    "__FONTS__": ("fonts.css",),
    "__REACT__": ("react.js",),
    "__REACTDOM__": ("react-dom.js",),
    "__HTM__": ("htm.js",),
}


# --------------------------------------------------------------------------- io
def read(path):
    with io.open(path, encoding="utf-8") as f:
        return f.read()


def atomic_write(path, text):
    """Write via a temporary file so a failed build cannot leave a broken file."""
    d = os.path.dirname(path) or "."
    fd, tmp = tempfile.mkstemp(dir=d, prefix=".build-", suffix=".tmp")
    try:
        with io.open(fd, "w", encoding="utf-8", newline="") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


# ------------------------------------------------------------------- validation
class Problems(object):
    """Collects every problem so one run reports all of them."""

    def __init__(self):
        self.items = []

    def add(self, where, msg):
        self.items.append("%s: %s" % (where, msg))

    def __len__(self):
        return len(self.items)

    def report(self):
        for i in self.items:
            print("  ERROR  %s" % i)
        return self.items


def parse_events(problems):
    """Read and validate the events CSV. Returns (rows, raw_text)."""
    if not os.path.exists(EVENTS_CSV):
        problems.add("events", "missing file %s" % EVENTS_CSV)
        return [], ""
    raw = read(EVENTS_CSV)
    if "</scr" in raw.lower():
        problems.add("events", "the CSV contains '</scr' and would break the HTML")
    rows = list(csv.reader(io.StringIO(raw)))
    if not rows:
        problems.add("events", "the file is empty")
        return [], raw
    head = [h.strip() for h in rows[0]]
    if head != EVENT_COLUMNS:
        problems.add("events", "header is %s, expected %s" % (head, EVENT_COLUMNS))
        return [], raw
    out = []
    for n, r in enumerate(rows[1:], start=2):
        where = "events row %d" % n
        if len(r) != len(EVENT_COLUMNS):
            problems.add(where, "has %d fields, expected %d" % (len(r), len(EVENT_COLUMNS)))
            continue
        rec = dict(zip(EVENT_COLUMNS, r))
        for col in ("Date", "Date Precision", "Category"):
            rec[col] = rec[col].strip()
        m = DATE_RE.match(rec["Date"].strip())
        if not m:
            problems.add(where, "date %r is not YYYY-MM-DD" % rec["Date"])
        else:
            y, mo, day = int(m.group(1)), int(m.group(2)), int(m.group(3))
            if not 1 <= mo <= 12:
                problems.add(where, "date %r has month %d" % (rec["Date"], mo))
            elif not 1 <= day <= 31:
                problems.add(where, "date %r has day %d" % (rec["Date"], day))
            else:
                try:
                    datetime.date(y, mo, day)
                except ValueError:
                    problems.add(where, "date %r is not a real calendar date" % rec["Date"])
            prec = rec["Date Precision"].strip()
            if prec in ("Year", "Month") and day != 1:
                problems.add(where, "date %r is %s-precision, so the day must be 01"
                             % (rec["Date"], prec))
        if rec["Date Precision"].strip() not in PRECISIONS:
            problems.add(where, "date precision %r is not one of %s"
                         % (rec["Date Precision"], ", ".join(PRECISIONS)))
        for col in ("Event Title", "Category", "Event Summary"):
            if not rec[col].strip():
                problems.add(where, "%s is empty" % col)
        out.append(rec)
    return out, raw


def parse_citations(problems):
    """Read and validate the citations CSV.

    Returns (notes, raw_text, meta): notes maps number -> endnote text for the
    drawer, meta maps number -> (date, precision) for citations that carry a
    date (undated ones, like statutes, never reach the timeline).
    """
    if not os.path.exists(CITES_CSV):
        problems.add("citations", "missing file %s" % CITES_CSV)
        return {}, "", {}
    raw = read(CITES_CSV)
    if "</scr" in raw.lower():
        problems.add("citations", "the CSV contains '</scr' and would break the HTML")
    rows = list(csv.reader(io.StringIO(raw)))
    if not rows:
        problems.add("citations", "the file is empty")
        return {}, raw, {}
    head = [h.strip() for h in rows[0]]
    if head != CITE_COLUMNS:
        problems.add("citations", "header is %s, expected %s" % (head, CITE_COLUMNS))
        return {}, raw, {}
    notes, meta, seen = {}, {}, set()
    for n, r in enumerate(rows[1:], start=2):
        where = "citations row %d" % n
        if len(r) != 4:
            problems.add(where, "has %d fields, expected 4" % len(r))
            continue
        num, date, prec, text = r[0].strip(), r[1].strip(), r[2].strip(), r[3]
        if not num.isdigit() or int(num) < 1:
            problems.add(where, "citation number %r is not a positive integer" % num)
            continue
        num = int(num)
        if num in seen:
            problems.add(where, "citation %d appears more than once" % num)
            continue
        seen.add(num)
        if not text.strip():
            problems.add(where, "citation %d has no text" % num)
            continue
        notes[num] = text
        if date or prec:
            m = DATE_RE.match(date)
            if not m:
                problems.add(where, "citation %d has date %r, not YYYY-MM-DD" % (num, date))
            elif prec not in PRECISIONS:
                problems.add(where, "citation %d has date precision %r" % (num, prec))
            elif prec in ("Year", "Month") and int(m.group(3)) != 1:
                problems.add(where, "citation %d is %s-precision, so the day must be 01"
                             % (num, prec))
            else:
                try:
                    datetime.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
                except ValueError:
                    problems.add(where, "citation %d date %r is not a real calendar date"
                                 % (num, date))
                else:
                    meta[num] = (date, prec)
    if notes:
        lo, hi = min(notes), max(notes)
        missing = [n for n in range(lo, hi + 1) if n not in notes]
        if missing:
            problems.add("citations", "numbers %s are absent between %d and %d"
                         % (", ".join(str(m) for m in missing[:8]), lo, hi))
    return notes, raw, meta


def check_references(events, notes, problems):
    """Every citation a card names must exist in the endnotes."""
    used = set()
    for n, rec in enumerate(events, start=2):
        raw = rec.get("Citation Numbers", "").strip()
        if not raw:
            continue
        for part in raw.split(";"):
            part = part.strip()
            if not part:
                continue
            if not part.isdigit():
                problems.add("events row %d" % n, "citation %r is not a number" % part)
                continue
            c = int(part)
            used.add(c)
            if c not in notes:
                problems.add("events row %d" % n,
                             "cites [%d], which is not in the endnotes" % c)
    return used


# ------------------------------------------------------------------------ build
VDEM_LANES = ("laws-parliament", "investigations", "courts", "elections",
              "rights-groups", "media-speech", "religious-minorities")
VDEM_MACRO = ("liberalDemocracy", "electoralDemocracy")


def parse_vdem(problems):
    """Read and validate the V-Dem lane scores; return the JSON text to embed.

    Every score must sit on the shared [0, 1] scale — the extract script
    normalizes the two _osp measurement-model variants — and every series
    must run through consecutive years, so a curve can never skip a year.
    """
    if not os.path.exists(VDEM_JSON):
        problems.add("vdem", "missing file %s" % VDEM_JSON)
        return "{}"
    raw = read(VDEM_JSON)
    if "</scr" in raw.lower():
        problems.add("vdem", "the JSON contains '</scr'")
    try:
        doc = json.loads(raw)
    except ValueError as exc:
        problems.add("vdem", "not valid JSON: %s" % exc)
        return "{}"
    # a malformed source is reported, never crashed on: every container is
    # type-checked before its contents are touched, so a list where an object
    # belongs becomes a problem in the report, not an uncaught exception
    if not isinstance(doc, dict):
        problems.add("vdem", "the document is not a JSON object")
        return "{}"
    meta = doc.get("meta")
    if not isinstance(meta, dict):
        problems.add("vdem", "meta is not an object")
        meta = {}
    for field in ("source", "country", "coverage", "note"):
        if field not in meta:
            problems.add("vdem", "meta has no %r field" % field)

    def series(where, entry):
        if not isinstance(entry, dict) or "id" not in entry or "values" not in entry:
            problems.add(where, "needs id and values")
            return
        vals = entry["values"]
        if not isinstance(vals, dict):
            problems.add(where, "values is not an object of year -> score")
            return
        years = sorted(vals)
        if not years:
            problems.add(where, "has no years")
            return
        for y in years:
            if not re.match(r"^\d{4}$", y):
                problems.add(where, "year %r is not YYYY" % y)
            v = vals[y]
            if not isinstance(v, (int, float)) or not 0 <= v <= 1:
                problems.add(where, "score %r for %s is outside [0, 1]" % (v, y))
        nums = [int(y) for y in years if re.match(r"^\d{4}$", y)]
        if nums and nums != list(range(nums[0], nums[-1] + 1)):
            problems.add(where, "years are not consecutive: %s" % years)

    macro = doc.get("macro")
    if not isinstance(macro, dict):
        problems.add("vdem", "macro is not an object")
        macro = {}
    for key in VDEM_MACRO:
        if key not in macro:
            problems.add("vdem", "macro has no %r series" % key)
        else:
            series("vdem macro %s" % key, macro[key])
    lanes = doc.get("lanes")
    if not isinstance(lanes, dict):
        problems.add("vdem", "lanes is not an object")
        lanes = {}
    for key in VDEM_LANES:
        if key not in lanes:
            problems.add("vdem", "lanes has no %r series" % key)
            continue
        if not isinstance(lanes[key], dict):
            problems.add("vdem lanes %s" % key, "is not an object")
            continue
        if "label" not in lanes[key]:
            problems.add("vdem lanes %s" % key, "has no label")
        series("vdem lanes %s" % key, lanes[key])
    return json.dumps(doc, ensure_ascii=False, sort_keys=True)


def build_html(events, events_raw, notes, cite_meta, vdem_json, problems):
    """Assemble the single-file page from the template, the vendored assets and the data."""
    if not os.path.exists(TEMPLATE):
        problems.add("build", "missing template %s" % TEMPLATE)
        return None
    template = read(TEMPLATE)

    assets = {}
    for slot, (filename,) in SLOTS.items():
        path = os.path.join(VENDOR, filename)
        if not os.path.exists(path):
            problems.add("build", "missing vendored asset %s" % path)
            continue
        body = read(path)
        if "</scr" in body.lower():
            problems.add("build", "%s contains '</scr'" % filename)
            continue
        assets[slot] = body
    if not os.path.exists(APP_JS):
        problems.add("build", "missing app source %s" % APP_JS)
        return None
    app = read(APP_JS)
    if "</scr" in app.lower():
        problems.add("build", "app.js contains '</scr'")

    cites_json = json.dumps({str(k): notes[k] for k in sorted(notes)},
                            ensure_ascii=False, sort_keys=True)
    if "</scr" in cites_json.lower():
        problems.add("build", "the citations contain '</scr'")

    # UI strings: strings.en.json is baked into the page as the default, and the
    # language packs beside it are published to i18n/ — versioned by content hash
    # so a reader's browser can cache them forever yet never serve a stale one
    strings_json = "{}"
    packs = []
    strings_path = os.path.join(I18N, "strings.en.json")
    if not os.path.exists(strings_path):
        problems.add("build", "missing UI strings %s" % strings_path)
    else:
        try:
            strings_obj = json.loads(read(strings_path))
            strings_json = json.dumps(strings_obj, ensure_ascii=False, sort_keys=True)
        except ValueError as exc:
            problems.add("build", "strings.en.json is not valid JSON: %s" % exc)
    if os.path.isdir(I18N):
        for name in sorted(os.listdir(I18N)):
            if name in ("strings.en.json", "date-formats.json") or not name.endswith(".json"):
                continue
            path = os.path.join(I18N, name)
            try:
                pack = json.loads(read(path))
            except ValueError as exc:
                problems.add("build", "language pack %s is not valid JSON: %s" % (name, exc))
                continue
            for field in ("code", "name", "dir", "ui", "cats", "events"):
                if field not in pack:
                    problems.add("build", "language pack %s has no %r field" % (name, field))
            if "</scr" in read(path).lower():
                problems.add("build", "language pack %s contains '</scr'" % name)
            packs.append((name, path))
    i18n_version = "0"
    if not len(problems):
        h = hashlib.sha256()
        h.update(strings_json.encode("utf-8"))
        for name, path in packs:
            h.update(read(path).encode("utf-8"))
        i18n_version = h.hexdigest()[:12]
    if "</scr" in strings_json.lower():
        problems.add("build", "the UI strings contain '</scr'")

    have = {name[:-5] for name, _ in packs}   # strip .json
    langs_menu = [{"code": "en", "name": "English", "dir": "ltr"}]
    for code, native, direction in LANG_META:
        if code in have:
            langs_menu.append({"code": code, "name": native, "dir": direction})
    langs_json = json.dumps(langs_menu, ensure_ascii=False)

    # every numbered endnote rides the Citations lane: the pane is the full
    # directory of the report's sources. Undated ones (statutes) carry an
    # empty date and sink to the end of the chronological flow
    cite_events = [{"n": n, "date": cite_meta.get(n, ("", ""))[0],
                    "precision": cite_meta.get(n, ("", ""))[1]} for n in sorted(notes)]
    cite_events_json = json.dumps(cite_events, ensure_ascii=False)
    if "</scr" in cite_events_json.lower():
        problems.add("build", "the citation events contain '</scr'")

    # the interactive logbook deep-links exactly like the static one: every
    # runtime event id joins to the same anchor the published JSON advertises
    anchor_ids_json = json.dumps(static_anchor_ids(events), ensure_ascii=False)
    if "</scr" in anchor_ids_json.lower():
        problems.add("build", "the event anchor map contains '</scr'")

    out = template
    for slot, body in assets.items():
        out = out.replace(slot, body, 1)
    out = out.replace("__APP__", app, 1)
    out = out.replace("__CITATIONS__", cites_json, 1)
    out = out.replace("__CITE_EVENTS__", cite_events_json, 1)
    out = out.replace("__EVENT_ANCHORS__", anchor_ids_json, 1)
    out = out.replace("__CSV__", events_raw, 1)
    out = out.replace("__VDEM__", vdem_json, 1)
    out = out.replace("__STR_EN__", strings_json, 1)
    out = out.replace("__I18N_V__", i18n_version)
    out = out.replace("__LANGS__", langs_json)
    return out


def build_sitemap(lang_ctxs):
    """The sitemap with full hreflang annotation: every route in every language,
    each entry carrying the whole alternate cluster, so crawlers can serve a
    searcher the language of the page they actually read."""
    lines = ['<?xml version="1.0" encoding="UTF-8"?>',
             '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
             '        xmlns:xhtml="http://www.w3.org/1999/xhtml">']
    for key in ("timeline", "overview", "logbook"):
        path = PAGE_META[key]["path"]
        for ctx in lang_ctxs:
            loc = BASE_URL + ctx["prefix"] + path
            lines.append("  <url>")
            lines.append("    <loc>%s</loc>" % hesc(loc))
            for other in lang_ctxs:
                href = BASE_URL + other["prefix"] + path
                lines.append('    <xhtml:link rel="alternate" hreflang="%s" href="%s" />'
                             % (other["code"], hesc(href)))
            lines.append('    <xhtml:link rel="alternate" hreflang="x-default" href="%s" />'
                         % hesc(BASE_URL + path))
            lines.append("  </url>")
    lines.append("</urlset>")
    return "\n".join(lines) + "\n"


def build_markdown(events, problems):
    """The events as a markdown table, for spreadsheets and plotting."""
    def esc(s):
        return s.replace("|", "\\|").replace("\r", " ").replace("\n", " ")
    lines = ["| " + " | ".join(EVENT_COLUMNS) + " |",
             "|" + "|".join(["---"] * len(EVENT_COLUMNS)) + "|"]
    for rec in events:
        lines.append("| " + " | ".join(esc(rec[c]) for c in EVENT_COLUMNS) + " |")
    return "\n".join(lines) + "\n"


# ------------------------------------------------------------- static rendering
def hesc(value):
    """Escape text or an attribute value for generated static HTML."""
    return html_lib.escape(str(value if value is not None else ""), quote=True)


PAGE_META = {
    "timeline": {
        "view": "timeline",
        "path": "/",
        "title": "India's Authoritarian Playbook — Interactive Timeline",
        "description": "An independent interactive timeline by Mahesh Shantaram visualising events documented in Human Rights Watch's report on India's authoritarian turn, 2014–2026.",
    },
    "overview": {
        "view": "overview",
        "path": "/overview/",
        "title": "Overview | India's Authoritarian Playbook — Interactive Timeline",
        "description": "Event distribution and V-Dem democratic-health scores in Mahesh Shantaram's independent visual companion to Human Rights Watch's India report.",
    },
    "logbook": {
        "view": "register",
        "path": "/logbook/",
        "title": "Logbook | India's Authoritarian Playbook — Interactive Timeline",
        "description": "A machine-readable chronology in Mahesh Shantaram's independent visual companion to Human Rights Watch's India report, with report citations.",
    },
}

STATIC_CATS = [
    ("Parliament & Legislation", "Laws & Parliament", "laws"),
    ("Investigative Agencies", "Investigations", "probes"),
    ("Judiciary", "Courts", "courts"),
    ("Election Commission", "Elections", "elections"),
    ("Human Rights & Civil Society", "Rights Groups", "rights"),
    ("Media & Speech", "Media & Speech", "media"),
    ("Religious Minorities", "Religious Minorities", "minorities"),
]
STATIC_CATMAP = {key: {"plain": plain, "token": token}
                 for key, plain, token in STATIC_CATS}
MONTH_NAMES = ["January", "February", "March", "April", "May", "June",
               "July", "August", "September", "October", "November", "December"]

# the supported language versions, in menu order — English is the unprefixed
# original and does not appear here. direction feeds the html dir attribute.
LANG_META = [
    ("as", "অসমীয়া", "ltr"), ("bn", "বাংলা", "ltr"), ("gu", "ગુજરાતી", "ltr"),
    ("hi", "हिन्दी", "ltr"), ("kn", "ಕನ್ನಡ", "ltr"), ("ml", "മലയാളം", "ltr"),
    ("mr", "मराठी", "ltr"), ("or", "ଓଡ଼ିଆ", "ltr"), ("pa", "ਪੰਜਾਬੀ", "ltr"),
    ("ta", "தமிழ்", "ltr"), ("te", "తెలుగు", "ltr"), ("ur", "اردو", "rtl"),
]

# ------------------------------------------------------------- locale machinery
# Everything the static renderer needs to emit one language, gathered into a
# single context: the merged UI strings, translated category names, translated
# event text keyed by content hash, and a date composer that mirrors the
# browser's Intl output exactly (harvested from node — see harvest_dates.js).

def load_date_formats(problems):
    path = os.path.join(I18N, "date-formats.json")
    try:
        return json.loads(read(path))
    except Exception as exc:
        problems.add("build", "date-formats.json missing or invalid (%s) — regenerate with: node build/harvest_dates.js > build/i18n/date-formats.json" % exc)
        return {"en": {"months": MONTH_NAMES,
                       "full": [{"t": "day"}, {"t": "literal", "v": " "}, {"t": "month"}, {"t": "literal", "v": " "}, {"t": "year"}],
                       "monthYear": [{"t": "month"}, {"t": "literal", "v": " "}, {"t": "year"}]}}


def hkey(text):
    """FNV-1a, bit-identical to the hkey() the page runs in JavaScript."""
    h = 0x811c9dc5
    for ch in text:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return format(h, "x")


def compose_date(fmtdef, y, m, d, precision):
    """A localized display date in the page's language, part-ordering and literals
    exactly as the interactive app's Intl formatter will render the same date."""
    if precision == "Year":
        return str(y)
    tmpl = fmtdef["monthYear"] if precision == "Month" else fmtdef["full"]
    values = {"day": str(d), "month": fmtdef["months"][m - 1], "year": str(y)}
    return "".join(part["v"] if part["t"] == "literal" else values[part["t"]] for part in tmpl)


def make_locale_ctx(code, direction, strings_en, pack, date_formats):
    """The static renderer's view of one language. English is the null context:
    source strings, source event text, identity categories."""
    ui = {k: v for k, v in strings_en.items() if not k.startswith("_")}
    cats = {}
    events = {}
    if pack:
        for k, v in pack.get("ui", {}).items():
            if not k.startswith("_"):
                ui[k] = v
        cats = pack.get("cats", {})
        events = pack.get("events", {})
    fmtdef = date_formats.get(code) or date_formats["en"]

    def tr(key, **subs):
        """A UI string in the page language with {placeholders} substituted."""
        text = ui.get(key, key)
        for name, value in subs.items():
            text = text.replace("{" + name + "}", value)
        return text

    def trh(key, **htmlsubs):
        """tr() for substitutions that carry generated HTML: the translated
        template is escaped first, then the HTML values take their places —
        so pack text can never inject markup, and links still render."""
        text = hesc(ui.get(key, key))
        for name, value in htmlsubs.items():
            text = text.replace("{" + name + "}", value)
        return text

    def event_text(rec):
        """(title, entities, summary) in the page language, falling back to source."""
        if not events:
            return rec["Event Title"], rec.get("Key Entities", ""), rec["Event Summary"]
        entry = events.get(hkey(rec["Date"] + "|" + rec["Event Title"]))
        if not entry:
            return rec["Event Title"], rec.get("Key Entities", ""), rec["Event Summary"]
        return (entry.get("t") or rec["Event Title"],
                entry.get("k") or rec.get("Key Entities", ""),
                entry.get("s") or rec["Event Summary"])

    def cat_plain(full_name):
        if cats and full_name in cats:
            return cats[full_name].get("plain") or STATIC_CATMAP.get(full_name, {"plain": full_name})["plain"]
        return STATIC_CATMAP.get(full_name, {"plain": full_name})["plain"]

    return {
        "code": code,
        "dir": direction,
        "ui": ui,
        "tr": tr,
        "trh": trh,
        "event_text": event_text,
        "cat_plain": cat_plain,
        "fmtdef": fmtdef,
        # the url prefix this language lives under — empty for English
        "prefix": "" if code == "en" else "/" + code,
    }
STATIC_URL_RE = re.compile(r"https?://[^\s<>\"”]+")


def static_events_indexed(events):
    """The interactive record as (source row index, record) pairs, in display order."""
    chosen = []
    for i, rec in enumerate(events):
        if rec["Date"] >= MIN_DATE:
            chosen.append((rec["Date"], i, rec))
    chosen.sort()
    return [(i, rec) for _, i, rec in chosen]


def static_events(events):
    """Events in the interactive record: real events at or after the timeline crop."""
    return [rec for _, rec in static_events_indexed(events)]


def static_anchor_ids(events):
    """Interactive event id ("e<csv row>") to logbook anchor, for the embedded runtime.

    The app indexes its parsed rows from 1 (the header row is 0), so the source
    row at Python index i carries the runtime id "e" + str(i + 1).
    """
    pairs = static_events_indexed(events)
    anchors = static_anchors([rec for _, rec in pairs])
    return {"e%d" % (i + 1): anchor for (i, _), anchor in zip(pairs, anchors)}


def json_for_script(value, indent=None):
    """JSON safe to embed inside an HTML script element or JavaScript source."""
    kwargs = {"ensure_ascii": False}
    if indent is None:
        kwargs["separators"] = (",", ":")
    else:
        kwargs["indent"] = indent
    text = json.dumps(value, **kwargs)
    return (text.replace("&", "\\u0026")
                .replace("<", "\\u003c")
                .replace(">", "\\u003e")
                .replace(chr(0x2028), "\\u2028")
                .replace(chr(0x2029), "\\u2029"))


def page_title_description(ctx, key):
    """The page's <title> and meta description in the page language."""
    ui = ctx["ui"]
    if key == "timeline":
        return ui["document-title"], ui["meta-desc-timeline"]
    section = ui["overview-open"] if key == "overview" else ui["register-title"]
    desc = ui["meta-desc-overview"] if key == "overview" else ui["meta-desc-logbook"]
    return section + " | " + ui["document-title"], desc


def og_image_for(code):
    """The share graphic for one language — English keeps the original canonical path."""
    return OG_IMAGE_URL if code == "en" else BASE_URL + "/og/" + code + ".png"


def structured_data(events, ctx):
    """Build schema.org entities that keep the project and its sources distinct."""
    person_id = PERSON_URL + "#mahesh-shantaram"
    hrw_id = "https://www.hrw.org/"
    vdem_id = VDEM_URL + "#organization"
    india_id = BASE_URL + "/#india"
    report_id = REPORT_URL
    dataset_id = VDEM_DOI_URL
    site_id = BASE_URL + "/#website"
    project_id = BASE_URL + "/#interactive-timeline"
    image_id = OG_IMAGE_URL + "#image"
    copyright_notice = ("Interactive timeline © Mahesh Shantaram. "
                        "Report text and endnotes © Human Rights Watch. "
                        "V-Dem data © 2026 Varieties of Democracy.")
    person_ref = {"@type": "Person", "@id": person_id}
    hrw_ref = {"@type": "NGO", "@id": hrw_id}
    vdem_ref = {"@type": "Organization", "@id": vdem_id}
    india_ref = {"@type": "Country", "@id": india_id}
    report_ref = {"@type": "Report", "@id": report_id}
    dataset_ref = {"@type": "Dataset", "@id": dataset_id}
    site_ref = {"@type": "WebSite", "@id": site_id}
    project_ref = {"@type": "WebApplication", "@id": project_id}
    image_ref = {"@type": "ImageObject", "@id": image_id}

    person = {
        "@type": "Person",
        "@id": person_id,
        "name": "Mahesh Shantaram",
        "url": PERSON_URL,
        "jobTitle": "Documentary photographer and data scientist",
        "sameAs": [
            "https://x.com/thecontrarian",
            "https://www.instagram.com/thesquarerootofindia/",
            "https://www.linkedin.com/in/mahesh-shantaram/",
            "https://github.com/thecont1",
        ],
    }
    hrw = {
        "@type": "NGO",
        "@id": hrw_id,
        "name": "Human Rights Watch",
        "url": "https://www.hrw.org/",
    }
    vdem = {
        "@type": "Organization",
        "@id": vdem_id,
        "name": "Varieties of Democracy (V-Dem)",
        "alternateName": "V-Dem",
        "url": VDEM_URL,
    }
    india = {
        "@type": "Country",
        "@id": india_id,
        "name": "India",
        "sameAs": "https://www.wikidata.org/wiki/Q668",
    }
    report = {
        "@type": "Report",
        "@id": report_id,
        "name": "“So What’s This Democracy We’re Talking About?”: Modi’s Authoritarian Playbook in India",
        "headline": "“So What’s This Democracy We’re Talking About?”",
        "alternativeHeadline": "Modi’s Authoritarian Playbook in India",
        "description": ("Human Rights Watch's report on how the BJP government has undermined "
                         "human rights and democratic institutions in India since 2014."),
        "url": REPORT_URL,
        "inLanguage": "en",
        "datePublished": "2026-11-23T20:30:00-0500",
        "dateModified": "2026-11-23T20:30:00-0500",
        "author": hrw_ref,
        "publisher": hrw_ref,
        "copyrightHolder": hrw_ref,
        "copyrightYear": 2026,
        "copyrightNotice": "© 2026 Human Rights Watch",
        "license": "https://creativecommons.org/licenses/by-nc-nd/3.0/us/",
        "usageInfo": "https://www.hrw.org/permissions",
        "isAccessibleForFree": True,
        "mainEntityOfPage": REPORT_URL,
        "about": india_ref,
        "contentLocation": india_ref,
        "temporalCoverage": "2014/2026",
    }
    dataset = {
        "@type": "Dataset",
        "@id": dataset_id,
        "name": "V-Dem Dataset v16",
        "url": VDEM_DATASET_URL,
        "identifier": {
            "@type": "PropertyValue",
            "propertyID": "DOI",
            "value": "10.23696/vdemds26",
            "url": VDEM_DOI_URL,
        },
        "version": "16",
        "datePublished": "2026-03",
        "inLanguage": "en",
        "creator": vdem_ref,
        "publisher": vdem_ref,
        "copyrightHolder": vdem_ref,
        "copyrightYear": 2026,
        "license": "https://creativecommons.org/licenses/by-sa/4.0/",
        "isAccessibleForFree": True,
    }
    image = {
        "@type": "ImageObject",
        "@id": image_id,
        "url": og_image_for(ctx["code"]),
        "width": 1200,
        "height": 630,
        "representativeOfPage": True,
        "caption": OG_IMAGE_ALT,
        "creator": person_ref,
        "copyrightHolder": person_ref,
    }

    webpage_refs = [
        {
            "@type": "CollectionPage" if key == "logbook" else "WebPage",
            "@id": BASE_URL + meta["path"] + "#webpage",
        }
        for key, meta in PAGE_META.items()
    ]
    source_refs = [dict(report_ref), dict(dataset_ref)]
    website = {
        "@type": "WebSite",
        "@id": site_id,
        "url": BASE_URL + "/",
        "name": SITE_NAME,
        "alternateName": "The Modi Years",
        "description": PAGE_META["timeline"]["description"],
        "inLanguage": "en",
        "creator": person_ref,
        "author": person_ref,
        "publisher": person_ref,
        "copyrightNotice": copyright_notice,
        "isBasedOn": source_refs,
        "citation": source_refs,
        "hasPart": webpage_refs,
    }
    project = {
        "@type": "WebApplication",
        "@id": project_id,
        "name": PROJECT_NAME,
        "alternateName": "The Modi Years",
        "url": BASE_URL + "/",
        "description": PAGE_META["timeline"]["description"],
        "applicationCategory": "ReferenceApplication",
        "applicationSubCategory": "Data visualization",
        "operatingSystem": "Web",
        "offers": {"@type": "Offer", "price": 0},
        "featureList": [
            "Interactive swimlane timeline of report events",
            "Chronological logbook with report citations",
            "Democratic-health overview using V-Dem scores",
            "Search across titles, entities, categories and summaries",
            "Interfaces in English and twelve additional languages",
        ],
        "browserRequirements": ("JavaScript is required for the interactive visual timeline; "
                                 "the Overview and Logbook are readable as static HTML without JavaScript."),
        "inLanguage": ["en", "hi", "bn", "ta", "te", "mr", "gu", "kn", "ml", "pa", "or", "as", "ur"],
        "isAccessibleForFree": True,
        "creator": person_ref,
        "author": person_ref,
        "publisher": person_ref,
        "copyrightNotice": copyright_notice,
        "isPartOf": site_ref,
        "isBasedOn": source_refs,
        "citation": source_refs,
        "about": india_ref,
        "contentLocation": india_ref,
        "temporalCoverage": "2014/2026",
        "keywords": ("India, human rights, democratic backsliding, Narendra Modi, "
                     "authoritarianism, institutions, interactive timeline"),
        "sameAs": [GITHUB_REPO_URL],
        "image": image_ref,
    }

    page_nodes = {}
    listed_events = static_events(events)
    event_count = len(listed_events)
    event_anchors = static_anchors(listed_events)
    prefix = ctx["prefix"]
    for key, meta in PAGE_META.items():
        canonical = BASE_URL + prefix + meta["path"]
        sources = list(source_refs) if key in ("timeline", "overview") else [report_ref]
        about = [project_ref, report_ref, india_ref]
        if key == "overview":
            about.append(dataset_ref)
        main_entity = project_ref
        extra = []
        if key == "logbook":
            list_id = canonical + "#event-logbook"
            main_entity = {"@type": "ItemList", "@id": list_id}
            extra = [{
                "@type": "ItemList",
                "@id": list_id,
                "name": "Chronological logbook of documented events",
                "description": "Every event in the interactive record in chronological order.",
                "numberOfItems": event_count,
                "itemListOrder": "https://schema.org/ItemListOrderAscending",
                "itemListElement": [
                    {
                        "@type": "ListItem",
                        "position": index + 1,
                        "url": canonical + "#" + anchor,
                        "name": ctx["event_text"](rec)[0],
                    }
                    for index, (rec, anchor) in enumerate(zip(listed_events, event_anchors))
                ],
            }]
        page_name, page_desc = page_title_description(ctx, key)
        webpage = {
            "@type": "CollectionPage" if key == "logbook" else "WebPage",
            "@id": canonical + "#webpage",
            "url": canonical,
            "name": page_name,
            "description": page_desc,
            "inLanguage": ctx["code"],
            "isPartOf": site_ref,
            "about": about,
            "mainEntity": main_entity,
            "creator": person_ref,
            "author": person_ref,
            "publisher": person_ref,
            "primaryImageOfPage": image_ref,
            "isBasedOn": sources,
            "citation": sources,
        }
        page_nodes[meta["view"]] = {"webpage": webpage, "extra": extra}

    shared = [person, hrw, vdem, india, report, dataset, image, website, project]
    graphs = {}
    for key, meta in PAGE_META.items():
        parts = page_nodes[meta["view"]]
        graphs[key] = {
            "@context": "https://schema.org",
            "@graph": shared + [parts["webpage"]] + parts["extra"],
        }
    return graphs, page_nodes


def static_display_date(ctx, rec):
    y, m, d = int(rec["Date"][:4]), int(rec["Date"][5:7]), int(rec["Date"][8:10])
    return compose_date(ctx["fmtdef"], y, m, d, rec.get("Date Precision", "Year"))


def static_datetime(rec):
    precision = rec.get("Date Precision", "Year")
    if precision == "Year":
        return rec["Date"][:4]
    if precision == "Month":
        return rec["Date"][:7]
    return rec["Date"]


def static_time_html(ctx, rec):
    """Machine-readable time markup without inventing false precision.

    HTML <time> has a year-month form but no year-only form, so a year-precision
    event is plain text with explicit precision metadata rather than a false
    January or first-of-month date.
    """
    precision = rec.get("Date Precision", "Year")
    label = hesc(static_display_date(ctx, rec))
    if precision == "Year":
        return '<span class="event-time" data-precision="Year">%s</span>' % label
    return '<time class="event-time" datetime="%s" data-precision="%s">%s</time>' % (
        hesc(static_datetime(rec)), hesc(precision), label)


def slugify(text):
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    if len(slug) > 72:
        slug = slug[:72].rsplit("-", 1)[0]
    return slug or "event"


def static_anchor_date(rec):
    precision = rec.get("Date Precision", "Year")
    if precision == "Year":
        return rec["Date"][:4]
    if precision == "Month":
        return rec["Date"][:7]
    return rec["Date"]


def static_anchors(events):
    """Stable, human-readable event anchors, unique within the logbook."""
    counts = {}
    used = set()
    out = []
    for rec in events:
        base = "event-%s-%s" % (static_anchor_date(rec), slugify(rec["Event Title"]))
        n = counts.get(base, 0) + 1
        counts[base] = n
        candidate = base if n == 1 else "%s-%d" % (base, n)
        while candidate in used:
            n += 1
            counts[base] = n
            candidate = "%s-%d" % (base, n)
        used.add(candidate)
        out.append(candidate)
    return out


def trim_static_url(raw):
    url = raw.rstrip(".,;:")
    while len(url) > 1 and url.endswith(")") and url.count(")") > url.count("("):
        url = url[:-1]
    return url, raw[len(url):]


def linkify_static(text):
    """Escape plain text and turn URLs inside it into real links."""
    text = str(text or "")
    out, last = [], 0
    for match in STATIC_URL_RE.finditer(text):
        raw = match.group(0)
        url, trail = trim_static_url(raw)
        out.append(hesc(text[last:match.start()]))
        if url:
            out.append('<a class="static-cite-link" href="%s">%s</a>'
                       % (hesc(url), hesc(url)))
        out.append(hesc(trail))
        last = match.end()
    out.append(hesc(text[last:]))
    return "".join(out)


def render_static_nav(ctx, current):
    prefix = ctx["prefix"]
    items = (("timeline", ctx["ui"]["timeline-open"], prefix + "/"),
             ("overview", ctx["ui"]["overview-open"], prefix + "/overview/"),
             ("logbook", ctx["ui"]["register-title"], prefix + "/logbook/"))
    links = []
    for key, label, href in items:
        current_attr = ' aria-current="page"' if key == current else ""
        active = " active" if key == current else ""
        links.append('<li><a class="static-nav-link%s" href="%s"%s>%s</a></li>'
                     % (active, href, current_attr, hesc(label)))
    return ('<nav class="static-nav" aria-label="%s"><ul>'
            % hesc(ctx["ui"]["static-nav-aria"]) + "".join(links) + "</ul></nav>")


def static_shell(ctx, current, body):
    report = "https://www.hrw.org/report/2026/11/23/so-whats-this-democracy-were-talking-about/modis-authoritarian-playbook-in-india"
    ui = ctx["ui"]
    return (
        '<a class="skip-link" href="#static-main">' + hesc(ui["static-skip"]) + '</a>'
        '<div class="static-fallback">'
        '<header class="static-header">'
        '<p class="static-kicker">' + hesc(ui["static-kicker"]) + '</p>'
        + render_static_nav(ctx, current) +
        '</header>'
        '<main class="static-main" id="static-main">'
        + body +
        '</main>'
        '<footer class="static-footer">'
        '<p>' + hesc(ui["cr-label"]) + ' © Mahesh Shantaram / '
        '<a href="https://thecontrarian.in">thecontrarian.in</a>. '
        + hesc(ui["cr-report"]) + ' © Human Rights Watch / '
        '<a href="' + report + '">' + hesc(ui["static-read-report"]) + '</a>.</p>'
        '<p>' + hesc(ui["cr-public-service"]) + '</p>'
        '</footer>'
        '</div>'
    )


def render_static_home(ctx, events, notes):
    evs = static_events(events)
    report = "https://www.hrw.org/report/2026/11/23/so-whats-this-democracy-were-talking-about/modis-authoritarian-playbook-in-india"
    tr, ui, prefix = ctx["tr"], ctx["ui"], ctx["prefix"]
    trh = ctx["trh"]
    story = "<em>" + hesc(ui["og-report-title"]) + "</em>"
    logbook_link = ('<a href="%s/logbook/">%s</a>' % (prefix, hesc(ui["register-title"])))
    overview_link = ('<a href="%s/overview/">%s</a>' % (prefix, hesc(ui["overview-open"])))
    lede = trh("static-home-lede", story=story)
    explainer = (hesc(ui["static-home-needs-js"]) + " "
                 + trh("static-home-explainer", logbook=logbook_link, overview=overview_link))
    body = (
        '<h1>' + hesc(ui["masthead-title"]) + '</h1>'
        '<p class="static-lede">' + lede + '</p>'
        '<ul class="static-facts">'
        '<li>' + trh("static-home-fact-events", n="<strong>%d</strong>" % len(evs)) + '</li>'
        '<li>' + trh("static-home-fact-endnotes", n="<strong>%d</strong>" % len(notes)) + '</li>'
        '</ul>'
        '<p>' + explainer + '</p>'
        '<p class="static-actions">'
        '<a class="static-primary" href="' + prefix + '/logbook/">' + hesc(ui["static-home-action-logbook"]) + '</a>'
        '<a class="static-secondary" href="' + report + '">' + hesc(ui["static-home-action-report"]) + '</a>'
        '</p>'
    )
    return static_shell(ctx, "timeline", body)


def static_event_counts_table(ctx, events):
    ui = ctx["ui"]
    years = sorted({int(rec["Date"][:4]) for rec in events})
    counts = {year: {key: 0 for key, _, _ in STATIC_CATS} for year in years}
    for rec in events:
        counts[int(rec["Date"][:4])][rec["Category"]] += 1
    head = "".join('<th scope="col">%s</th>' % hesc(ctx["cat_plain"](key))
                   for key, _, _ in STATIC_CATS)
    rows = []
    for year in years:
        cells = "".join('<td>%d</td>' % counts[year][key] for key, _, _ in STATIC_CATS)
        total = sum(counts[year].values())
        rows.append('<tr><th scope="row">%d</th>%s<td class="static-total">%d</td></tr>'
                    % (year, cells, total))
    return (
        '<h2>' + hesc(ui["static-dist-title"]) + '</h2>'
        '<p>' + hesc(ui["static-dist-explainer"]) + '</p>'
        '<div class="static-table-wrap" role="region" aria-labelledby="static-event-counts-caption" tabindex="0">'
        '<table class="static-table">'
        '<caption id="static-event-counts-caption">' + hesc(ui["static-dist-caption"]) + '</caption>'
        '<thead><tr><th scope="col">' + hesc(ui["vdem-year"]) + '</th>' + head
        + '<th scope="col">' + hesc(ui["static-total"]) + '</th></tr></thead>'
        '<tbody>' + "".join(rows) + '</tbody>'
        '</table></div>'
    )


def format_score(value):
    text = ("%.3f" % value).rstrip("0").rstrip(".")
    return text if text else "0"


VDEM_LANE_UI_KEYS = {
    "laws-parliament": "vdem-idx-laws-parliament",
    "investigations": "vdem-idx-investigations",
    "courts": "vdem-idx-courts",
    "elections": "vdem-idx-elections",
    "rights-groups": "vdem-idx-rights-groups",
    "media-speech": "vdem-idx-media-speech",
    "religious-minorities": "vdem-idx-religious-minorities",
}


def static_vdem_table(ctx, vdem_json):
    ui = ctx["ui"]
    doc = json.loads(vdem_json)
    lane_order = ["laws-parliament", "investigations", "courts", "elections",
                  "rights-groups", "media-speech", "religious-minorities"]
    lanes = doc.get("lanes", {})
    years = sorted({int(year) for key in lane_order
                    for year in lanes.get(key, {}).get("values", {})})
    head = "".join('<th scope="col">%s</th>' % hesc(ui.get(VDEM_LANE_UI_KEYS[key], lanes[key]["label"]))
                   for key in lane_order if key in lanes)
    rows = []
    for year in years:
        ys = str(year)
        cells = "".join('<td>%s</td>' % hesc(format_score(lanes[key]["values"].get(ys, "")))
                        if ys in lanes[key]["values"] else '<td>—</td>'
                        for key in lane_order if key in lanes)
        rows.append('<tr><th scope="row">%d</th>%s</tr>' % (year, cells))
    explainer = ctx["trh"]("static-vdem-explainer",
                           vdemlink='<a href="https://v-dem.net">Varieties of Democracy</a>')
    note = ctx["trh"]("static-vdem-note",
                      cclicense='<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>')
    return (
        '<h2>' + hesc(ui["static-vdem-title"]) + '</h2>'
        '<p>' + explainer + '</p>'
        '<div class="static-table-wrap" role="region" aria-labelledby="static-vdem-caption" tabindex="0">'
        '<table class="static-table">'
        '<caption id="static-vdem-caption">' + hesc(ui["static-vdem-caption"]) + '</caption>'
        '<thead><tr><th scope="col">' + hesc(ui["vdem-year"]) + '</th>' + head + '</tr></thead>'
        '<tbody>' + "".join(rows) + '</tbody>'
        '</table></div>'
        '<p class="static-note">' + note + '</p>'
    )


def render_static_overview(ctx, events, vdem_json):
    evs = static_events(events)
    ui, prefix = ctx["ui"], ctx["prefix"]
    body = (
        '<h1>' + hesc(ui["static-overview-title"]) + '</h1>'
        '<p class="static-lede">' + hesc(ui["static-overview-lede"]) + '</p>'
        '<p><a href="' + prefix + '/logbook/">' + hesc(ui["static-overview-logbook-link"]) + '</a> '
        + hesc(ui["static-overview-logbook-trail"]) + '</p>'
        + static_event_counts_table(ctx, evs)
        + static_vdem_table(ctx, vdem_json)
    )
    return static_shell(ctx, "overview", body)


def is_static_ibid(text):
    return re.match(r"^\s*Ibid\.?\s*$", str(text or ""), re.I) is not None


def resolve_static_ibid(n, notes):
    chain, cur, guard = [], n, 0
    while guard < 500:
        guard += 1
        text = notes.get(cur)
        if text is None:
            return None
        if not is_static_ibid(text):
            return {"target": cur, "text": text, "chain": chain}
        chain.append(cur)
        cur -= 1
        if cur < 1:
            return None
    return None


def static_citation_groups(raw, notes):
    nums = []
    for part in str(raw or "").split(";"):
        part = part.strip()
        if part.isdigit():
            nums.append(int(part))
    entries, index = [], {}
    for n in nums:
        text = notes.get(n)
        missing = unresolved = False
        resolved = None
        if text is None:
            key, missing = "x%d" % n, True
        elif is_static_ibid(text):
            resolved = resolve_static_ibid(n, notes)
            if resolved:
                key = "r%d" % resolved["target"]
            else:
                key, unresolved = "x%d" % n, True
        else:
            key, resolved = "r%d" % n, {"text": text}
        if key not in index:
            index[key] = {"nums": [], "text": resolved["text"] if resolved else None,
                          "missing": missing, "unresolved": unresolved}
            entries.append(index[key])
        index[key]["nums"].append(n)
    return nums, entries


def render_static_citations(ctx, raw, notes):
    ui = ctx["ui"]
    nums, entries = static_citation_groups(raw, notes)
    if not nums:
        return '<p class="static-no-cites">' + hesc(ui["cite-no-endnote"]) + '</p>'
    items = []
    for entry in entries:
        nums_label = ", ".join(str(n) for n in entry["nums"])
        if entry["missing"]:
            body = '<span class="cite-text">' + hesc(ui["cite-missing"]) + '</span>'
        elif entry["unresolved"]:
            body = '<span class="cite-text">' + hesc(ui["static-ibid-unresolved"]) + '</span>'
        else:
            body = '<span class="cite-text">' + linkify_static(entry["text"]) + '</span>'
        items.append('<li><span class="cite-num">[%s]</span> %s</li>' % (hesc(nums_label), body))
    return (
        '<details class="event-citations">'
        '<summary>' + hesc(ui["cite-sources-label"]) + ' (' + str(len(nums)) + ')</summary>'
        '<ol class="static-cite-list">' + "".join(items) + '</ol>'
        '</details>'
    )


def render_static_logbook(ctx, events, notes):
    ui = ctx["ui"]
    evs = static_events(events)
    anchors = static_anchors(evs)
    groups = {}
    for rec, anchor in zip(evs, anchors):
        year = int(rec["Date"][:4])
        groups.setdefault(year, []).append((rec, anchor))
    years = sorted(groups)
    year_links = "".join('<li><a href="#event-year-%d">%d</a></li>' % (year, year)
                         for year in years)
    sections = []
    for year in years:
        items = []
        for rec, anchor in groups[year]:
            cat = STATIC_CATMAP.get(rec["Category"], {"plain": rec["Category"], "token": "cites"})
            token = cat["token"]
            badge_style = ("color:var(--c-%s-ink);background:var(--c-%s-tint);"
                           "border-color:color-mix(in srgb, var(--c-%s) 25%%, transparent)"
                           % (token, token, token))
            title, entities_text, summary = ctx["event_text"](rec)
            entities = ""
            if entities_text.strip():
                entities = ('<p class="event-entities"><span>' + hesc(ui["static-key-entities"]) + '</span> '
                            + hesc(entities_text) + '</p>')
            items.append(
                '<li class="event-item"><article class="static-event" id="%s">' % hesc(anchor)
                + '<div class="event-meta">'
                + static_time_html(ctx, rec)
                + '<span class="badge" style="%s">%s</span>' % (badge_style, hesc(ctx["cat_plain"](rec["Category"])))
                + '</div>'
                + '<h3 class="event-title"><a class="event-anchor" href="#%s">%s</a></h3>'
                  % (hesc(anchor), hesc(title))
                + '<p class="event-summary">' + hesc(summary) + '</p>'
                + entities
                + render_static_citations(ctx, rec.get("Citation Numbers", ""), notes)
                + '</article></li>'
            )
        sections.append(
            '<section class="event-year" data-year="%d">' % year
            + '<h2 class="event-year-title" id="event-year-%d">%d</h2>' % (year, year)
            + '<ol role="list" class="event-items">' + "".join(items) + '</ol>'
            + '</section>'
        )
    body = (
        '<h1>' + hesc(ui["register-title"]) + '</h1>'
        '<p class="static-lede">' + hesc(ui["static-logbook-lede"]) + '</p>'
        '<p class="event-list-count">' + hesc(ctx["tr"]("register-count", n=str(len(evs)))) + '</p>'
        '<nav class="event-year-nav" aria-label="' + hesc(ui["event-year-nav"]) + '"><ul role="list">'
        + year_links + '</ul></nav>'
        + "".join(sections)
    )
    return static_shell(ctx, "logbook", body)


def static_fallbacks(ctx, events, notes, vdem_json):
    return {
        "timeline": render_static_home(ctx, events, notes),
        "overview": render_static_overview(ctx, events, vdem_json),
        "logbook": render_static_logbook(ctx, events, notes),
    }


# ------------------------------------------------------------- machine-readable data
# The data endpoints are a deliberate licensing split. The events file carries
# only facts — dates, titles, categories, entities, citation references — which
# copyright does not protect, plus the project's own compilation and arrangement,
# licensed CC BY-SA 4.0. Event summaries are NOT in the data: measured against
# the report corpus they are condensations of Human Rights Watch's expression,
# and CC BY-NC-ND grants no adaptation rights, so they cannot be relicensed.
# The endnotes file is verbatim report text, unmodified, which the license does
# permit for non-commercial redistribution with attribution.


def parse_entity_list(raw):
    """Key Entities as a list: semicolon-separated in the source, an array in the data."""
    return [part.strip() for part in str(raw or "").split(";") if part.strip()]


def parse_citation_numbers(raw):
    """Citation Numbers as a list of integers; an empty cell stays an empty array."""
    return [int(part.strip()) for part in str(raw or "").split(";") if part.strip().isdigit()]


def extract_urls(text):
    """URLs inside a text, trimmed of trailing punctuation the prose wrapped around them."""
    urls = []
    for match in STATIC_URL_RE.finditer(str(text or "")):
        url, _trail = trim_static_url(match.group(0))
        if url:
            urls.append(url)
    return urls


def build_timeline_data(events):
    """The facts-only events dataset: every record deep-links to its logbook anchor."""
    evs = static_events(events)
    anchors = static_anchors(evs)
    records = []
    for rec, anchor in zip(evs, anchors):
        records.append({
            "id": anchor,
            "url": BASE_URL + "/logbook/#" + anchor,
            "date": rec["Date"],
            "datePrecision": rec["Date Precision"],
            "title": rec["Event Title"],
            "category": rec["Category"],
            "keyEntities": parse_entity_list(rec.get("Key Entities")),
            "citations": parse_citation_numbers(rec.get("Citation Numbers")),
        })
    count = len(records)
    return {
        "name": "India's Authoritarian Playbook — timeline events",
        "description": ("Structured factual records for the %d events in the interactive timeline "
                        "at hrw.thecontrarian.in, an independent visual companion to Human Rights "
                        "Watch's report on India's authoritarian turn. Facts only by design: dates, "
                        "titles, categories, key entities and endnote references — event summaries "
                        "are not part of this dataset." % count),
        "homepage": DATA_URL,
        "license": EVENTS_DATA_LICENSE,
        "attribution": ("Mahesh Shantaram — India's Authoritarian Playbook Timeline "
                        "(" + BASE_URL + "/)"),
        "creator": {"name": "Mahesh Shantaram", "url": PERSON_URL},
        "basedOn": {
            "type": "Report",
            "name": "“So What’s This Democracy We’re Talking About?”: Modi’s Authoritarian Playbook in India",
            "url": REPORT_URL,
            "author": "Human Rights Watch",
        },
        "coverage": {
            "start": records[0]["date"],
            "end": records[-1]["date"],
            "note": ("Events from April 2014 onward, matching the interactive record. Sixteen "
                     "earlier background rows exist only in the source repository."),
        },
        "count": count,
        "fields": {
            "id": "Stable identifier, identical to the event's anchor in the logbook page",
            "url": "Canonical deep link to the event in the logbook",
            "date": ("ISO date of the event; when datePrecision is Month or Year the day is always 01 "
                     "padding, and a Year-precision date is meaningful only to its year"),
            "datePrecision": "Exact, Month or Year — how much of the date is meaningful",
            "title": "Short factual title of the event",
            "category": "The timeline's category for the event",
            "keyEntities": "People, institutions and organisations involved, as an array",
            "citations": "Numbers of the report endnotes attached to the event; empty when the report cites none",
        },
        "events": records,
    }


def build_citations_data(notes):
    """The verbatim endnotes dataset, with ibid resolution and extracted source URLs."""
    records = []
    for n in sorted(notes):
        text = notes[n]
        entry = {"number": n, "text": text, "urls": extract_urls(text)}
        if is_static_ibid(text):
            resolved = resolve_static_ibid(n, notes)
            if resolved is not None:
                entry["resolvesTo"] = resolved["target"]
        records.append(entry)
    count = len(records)
    return {
        "name": "Endnotes of “So What’s This Democracy We’re Talking About?”",
        "description": ("The %d endnotes of the Human Rights Watch report, verbatim and "
                        "unmodified, redistributed non-commercially under CC BY-NC-ND 3.0 US "
                        "with attribution. Ibid entries carry resolvesTo, the number of the "
                        "endnote they refer to." % count),
        "homepage": DATA_URL,
        "license": ENDNOTES_DATA_LICENSE,
        "usageInfo": HRW_PERMISSIONS_URL,
        "attribution": "Human Rights Watch",
        "creator": {"name": "Human Rights Watch", "url": "https://www.hrw.org/"},
        "isBasedOn": {
            "type": "Report",
            "name": "“So What’s This Democracy We’re Talking About?”: Modi’s Authoritarian Playbook in India",
            "url": REPORT_URL,
        },
        "count": count,
        "fields": {
            "number": "The endnote's number in the report; events reference these in timeline.json",
            "text": "The endnote text, verbatim and unmodified",
            "urls": "URLs appearing in the endnote text, in order of appearance",
            "resolvesTo": "Present only on Ibid entries: the number of the endnote the ibid refers to",
        },
        "citations": records,
    }


def data_json_text(doc):
    """Serialize a data endpoint deterministically — no timestamps, stable key order."""
    return json.dumps(doc, ensure_ascii=False, indent=2) + "\n"


def human_size(n):
    if n < 1024:
        return "%d bytes" % n
    return "%.0f KB" % (n / 1024.0)


def render_data_page(events, notes, timeline_json, citations_json):
    """The /data/ documentation page: what the data is, its caveats and its licenses."""
    evs = static_events(events)
    ibid_count = sum(1 for n in notes if is_static_ibid(notes[n]))
    first, last = evs[0], evs[-1]
    coverage = "%s %d – %s %d" % (MONTH_NAMES[int(first["Date"][5:7]) - 1], int(first["Date"][:4]),
                                  MONTH_NAMES[int(last["Date"][5:7]) - 1], int(last["Date"][:4]))
    slots = {
        "__EVENT_COUNT__": str(len(evs)),
        "__CITATION_COUNT__": str(len(notes)),
        "__IBID_COUNT__": str(ibid_count),
        "__COVERAGE__": coverage,
        "__TIMELINE_JSON_SIZE__": human_size(len(timeline_json.encode("utf-8"))),
        "__CITATIONS_JSON_SIZE__": human_size(len(citations_json.encode("utf-8"))),
    }
    if not os.path.exists(DATA_TEMPLATE):
        return None
    page = read(DATA_TEMPLATE)
    for slot, value in slots.items():
        page = page.replace(slot, value)
    return page


def hreflang_cluster(ctx, key, lang_ctxs):
    """Every language version of this route, plus x-default pointing at English —
    the standards-based mechanism by which search engines serve the right language."""
    path = PAGE_META[key]["path"]
    links = []
    for other in lang_ctxs:
        href = BASE_URL + other["prefix"] + path
        links.append('<link rel="alternate" hreflang="%s" href="%s" />' % (other["code"], hesc(href)))
    links.append('<link rel="alternate" hreflang="x-default" href="%s" />' % hesc(BASE_URL + path))
    return "\n".join(links)


def render_page(base, key, fallback, multi_page, embedded_packs, page_jsonld, jsonld_nodes,
                ctx=None, lang_ctxs=None):
    """Fill page-specific metadata, structured data, route state and static HTML."""
    meta = PAGE_META[key]
    if ctx is None:   # the standalone file is always English
        ctx = {"code": "en", "dir": "ltr", "prefix": "", "ui": {}, "tr": None}
        title, description = meta["title"], meta["description"]
        og_alt = OG_IMAGE_ALT
    else:
        title, description = page_title_description(ctx, key)
        og_alt = ctx["ui"]["og-image-alt"]
    canonical = BASE_URL + ctx["prefix"] + meta["path"]
    og_image = og_image_for(ctx["code"])
    if multi_page:
        embedded_nodes = jsonld_nodes
    else:
        embedded_nodes = {"timeline": jsonld_nodes["timeline"]}
    replacements = {
        "__HTML_LANG__": ctx["code"] if ctx["code"] != "en" else "en",
        "__HTML_DIR__": ctx["dir"],
        "__PAGE_LANG__": ctx["code"],
        "__HREFLANG_LINKS__": hreflang_cluster(ctx, key, lang_ctxs) if lang_ctxs else "",
        "__PAGE_VIEW__": meta["view"],
        "__PAGE_TITLE__": hesc(title),
        "__META_DESCRIPTION__": hesc(description),
        "__CANONICAL_URL__": hesc(canonical),
        "__OG_URL__": hesc(canonical),
        "__OG_TITLE__": hesc(title),
        "__OG_DESCRIPTION__": hesc(description),
        "__OG_IMAGE__": hesc(og_image),
        "__OG_IMAGE_ALT__": hesc(og_alt),
        "__PAGE_JSONLD__": json_for_script(page_jsonld, indent=2),
        "__PAGE_JSONLD_NODES__": json_for_script(embedded_nodes),
        "__STATIC_FALLBACK__": fallback,
        "__MULTI_PAGE__": "true" if multi_page else "false",
        "__PAGE_DESCRIPTIONS__": json_for_script(page_descriptions_for(ctx)),
        "__EMBEDDED_PACKS__": embedded_packs,
    }
    out = base
    for token, value in replacements.items():
        out = out.replace(token, value)
    return out


def page_descriptions_for(ctx):
    """The runtime view-switcher's meta descriptions, in the page language."""
    if ctx.get("tr") is None:
        return {meta["view"]: meta["description"] for meta in PAGE_META.values()}
    return {PAGE_META[key]["view"]: page_title_description(ctx, key)[1] for key in PAGE_META}


# --------------------------------------------------------------------- checking
class PageParser(HTMLParser):
    """Counts the real elements of the page.

    A textual scan is not good enough: the React DOM bundle contains the string
    "<script>" inside a JavaScript string literal.  A parser resolves the page
    the way a browser does.
    """

    def __init__(self):
        HTMLParser.__init__(self, convert_charrefs=False)
        self.scripts = 0
        self.script_ends = 0
        self.app = ""
        self.in_script = False
        self.in_jsonld = False
        self.jsonld_buffer = []
        self.jsonld_blocks = []
        self.canonicals = []
        self.meta_tags = []

    def handle_starttag(self, tag, attrs):
        attrs_dict = dict(attrs)
        if tag == "script":
            self.scripts += 1
            # only real JavaScript feeds the syntax check — the csv-data
            # block is text/plain and would fail node --check as raw CSV
            self.in_script = not any(a[0] == "type" for a in attrs)
            self.in_jsonld = attrs_dict.get("type", "").lower() == "application/ld+json"
            if self.in_jsonld:
                self.jsonld_buffer = []
        elif tag == "link" and "canonical" in attrs_dict.get("rel", "").split():
            self.canonicals.append(attrs_dict.get("href", ""))
        elif tag == "meta":
            self.meta_tags.append(attrs_dict)

    def handle_endtag(self, tag):
        if tag == "script":
            self.script_ends += 1
            self.in_script = False
            if self.in_jsonld:
                self.jsonld_blocks.append("".join(self.jsonld_buffer))
                self.in_jsonld = False

    def handle_data(self, data):
        if self.in_script:
            self.app += data
        if self.in_jsonld:
            self.jsonld_buffer.append(data)


def is_reference(value, target):
    if isinstance(value, dict):
        return value.get("@id") == target
    if isinstance(value, list):
        return any(is_reference(item, target) for item in value)
    return False


def check_structured_data(parser, problems):
    """Validate the machine-readable entity graph generated into the page."""
    if len(parser.jsonld_blocks) != 1:
        problems.add("output", "the page has %d JSON-LD blocks, expected 1" % len(parser.jsonld_blocks))
        return
    try:
        data = json.loads(parser.jsonld_blocks[0])
    except ValueError as exc:
        problems.add("output", "the JSON-LD block does not parse: %s" % exc)
        return
    if data.get("@context") != "https://schema.org":
        problems.add("output", "the JSON-LD block does not use the schema.org context")
    graph = data.get("@graph")
    if not isinstance(graph, list):
        problems.add("output", "the JSON-LD block has no graph")
        return

    ids = [node.get("@id") for node in graph if isinstance(node, dict) and node.get("@id")]
    if len(ids) != len(set(ids)):
        problems.add("output", "the JSON-LD graph contains duplicate @id values")
    bare_refs = []
    def collect_bare_refs(value):
        if isinstance(value, dict):
            if set(value) == {"@id"}:
                bare_refs.append(value["@id"])
            for child in value.values():
                collect_bare_refs(child)
        elif isinstance(value, list):
            for child in value:
                collect_bare_refs(child)
    collect_bare_refs(graph)
    if bare_refs:
        problems.add("output", "the JSON-LD graph contains untyped @id-only references")
    by_id = {}
    for node in graph:
        if isinstance(node, dict) and node.get("@id"):
            by_id[node["@id"]] = node

    person_id = PERSON_URL + "#mahesh-shantaram"
    hrw_id = "https://www.hrw.org/"
    vdem_id = VDEM_URL + "#organization"
    report_id = REPORT_URL
    dataset_id = VDEM_DOI_URL
    image_id = OG_IMAGE_URL + "#image"
    site_id = BASE_URL + "/#website"
    project_id = BASE_URL + "/#interactive-timeline"
    required = {
        person_id: "Person",
        hrw_id: "NGO",
        vdem_id: "Organization",
        report_id: "Report",
        dataset_id: "Dataset",
        image_id: "ImageObject",
        site_id: "WebSite",
        project_id: "WebApplication",
    }
    for entity_id, entity_type in required.items():
        node = by_id.get(entity_id)
        if node is None:
            problems.add("output", "the JSON-LD graph is missing %s" % entity_id)
        elif node.get("@type") != entity_type:
            problems.add("output", "%s is typed %s, expected %s"
                         % (entity_id, node.get("@type"), entity_type))

    report = by_id.get(report_id, {})
    for prop in ("author", "publisher", "copyrightHolder"):
        if not is_reference(report.get(prop), hrw_id):
            problems.add("output", "the report's %s is not Human Rights Watch" % prop)
    if report.get("license") != "https://creativecommons.org/licenses/by-nc-nd/3.0/us/":
        problems.add("output", "the report license is missing or incorrect")

    for entity_id in (site_id, project_id):
        node = by_id.get(entity_id, {})
        for prop in ("creator", "author", "publisher"):
            if not is_reference(node.get(prop), person_id):
                problems.add("output", "%s has an incorrect %s" % (entity_id, prop))
        if is_reference(node.get("publisher"), hrw_id) or is_reference(node.get("creator"), hrw_id):
            problems.add("output", "%s misattributes the project to Human Rights Watch" % entity_id)

    image = by_id.get(image_id, {})
    for prop in ("creator", "copyrightHolder"):
        if not is_reference(image.get(prop), person_id):
            problems.add("output", "the OpenGraph image has an incorrect %s" % prop)

    webpages = [node for node in graph
                if isinstance(node, dict) and str(node.get("@id", "")).endswith("#webpage")]
    if len(webpages) != 1:
        problems.add("output", "the JSON-LD graph has %d webpage nodes, expected 1" % len(webpages))
        return
    webpage = webpages[0]
    canonical = parser.canonicals[0] if parser.canonicals else ""
    if canonical and webpage.get("url") != canonical:
        problems.add("output", "the JSON-LD webpage URL does not match the canonical URL")
    if webpage.get("@id") != canonical + "#webpage":
        problems.add("output", "the JSON-LD webpage @id does not derive from the canonical URL")
    for prop in ("creator", "author", "publisher"):
        if not is_reference(webpage.get(prop), person_id):
            problems.add("output", "the webpage has an incorrect %s" % prop)

    if webpage.get("@type") == "CollectionPage":
        list_id = canonical + "#event-logbook"
        if not is_reference(webpage.get("mainEntity"), list_id):
            problems.add("output", "the logbook's main entity is not its event list")
        item_list = by_id.get(list_id)
        if item_list is None:
            problems.add("output", "the logbook event ItemList is missing")
        else:
            elements = item_list.get("itemListElement")
            if not isinstance(elements, list):
                problems.add("output", "the logbook ItemList has no itemListElement list")
            else:
                if item_list.get("numberOfItems") != len(elements):
                    problems.add("output", "the logbook ItemList count does not match its elements")
                positions = [item.get("position") for item in elements if isinstance(item, dict)]
                if positions != list(range(1, len(elements) + 1)):
                    problems.add("output", "the logbook ItemList positions are not contiguous")
                for item in elements:
                    if not isinstance(item, dict) or item.get("@type") != "ListItem":
                        problems.add("output", "a logbook list element is not a ListItem")
                        break
                    if not str(item.get("url", "")).startswith(canonical + "#event-"):
                        problems.add("output", "a logbook list element URL does not use an event anchor")
                        break
                    if not item.get("name"):
                        problems.add("output", "a logbook list element has no event name")
                        break
    elif not is_reference(webpage.get("mainEntity"), project_id):
        problems.add("output", "the webpage's main entity is not the interactive timeline project")


def check_data_endpoints(timeline_text, citations_text, data_page, events, notes, problems):
    """The machine-readable endpoints must agree with the sources they serialize."""
    evs = static_events(events)
    anchors = static_anchors(evs)

    def broken_json(where, text):
        try:
            return json.loads(text)
        except ValueError as exc:
            problems.add("data", "%s does not parse as JSON: %s" % (where, exc))
            return None

    forbidden_keys = {"generated", "generatedat", "timestamp", "datemodified", "buildtime"}

    def no_timestamps(value, where):
        """Nothing time-dependent may enter the data: --check byte-compares the output."""
        if isinstance(value, dict):
            for key, child in value.items():
                if str(key).lower() in forbidden_keys:
                    problems.add("data", "%s carries the time-dependent key %r" % (where, key))
                no_timestamps(child, where)
        elif isinstance(value, list):
            for child in value:
                no_timestamps(child, where)

    timeline = broken_json("timeline.json", timeline_text)
    if timeline is not None:
        no_timestamps(timeline, "timeline.json")
        if timeline.get("license") != EVENTS_DATA_LICENSE:
            problems.add("data", "timeline.json does not carry the CC BY-SA 4.0 license")
        records = timeline.get("events")
        if not isinstance(records, list):
            problems.add("data", "timeline.json has no events array")
            records = []
        if timeline.get("count") != len(records) or len(records) != len(evs):
            problems.add("data", "timeline.json count does not match the %d source events" % len(evs))
        if [rec.get("id") for rec in records] != anchors:
            problems.add("data", "timeline.json ids do not match the logbook anchors in order")
        for rec in records:
            keys = set(rec) if isinstance(rec, dict) else set()
            expected = {"id", "url", "date", "datePrecision", "title", "category",
                        "keyEntities", "citations"}
            if keys != expected:
                problems.add("data", "an event record has keys %s, expected exactly %s"
                             % (sorted(keys), sorted(expected)))
                break
            if "summary" in keys or rec.get("summary"):
                problems.add("data", "an event record carries a summary — the dataset is facts-only")
                break
            if rec.get("url") != BASE_URL + "/logbook/#" + str(rec.get("id")):
                problems.add("data", "an event url does not derive from its id")
                break
            if not isinstance(rec.get("keyEntities"), list) or not isinstance(rec.get("citations"), list):
                problems.add("data", "keyEntities and citations must be arrays")
                break
            if rec.get("datePrecision") not in PRECISIONS:
                problems.add("data", "an event carries unexpected datePrecision %r" % rec.get("datePrecision"))
                break

    citations = broken_json("citations.json", citations_text)
    if citations is not None:
        no_timestamps(citations, "citations.json")
        if citations.get("license") != ENDNOTES_DATA_LICENSE:
            problems.add("data", "citations.json does not carry the CC BY-NC-ND 3.0 US license")
        if citations.get("usageInfo") != HRW_PERMISSIONS_URL:
            problems.add("data", "citations.json does not carry the HRW permissions link")
        records = citations.get("citations")
        if not isinstance(records, list):
            problems.add("data", "citations.json has no citations array")
            records = []
        if [rec.get("number") for rec in records] != sorted(notes):
            problems.add("data", "citations.json numbering does not match the source endnotes")
        for rec in records:
            if not isinstance(rec, dict):
                problems.add("data", "a citation record is not an object")
                break
            text = notes.get(rec.get("number"), "")
            if is_static_ibid(text):
                resolved = resolve_static_ibid(rec["number"], notes)
                if resolved is None:
                    problems.add("data", "ibid endnote %d does not resolve" % rec["number"])
                    break
                if rec.get("resolvesTo") != resolved["target"]:
                    problems.add("data", "ibid endnote %d resolves to the wrong target" % rec["number"])
                    break
            elif "resolvesTo" in rec:
                problems.add("data", "endnote %d is not an ibid but carries resolvesTo" % rec.get("number"))
                break
            if rec.get("text") != text:
                problems.add("data", "endnote %d text is not verbatim" % rec.get("number"))
                break
            if rec.get("urls") != extract_urls(text):
                problems.add("data", "endnote %d urls do not match the extraction" % rec.get("number"))
                break

    for slot in re.findall(r"__[A-Z_]+__", data_page):
        problems.add("data", "the data page carries unfilled slot %s" % slot)
    if len(re.findall(r"<h1[\s>]", data_page)) != 1:
        problems.add("data", "the data page does not have exactly one h1")
    if data_page.count('rel="canonical"') != 1 or (DATA_URL) not in data_page:
        problems.add("data", "the data page canonical is missing or wrong")
    for needle in ('href="/data/timeline.json"', 'href="/data/citations.json"'):
        if needle not in data_page:
            problems.add("data", "the data page does not link %s" % needle)

    headers_path = os.path.join(ASSETS, "_headers")
    headers = read(headers_path) if os.path.exists(headers_path) else ""
    cors_block = re.search(r"^/data/\*\s*\n(?:\s{2,}.+\n?)+", headers, re.M)
    if not cors_block or "Access-Control-Allow-Origin: *" not in cors_block.group(0):
        problems.add("data", "_headers has no /data/* block allowing cross-origin access")


def check_output(html, problems):
    """The built page must be complete and syntactically valid."""
    if html is None:
        return
    for slot in list(SLOTS) + ["__APP__", "__CITATIONS__", "__CITE_EVENTS__", "__EVENT_ANCHORS__", "__CSV__",
                               "__VDEM__", "__STR_EN__", "__I18N_V__", "__LANGS__", "__EMBEDDED_PACKS__",
                               "__PAGE_VIEW__", "__PAGE_TITLE__", "__META_DESCRIPTION__",
                               "__CANONICAL_URL__", "__OG_URL__", "__OG_TITLE__", "__OG_DESCRIPTION__",
                               "__STATIC_FALLBACK__", "__MULTI_PAGE__", "__PAGE_DESCRIPTIONS__",
                               "__OG_IMAGE_ALT__", "__PAGE_JSONLD__", "__PAGE_JSONLD_NODES__"]:
        if slot in html:
            problems.add("output", "placeholder %s was not filled in" % slot)
    if not html.lstrip().startswith("<!DOCTYPE html>"):
        problems.add("output", "the page does not start with a doctype")
    p = PageParser()
    try:
        p.feed(html)
    except Exception as exc:
        problems.add("output", "the page does not parse: %s" % exc)
        return
    if len(p.canonicals) != 1:
        problems.add("output", "the page has %d canonical links, expected 1" % len(p.canonicals))
    authors = [m.get("content", "") for m in p.meta_tags if m.get("name") == "author"]
    if authors != ["Mahesh Shantaram"]:
        problems.add("output", "the page does not carry exactly one Mahesh Shantaram author meta")
    site_names = [m.get("content", "") for m in p.meta_tags if m.get("property") == "og:site_name"]
    if site_names != [SITE_NAME]:
        problems.add("output", "the page does not identify the independent project as og:site_name")
    twitter_sites = [m.get("content", "") for m in p.meta_tags if m.get("name") == "twitter:site"]
    twitter_creators = [m.get("content", "") for m in p.meta_tags if m.get("name") == "twitter:creator"]
    if twitter_sites != ["@thecontrarian"] or twitter_creators != ["@thecontrarian"]:
        problems.add("output", "the page does not carry the correct Twitter site and creator")
    check_structured_data(p, problems)
    if p.scripts != 8:
        problems.add("output", "the page has %d script elements, expected 8" % p.scripts)
    if p.script_ends != 8:
        problems.add("output", "the page closes %d script elements, expected 8" % p.script_ends)
    node = shutil.which("node")
    if node:
        fd, tmp = tempfile.mkstemp(suffix=".js")
        try:
            with io.open(fd, "w", encoding="utf-8") as f:
                f.write(p.app)
            r = subprocess.run([node, "--check", tmp], capture_output=True, text=True)
            if r.returncode != 0:
                problems.add("output", "the app script is not valid JavaScript:\n%s"
                             % r.stderr.strip()[:800])
        finally:
            os.unlink(tmp)
    else:
        print("  note   node is not installed, skipped the JavaScript syntax check")


# ------------------------------------------------------------------------- main
def run(check_only=False):
    problems = Problems()
    events, events_raw = parse_events(problems)
    notes, _, cite_meta = parse_citations(problems)
    used = check_references(events, notes, problems)
    vdem_json = parse_vdem(problems)

    base_html = None
    standalone = None
    pages = {}
    if not len(problems):
        base_html = build_html(events, events_raw, notes, cite_meta, vdem_json, problems)
        if base_html is not None:
            # ---- the language loop: every supported language gets its own set
            # of pages, English at the unprefixed root, the rest under /<code>/.
            # Each renders its static fallback, head metadata and structured
            # data in its own language, so a reader without JavaScript — or a
            # search crawler — meets a complete page in that language.
            strings_en = json.loads(read(os.path.join(I18N, "strings.en.json")))
            date_formats = load_date_formats(problems)
            pack_texts = {}
            packs_obj = {}
            if os.path.isdir(I18N):
                for name in sorted(os.listdir(I18N)):
                    if name in ("strings.en.json", "date-formats.json") or not name.endswith(".json"):
                        continue
                    try:
                        packs_obj[name[:-5]] = json.loads(read(os.path.join(I18N, name)))
                    except ValueError:
                        pass
            lang_ctxs = [make_locale_ctx("en", "ltr", strings_en, None, date_formats)]
            for code, _native, direction in LANG_META:
                if code in packs_obj:
                    lang_ctxs.append(make_locale_ctx(code, direction, strings_en, packs_obj[code], date_formats))

            en_ctx = lang_ctxs[0]
            en_fallbacks = static_fallbacks(en_ctx, events, notes, vdem_json)
            en_jsonld_graphs, en_jsonld_nodes = structured_data(events, en_ctx)
            # the standalone file is the whole paper in one document: fonts
            # travel inside it as data, and every advertised language pack is
            # embedded, so it opens from disk with no network at all. the
            # hosted copies stay lean and fetch packs once per switch
            # under file:// every root-relative link in the fallback is broken, so
            # the standalone points its navigation and content links at the hosted site
            standalone_fallback = en_fallbacks["timeline"].replace('href="/', 'href="' + BASE_URL + '/')
            standalone = render_page(base_html, "timeline", standalone_fallback, False,
                                     json_for_script(packs_obj), en_jsonld_graphs["timeline"],
                                     en_jsonld_nodes)
            for ctx in lang_ctxs:
                if ctx["code"] == "en":
                    fallbacks, jsonld_graphs, jsonld_nodes = en_fallbacks, en_jsonld_graphs, en_jsonld_nodes
                else:
                    fallbacks = static_fallbacks(ctx, events, notes, vdem_json)
                    jsonld_graphs, jsonld_nodes = structured_data(events, ctx)
                for key in ("timeline", "overview", "logbook"):
                    pages[(ctx["code"], key)] = render_page(
                        base_html, key, fallbacks[key], True, "{}",
                        jsonld_graphs[key], jsonld_nodes, ctx=ctx, lang_ctxs=lang_ctxs)
            for fn in ("fraunces.woff2", "dm-sans.woff2", "jetbrains-mono.woff2"):
                fp = os.path.join(ASSETS, fn)
                if not os.path.isfile(fp):
                    problems.add("standalone", "font %s is missing — the file cannot carry its fonts"
                                 % fn)
                    continue
                with open(fp, "rb") as f:
                    uri = "data:font/woff2;base64," + base64.b64encode(f.read()).decode("ascii")
                standalone = standalone.replace("url(/%s)" % fn, "url(%s)" % uri)
            logo_path = os.path.join(ASSETS, "vdem-logo.png")
            if not os.path.isfile(logo_path):
                problems.add("standalone", "vdem-logo.png is missing — the file cannot carry the source mark")
            else:
                with open(logo_path, "rb") as f:
                    uri = "data:image/png;base64," + base64.b64encode(f.read()).decode("ascii")
                standalone = standalone.replace('src="/vdem-logo.png"', 'src="%s"' % uri)
            standalone = re.sub(r'<link rel="preload" href="/[a-z-]+\.woff2"[^>]*/>\n?', "", standalone)
        check_output(standalone, problems)
        for page_key in sorted(pages):
            check_output(pages.get(page_key), problems)

    # the sitemap is generated rather than maintained: 3 routes times the
    # supported languages, each fully annotated with the alternate cluster
    sitemap = None
    if not len(problems) and base_html is not None:
        sitemap = build_sitemap(lang_ctxs)
        try:
            import xml.etree.ElementTree as ET
            root = ET.fromstring(sitemap)
            ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
            entries = root.findall(ns + "url")
            expected = 3 * len(lang_ctxs)
            if len(entries) != expected:
                problems.add("output", "the sitemap has %d entries, expected %d"
                             % (len(entries), expected))
        except Exception as exc:
            problems.add("output", "the sitemap is not well-formed XML: %s" % exc)

    # every advertised language must carry its share graphic — the pages already
    # reference /og/<code>.png, so a missing render is a broken card in every
    # share sheet, invisible to the html validation above
    if not len(problems) and base_html is not None:
        for ctx in lang_ctxs:
            og_rel = "og.png" if ctx["code"] == "en" else "og/%s.png" % ctx["code"]
            if not os.path.isfile(os.path.join(ASSETS, og_rel)):
                problems.add("output", "the %s share graphic assets/%s is missing — render it with: python3 build/render_og.py %s"
                             % (ctx["code"], og_rel, ctx["code"]))

    # the data endpoints stand apart from the app pages: they depend only on the
    # source tables, and their validation compares them against those tables directly
    if not static_events(events):
        problems.add("data", "no events fall on or after %s — the interactive record is empty" % MIN_DATE)
    timeline_data = citations_data = data_page = None
    if not len(problems):
        timeline_data = data_json_text(build_timeline_data(events))
        citations_data = data_json_text(build_citations_data(notes))
        data_page = render_data_page(events, notes, timeline_data, citations_data)
        if data_page is None:
            problems.add("data", "the template %s is missing" % os.path.relpath(DATA_TEMPLATE, ROOT))
        else:
            check_data_endpoints(timeline_data, citations_data, data_page, events, notes, problems)

    if len(problems):
        print("BUILD FAILED — %d problem(s):" % len(problems))
        problems.report()
        return 1

    route_file = {"timeline": "index.html", "overview": "overview/index.html",
                  "logbook": "logbook/index.html"}
    outputs = [
        (OUT_HTML, standalone),
        (os.path.join(PUBLIC_DIR, "sitemap.xml"), sitemap),
        (PUBLIC_DATA_HTML, data_page),
        (PUBLIC_TIMELINE_JSON, timeline_data),
        (PUBLIC_CITATIONS_JSON, citations_data),
    ]
    for (code, key), body in sorted(pages.items()):
        if code == "en":
            page_path = os.path.join(PUBLIC_DIR, route_file[key])
        else:
            page_path = os.path.join(PUBLIC_DIR, code, route_file[key])
        outputs.append((page_path, body))
    outputs = tuple(outputs)

    if check_only:
        stale = []
        for path, body in outputs:
            if not os.path.exists(path):
                stale.append("%s is missing" % os.path.relpath(path, ROOT))
            elif read(path) != body:
                stale.append("%s is stale — run the build" % os.path.relpath(path, ROOT))
        if not os.path.exists(OUT_MD):
            stale.append("%s is missing" % os.path.relpath(OUT_MD, ROOT))
        elif read(OUT_MD) != build_markdown(events, problems):
            stale.append("%s is stale — run the build" % os.path.relpath(OUT_MD, ROOT))
        if stale:
            print("BUILD CHECK FAILED:")
            for s in stale:
                print("  -", s)
            return 1
        print("sources are clean: %d events, %d endnotes, %d of them cited"
              % (len(events), len(notes), len(used)))
        return 0

    md = build_markdown(events, problems)
    if len(problems):
        print("BUILD FAILED — %d problem(s):" % len(problems))
        problems.report()
        return 1

    for path, body in outputs:
        if body is None:
            continue
        directory = os.path.dirname(path)
        if not os.path.isdir(directory):
            os.makedirs(directory)
        atomic_write(path, body)
    atomic_write(OUT_MD, md)
    # brand assets (favicon, OG image) are committed under build/assets and
    # served from the site root alongside index.html
    if os.path.isdir(ASSETS):
        for name in sorted(os.listdir(ASSETS)):
            src = os.path.join(ASSETS, name)
            if os.path.isfile(src):
                shutil.copyfile(src, os.path.join(PUBLIC_DIR, name))
        # the per-language share graphics live one level down, mirrored to /og/
        og_src = os.path.join(ASSETS, "og")
        if os.path.isdir(og_src):
            og_out = os.path.join(PUBLIC_DIR, "og")
            if not os.path.isdir(og_out):
                os.makedirs(og_out)
            for name in sorted(os.listdir(og_src)):
                src = os.path.join(og_src, name)
                if os.path.isfile(src):
                    shutil.copyfile(src, os.path.join(og_out, name))
    # language packs are served from /i18n/ and fetched once per switch
    if os.path.isdir(I18N):
        pack_dir = os.path.join(PUBLIC_DIR, "i18n")
        if not os.path.isdir(pack_dir):
            os.makedirs(pack_dir)
        for name in sorted(os.listdir(I18N)):
            src = os.path.join(I18N, name)
            if name in ("strings.en.json", "date-formats.json") or not name.endswith(".json") or not os.path.isfile(src):
                continue
            shutil.copyfile(src, os.path.join(pack_dir, name))
    print("wrote %s (%d bytes)" % (os.path.relpath(OUT_HTML, ROOT), len(standalone)))
    print("wrote %s (%d events)" % (os.path.relpath(OUT_MD, ROOT), len(events)))
    for path, body in outputs[1:]:
        print("wrote %s (%d bytes, the copy the Worker serves)"
              % (os.path.relpath(path, ROOT), len(body)))
    print("      %d endnotes, %d of them cited by %d events"
          % (len(notes), len(used), sum(1 for e in events if e["Citation Numbers"].strip())))
    return 0


def watch():
    """Rebuild whenever either source CSV changes."""
    print("watching %s and %s — Ctrl-C to stop"
          % (os.path.basename(EVENTS_CSV), os.path.basename(CITES_CSV)))
    stamp = {}
    for p in (EVENTS_CSV, CITES_CSV):
        try:
            stamp[p] = os.path.getmtime(p)
        except OSError:
            stamp[p] = None
    while True:
        time.sleep(0.5)
        changed = []
        for p in (EVENTS_CSV, CITES_CSV):
            try:
                m = os.path.getmtime(p)
            except OSError:
                m = None
            if m != stamp[p]:
                stamp[p] = m
                changed.append(os.path.basename(p))
        if changed:
            print("\n%s changed — rebuilding" % ", ".join(changed))
            run()


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--check", action="store_true",
                    help="validate the sources without writing anything")
    ap.add_argument("--watch", action="store_true",
                    help="rebuild whenever a source CSV changes")
    args = ap.parse_args()
    if args.watch:
        watch()
        return 0
    return run(check_only=args.check)


if __name__ == "__main__":
    sys.exit(main())
