#!/usr/bin/env python3
"""Render the per-language OpenGraph graphics.

The share image is a small piece of typesetting, not a generated asset: the
template in og.html is filled with the pack's own translations — the same
strings the page's og-image-alt uses — and captured at exactly 1200×630 with
the playwright CLI. English keeps the canonical assets/og.png path; every
other language writes assets/og/<code>.png, which the build copies into
public/og/ and the per-language pages reference in their og:image meta.

Usage: python3 build/render_og.py [lang ...]     (default: all)

The renders are committed artifacts, like the fonts: re-run only when the
translations or the template change. Requires the playwright CLI on PATH.
"""
import html as html_lib
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.path.dirname(os.path.abspath(__file__))
I18N = os.path.join(BUILD, "i18n")
ASSETS = os.path.join(BUILD, "assets")

# scripts without lettercase have no use for uppercase tracking, and latin
# letter-spacing saws through akshara boundaries — the non-latin passes drop
# the tracking and set the quote a little smaller, because the translations
# run longer than the english they replace
LATIN_EXTRA = ""
INDIC_EXTRA = """
  .kicker,.foot{letter-spacing:.02em}
  .q .qt{font-size:44px;letter-spacing:0}
  .foot .line1{letter-spacing:.04em}
  .foot .line2{letter-spacing:.03em}
"""


def esc(text):
    return html_lib.escape(text, quote=False)


def render_html(template, strings):
    out = template
    out = out.replace("__OG_LANG__", strings["code"])
    out = out.replace("__OG_DIR__", strings["dir"])
    out = out.replace("__OG_KICKER__", esc(strings["ui"]["static-kicker"]))
    out = out.replace("__OG_TITLE__", esc(strings["ui"]["og-report-title"]))
    out = out.replace("__OG_LINE1__", esc(strings["ui"]["og-line1"]))
    out = out.replace("__OG_LINE2__", esc(strings["ui"]["og-line2"]))
    out = out.replace("__OG_EXTRA_CSS__", LATIN_EXTRA if strings["code"] == "en" else INDIC_EXTRA)
    return out


def capture(html_text, out_path, playwright):
    """One 1200×630 capture through the playwright CLI, via a temp file —
    the vendor fonts resolve relative to og.html, so the copy lands beside it."""
    tmp = os.path.join(BUILD, ".og-render-tmp.html")
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(html_text)
    try:
        cmd = [playwright, "screenshot", "--viewport-size=1200,630",
               "--wait-for-timeout=900", "file://" + os.path.abspath(tmp), out_path]
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        if r.returncode != 0:
            raise RuntimeError("playwright screenshot failed: %s" % (r.stderr or r.stdout)[:400])
    finally:
        os.unlink(tmp)


def main():
    playwright = shutil.which("playwright")
    if not playwright:
        print("playwright CLI not found on PATH — install it or render manually", file=sys.stderr)
        return 1
    template = open(os.path.join(BUILD, "og.html"), encoding="utf-8").read()
    if "__OG_KICKER__" not in template:
        print("build/og.html is not the parameterized template", file=sys.stderr)
        return 1

    strings_en = json.load(open(os.path.join(I18N, "strings.en.json"), encoding="utf-8"))
    wanted = set(sys.argv[1:])

    jobs = [("en", "ltr", {"ui": strings_en, "code": "en", "dir": "ltr"})]
    for name in sorted(os.listdir(I18N)):
        if name in ("strings.en.json", "date-formats.json") or not name.endswith(".json"):
            continue
        pack = json.load(open(os.path.join(I18N, name), encoding="utf-8"))
        jobs.append((pack["code"], pack.get("dir", "ltr"),
                     {"ui": {**{k: v for k, v in strings_en.items() if not k.startswith("_")},
                             **pack.get("ui", {})},
                      "code": pack["code"], "dir": pack.get("dir", "ltr")}))

    outdir = os.path.join(ASSETS, "og")
    os.makedirs(outdir, exist_ok=True)
    done = []
    for code, _dir, strings in jobs:
        if wanted and code not in wanted:
            continue
        missing = [k for k in ("static-kicker", "og-report-title", "og-line1", "og-line2")
                   if k not in strings["ui"]]
        if missing:
            print("%s: missing translations %s — skipped" % (code, missing), file=sys.stderr)
            continue
        out_path = os.path.join(ASSETS, "og.png") if code == "en" else os.path.join(outdir, code + ".png")
        capture(render_html(template, strings), out_path, playwright)
        done.append((code, out_path))
        print("rendered %s -> %s" % (code, os.path.relpath(out_path, ROOT)))
    print("%d image(s)" % len(done))
    return 0


if __name__ == "__main__":
    sys.exit(main())
