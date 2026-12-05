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
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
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
PUBLIC_HTML = os.path.join(ROOT, "public", "index.html")   # what the Worker serves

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


def build_html(events_raw, notes, cite_meta, vdem_json, problems):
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
            if name == "strings.en.json" or not name.endswith(".json"):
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

    LANG_META = [
        ("as", "অসমীয়া", "ltr"), ("bn", "বাংলা", "ltr"), ("gu", "ગુજરાતી", "ltr"),
        ("hi", "हिन्दी", "ltr"), ("kn", "ಕನ್ನಡ", "ltr"), ("ml", "മലയാളം", "ltr"),
        ("mr", "मराठी", "ltr"), ("or", "ଓଡ଼ିଆ", "ltr"), ("pa", "ਪੰਜਾਬੀ", "ltr"),
        ("ta", "தமிழ்", "ltr"), ("te", "తెలుగు", "ltr"), ("ur", "اردو", "rtl"),
    ]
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

    out = template
    for slot, body in assets.items():
        out = out.replace(slot, body, 1)
    out = out.replace("__APP__", app, 1)
    out = out.replace("__CITATIONS__", cites_json, 1)
    out = out.replace("__CITE_EVENTS__", cite_events_json, 1)
    out = out.replace("__CSV__", events_raw, 1)
    out = out.replace("__VDEM__", vdem_json, 1)
    out = out.replace("__STR_EN__", strings_json, 1)
    out = out.replace("__I18N_V__", i18n_version, 1)
    out = out.replace("__LANGS__", langs_json, 1)
    return out


def build_markdown(events, problems):
    """The events as a markdown table, for spreadsheets and plotting."""
    def esc(s):
        return s.replace("|", "\\|").replace("\r", " ").replace("\n", " ")
    lines = ["| " + " | ".join(EVENT_COLUMNS) + " |",
             "|" + "|".join(["---"] * len(EVENT_COLUMNS)) + "|"]
    for rec in events:
        lines.append("| " + " | ".join(esc(rec[c]) for c in EVENT_COLUMNS) + " |")
    return "\n".join(lines) + "\n"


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

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            self.scripts += 1
            # only real JavaScript feeds the syntax check — the csv-data
            # block is text/plain and would fail node --check as raw CSV
            self.in_script = not any(a[0] == "type" for a in attrs)

    def handle_endtag(self, tag):
        if tag == "script":
            self.script_ends += 1
            self.in_script = False

    def handle_data(self, data):
        if self.in_script:
            self.app += data


def check_output(html, problems):
    """The built page must be complete and syntactically valid."""
    if html is None:
        return
    for slot in list(SLOTS) + ["__APP__", "__CITATIONS__", "__CITE_EVENTS__", "__CSV__",
                               "__VDEM__", "__STR_EN__", "__I18N_V__", "__LANGS__", "__EMBEDDED_PACKS__"]:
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
    if p.scripts != 7:
        problems.add("output", "the page has %d script elements, expected 7" % p.scripts)
    if p.script_ends != 7:
        problems.add("output", "the page closes %d script elements, expected 7" % p.script_ends)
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

    html = None
    standalone = None
    if not len(problems):
        html = build_html(events_raw, notes, cite_meta, vdem_json, problems)
        if html is not None:
            # the standalone file is the whole paper in one document: fonts
            # travel inside it as data, and every advertised language pack is
            # embedded, so it opens from disk with no network at all. the
            # hosted copy stays lean and fetches packs once per switch
            packs_obj = {}
            if os.path.isdir(I18N):
                for name in sorted(os.listdir(I18N)):
                    if name == "strings.en.json" or not name.endswith(".json"):
                        continue
                    try:
                        packs_obj[name[:-5]] = json.loads(read(os.path.join(I18N, name)))
                    except ValueError:
                        pass
            standalone = html.replace("__EMBEDDED_PACKS__",
                                      json.dumps(packs_obj, ensure_ascii=False), 1)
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
            html = html.replace("__EMBEDDED_PACKS__", "{}", 1)
        check_output(html, problems)
        check_output(standalone, problems)

    if len(problems):
        print("BUILD FAILED — %d problem(s):" % len(problems))
        problems.report()
        return 1

    if check_only:
        stale = []
        for path, body in ((OUT_HTML, standalone), (PUBLIC_HTML, html)):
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

    atomic_write(OUT_HTML, standalone)
    atomic_write(OUT_MD, md)
    # the Worker serves public/ — keep the deploy copy in step with the page
    if not os.path.isdir(os.path.dirname(PUBLIC_HTML)):
        os.makedirs(os.path.dirname(PUBLIC_HTML))
    atomic_write(PUBLIC_HTML, html)
    # brand assets (favicon, OG image) are committed under build/assets and
    # served from the site root alongside index.html
    if os.path.isdir(ASSETS):
        for name in sorted(os.listdir(ASSETS)):
            src = os.path.join(ASSETS, name)
            if os.path.isfile(src):
                shutil.copyfile(src, os.path.join(os.path.dirname(PUBLIC_HTML), name))
    # language packs are served from /i18n/ and fetched once per switch
    if os.path.isdir(I18N):
        pack_dir = os.path.join(os.path.dirname(PUBLIC_HTML), "i18n")
        if not os.path.isdir(pack_dir):
            os.makedirs(pack_dir)
        for name in sorted(os.listdir(I18N)):
            src = os.path.join(I18N, name)
            if name == "strings.en.json" or not name.endswith(".json") or not os.path.isfile(src):
                continue
            shutil.copyfile(src, os.path.join(pack_dir, name))
    print("wrote %s (%d bytes)" % (os.path.relpath(OUT_HTML, ROOT), len(html)))
    print("wrote %s (%d events)" % (os.path.relpath(OUT_MD, ROOT), len(events)))
    print("wrote %s (the copy the Worker serves)" % os.path.relpath(PUBLIC_HTML, ROOT))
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
