
(function () {
  "use strict";
  var React = window.React, ReactDOM = window.ReactDOM, htm = window.htm;
  var html = htm.bind(React.createElement);
  var useState = React.useState, useMemo = React.useMemo, useRef = React.useRef,
      useEffect = React.useEffect, useLayoutEffect = React.useLayoutEffect,
      useCallback = React.useCallback;

  /* ------------------------------------------------------------------ *
   * Endnotes, verbatim from the report's endnotes section.
   * Citation_Number -> footnote text (exactly as printed in the report).
   * ------------------------------------------------------------------ */
  var CITATIONS = __CITATIONS__;
  var CITE_EVENTS = __CITE_EVENTS__;
  var CITE_TOTAL = Object.keys(CITATIONS).length;

  /* runtime event id ("e<csv row>") -> the logbook anchor the static pages
     and the published JSON use, so deep links survive the React handover.
     computed at build time from the source rows; display language never
     touches it. */
  var EVENT_ANCHORS = __EVENT_ANCHORS__;

  /* V-Dem v16, India: one expert-coded score per year per lane, all on the
     same [0, 1] scale. The background curves and the Democracy Index track
     read it; the extract lives in src/data and the build validates it. */
  var VDEM = __VDEM__;

  /* ------------------------------------------------------------------ *
   * i18n — English is baked in; every other language arrives as a small
   * pack fetched once and cached. T holds the active UI strings, the
   * category map is reworded in place, and event text swaps onto the
   * same objects, so a language change re-renders without re-laying
   * out the timeline: scroll position simply survives.
   * ------------------------------------------------------------------ */
  var STR_EN = __STR_EN__;
  var I18N_V = "__I18N_V__";
  /* the standalone file carries its language packs inside itself; the
     hosted page leaves this empty and fetches them instead */
  var EMBEDDED_PACKS = __EMBEDDED_PACKS__;
  var T = STR_EN;

  /* the menu offers only languages whose packs actually published —
     the build bakes the list, so a half-translated language never
     appears in the menu to 404 on a reader */
  var LANGS = __LANGS__;

  /* FNV-1a — the same hash the translation pipeline computes in Python,
     so a pack can look an event up by its source text, not its row number:
     inserting rows in 2027 invalidates nothing */
  function hkey(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16);
  }

  /* pack application is module state, not component state: T, the category
     names and the date formatters are module-wide, so the boot sequence can
     apply a pack before the first render — a language page never shows a
     frame of english underneath the reader's own language */
  function applyPack(pack) {
    var merged = {};
    var k;
    for (k in STR_EN) if (k.charAt(0) !== "_") merged[k] = STR_EN[k];
    if (pack && pack.ui) for (k in pack.ui) if (k.charAt(0) !== "_") merged[k] = pack.ui[k];
    T = merged;
    CATS.forEach(function (c) {
      if (!c._en) c._en = { plain: c.plain, short: c.short, gloss: c.gloss };
      var tr = pack && pack.cats ? pack.cats[c.key] : null;
      c.plain = tr && tr.plain || c._en.plain;
      c.short = tr && tr.short || c._en.short;
      c.gloss = tr && tr.gloss || c._en.gloss;
    });
    setupFmt(pack ? pack.code : "en-GB");
  }

  function applyEventText(evs, pack) {
    evs.forEach(function (ev) {
      if (!ev._en) return;
      var tr = pack && pack.events ? pack.events[ev._key] : null;
      ev.title = tr && tr.t || ev._en.title;
      ev.summary = tr && tr.s || ev._en.summary;
      ev.entities = tr && tr.k || ev._en.entities;
    });
  }

  /* the pack the boot sequence fetched for this page's own language, applied
     before first render — null on english pages, the standalone, or failure */
  var BOOT_PACK = null;

  function fill(tpl, vars) {
    return String(tpl == null ? "" : tpl).replace(/\{(\w+)\}/g, function (m, k) {
      return vars && vars[k] != null ? vars[k] : m;
    });
  }

  function fillNodes(tpl, vars) {
    return String(tpl == null ? "" : tpl).split(/(\{\w+\})/g).map(function (part) {
      var m = /^\{(\w+)\}$/.exec(part);
      return m && vars && vars[m[1]] != null ? vars[m[1]] : part;
    });
  }

  function documentTitleFor(view) {
    if (view === "overview") return T["overview-open"] + " | " + T["document-title"];
    if (view === "register") return T["view-register"] + " | " + T["document-title"];
    return T["document-title"];
  }

  /* dates ride Intl, so months, ordering and digits are whatever the
     locale says they are. English pins itself to en-GB: "5 August 2024",
     which is what the timeline has always shown */
  var FMT = null;
  function setupFmt(locale) {
    /* Latin digits throughout: sarvam-translate renders numerals in Latin
       script inside the body text, so the dates follow — mixed digit systems
       on one page read as a mistake, and Latin digits dominate contemporary
       Indian newsprint in every script */
    if (locale !== "en-GB" && locale.indexOf("-u-") === -1) locale = locale + "-u-nu-latn";
    try {
      FMT = {
        full: new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
        monthYear: new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }),
        year: new Intl.DateTimeFormat(locale, { year: "numeric", timeZone: "UTC" }),
        num: new Intl.NumberFormat(locale)
      };
    } catch (e) {
      setupFmt("en-GB");
    }
  }
  setupFmt("en-GB");

  function fmtDateUTC(y, m, d, precision) {
    var t = Date.UTC(y, m - 1, d || 1);
    if (precision === "Year") return FMT.year.format(t);
    if (precision === "Month") return FMT.monthYear.format(t);
    return FMT.full.format(t);
  }
  function fmtYearNum(y) { return FMT.year.format(Date.UTC(y, 0, 1)); }
  function fmtMonthYear(abs) {
    return FMT.monthYear.format(Date.UTC(Math.floor(abs / 12), abs % 12, 1));
  }

  var URL_RE = /https?:\/\/[^\s<>"\u201d]+/g;

  function trimUrl(u) { return u.replace(/[.,;:]+$/, ""); }

  /* one extractor for every surface: parentheses inside the address survive
     (endnote 330's "(amendment)" is part of the filename); a closing paren
     that was never opened inside the address is sentence punctuation */
  function extractFirstUrl(text) {
    var m = String(text || "").match(/https?:\/\/[^\s<>"\u201d]+/);
    if (!m) return "";
    var u = m[0];
    var ap = u.indexOf("(accessed");
    if (ap > -1) u = u.slice(0, ap);
    u = u.replace(/[.,;:]+$/, "");
    while (u.length > 1 && u.charAt(u.length - 1) === ")" &&
           u.split(")").length - 1 > u.split("(").length - 1) {
      u = u.slice(0, -1);
    }
    return u;
  }

  function linkify(text) {
    var s = (text == null ? "" : String(text));
    var out = [], last = 0, seq = 0, m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(s)) !== null) {
      var raw = m[0], extra = "";
      var p = raw.indexOf("(accessed");
      if (p > -1) { extra = raw.slice(p); raw = raw.slice(0, p); }
      var u = raw.replace(/[.,;:]+$/, "");
      while (u.length > 1 && u.charAt(u.length - 1) === ")" &&
             u.split(")").length - 1 > u.split("(").length - 1) {
        u = u.slice(0, -1);
      }
      extra = raw.slice(u.length) + extra;
      if (m.index > last) out.push(html`<span key=${"t" + (seq++)}>${s.slice(last, m.index)}</span>`);
      if (u) out.push(html`<a key=${"u" + (seq++)} class="cite-link" href=${u} target="_blank" rel="noopener noreferrer">${u}<span class="sr-only"> ${T["opens-new-tab"]}</span></a>`);
      if (extra) out.push(html`<span key=${"t" + (seq++)}>${extra}</span>`);
      last = m.index + m[0].length;
      if (m[0].length === 0) URL_RE.lastIndex++;
    }
    if (last < s.length) out.push(html`<span key=${"t" + (seq++)}>${s.slice(last)}</span>`);
    return out;
  }

  function isIbid(txt) { return /^\s*Ibid\.?\s*$/i.test(String(txt || "")); }

  function radioGroupKey(e) {
    if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "Home", "End"].indexOf(e.key) < 0) return;
    var radios = [].slice.call(e.currentTarget.querySelectorAll('[role="radio"]')).filter(function (el) { return !el.disabled; });
    if (!radios.length) return;
    var idx = radios.indexOf(document.activeElement);
    if (idx < 0) idx = radios.findIndex(function (el) { return el.getAttribute("aria-checked") === "true"; });
    if (idx < 0) idx = 0;
    var next = idx;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (idx + 1) % radios.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (idx - 1 + radios.length) % radios.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = radios.length - 1;
    e.preventDefault();
    radios[next].focus();
    radios[next].click();
  }

  /* Break a verbatim endnote into typographic segments: quoted titles in
     italic serif, URLs and access dates quiet and small. The text itself is
     never altered — only its dress. */
  var CITE_TOKEN_RE = /(https?:\/\/[^\s<>"\u201d]+|\u201c[^\u201d]+\u201d|\(accessed [^)]*\))/g;
  function citeSegs(text) {
    var s = String(text || "");
    var out = [], last = 0, seq = 0, m;
    CITE_TOKEN_RE.lastIndex = 0;
    while ((m = CITE_TOKEN_RE.exec(s)) !== null) {
      if (m.index > last) out.push(s.slice(last, m.index));
      var tok = m[0];
      if (/^https?:/.test(tok)) {
        var u = trimUrl(tok), trail = tok.slice(u.length);
        out.push(html`<span key=${"s" + (seq++)} class="cite-url">${u}</span>`);
        if (trail) out.push(trail);
      } else if (tok.charAt(0) === "\u201c") {
        out.push(html`<span key=${"s" + (seq++)} class="cite-q">${tok}</span>`);
      } else {
        out.push(html`<span key=${"s" + (seq++)} class="cite-acc">${tok}</span>`);
      }
      last = m.index + tok.length;
    }
    if (last < s.length) out.push(s.slice(last));
    return out;
  }

  /* resolve an "Ibid." footnote to the note it points at */
  function resolveIbid(n) {
    var chain = [], cur = n, guard = 0;
    while (guard++ < 500) {
      var t = CITATIONS[String(cur)];
      if (t == null) return null;
      if (!isIbid(t)) return { target: cur, text: t, chain: chain };
      chain.push(cur);
      cur = cur - 1;
      if (cur < 1) return null;
    }
    return null;
  }

  /* ibids mean "the same source", so entries that resolve to the same endnote
     are one citation wearing several numbers: group them, keep every number —
     the print cross-reference survives — and show the resolved text once */
  function mergeCites(nums) {
    var entries = [], index = {};
    nums.forEach(function (n) {
      var txt = CITATIONS[String(n)];
      var key, text = null, unresolved = false, missing = false;
      if (txt == null) { key = "x" + n; missing = true; }
      else if (isIbid(txt)) {
        var r = resolveIbid(n);
        if (r) { key = "r" + r.target; text = r.text; }
        else { key = "x" + n; unresolved = true; }
      } else { key = "r" + n; text = txt; }
      if (!index[key]) {
        index[key] = { nums: [], text: text, unresolved: unresolved, missing: missing };
        entries.push(index[key]);
      }
      index[key].nums.push(n);
    });
    return entries;
  }

  function CitationList(props) {
    var raw = props.cites || "";
    var nums = raw.split(";").map(function (s) { return s.trim(); })
                   .filter(function (s) { return /^[0-9]+$/.test(s); })
                   .map(Number);
    if (!nums.length) {
      return html`<div class="d-block cite-block">
        <div class="d-label">${T["cite-sources-label"]}</div>
        <div class="d-text cite-none">${T["cite-no-endnote"]}</div>
      </div>`;
    }
    return html`<div class="d-block cite-block">
      <div class="d-label">${T["cite-sources-label"]}</div>
      <ol class="cite-list">
        ${mergeCites(nums).map(function (g) {
          return html`<li key=${"c" + g.nums[0]} class="cite-item">
            <span class="cite-num">[${g.nums.join(", ")}]</span>
            ${g.missing
              ? html`<span class="cite-text cite-none">${T["cite-missing"]}</span>`
              : g.unresolved
                ? html`<span class="cite-text"><span class="ibid">Ibid.</span>
                    <span class="ibid-note">${fill(T["ibid-unresolved"], { n: g.nums[0] - 1 })}</span></span>`
                : html`<span class="cite-text">${linkify(g.text)}</span>`}
          </li>`;
        })}
      </ol>
    </div>`;
  }

  /* ------------------------------------------------------------------ *
   * Configuration
   * ------------------------------------------------------------------ */
  var MIN_DATE  = "2014-04-01";  // crop: only events from April 2014 onwards
  var MONTH_W   = 380;           // exact pixel width of a month carrying events
  var CLIP_RUN_W = 72;           // one clipped run of empty months, however long
  var CARD_W    = 232;           // card width
  var GAP_X     = 12;            // horizontal gap between different months
  var GROUP_GAP = 8;             // tighter gap between cards of the same month
  var RAIL_W    = 220;           // frozen category rail width (desktop)
  var PAD_LEFT  = RAIL_W;        // canvas zero point: the category rail's right edge
  var COLLAPSED_H = 22;          // height of a collapsed category row
  var HEADER_H  = 74;
  var AXIS_BAND = 58;
  var CARD_CHROME = 23;          // fixed vertical chrome of a card, in px (meta row + padding)
  var REPORT_URL = "https://www.hrw.org/report/2026/11/23/so-whats-this-democracy-were-talking-about/modis-authoritarian-playbook-in-india";
  var SITE_ORIGIN = "https://hrw.thecontrarian.in";
  var PAGE_DESCRIPTIONS = __PAGE_DESCRIPTIONS__;
  var PAGE_JSONLD_NODES = __PAGE_JSONLD_NODES__;
  /* the hosted site has three real HTML entry points. once one is loaded the
     app keeps navigation client-side, but every view still has a canonical
     URL a crawler, share sheet or reader can open directly. the portable
     standalone file keeps the old inline behaviour because /overview/ and
     /logbook/ do not exist beside it */
  var MULTI_PAGE = __MULTI_PAGE__;
  function normaliseView(v) {
    return v === "overview" || v === "register" ? v : "timeline";
  }
  var PAGE_VIEW = normaliseView(document.documentElement.getAttribute("data-page-view"));
  /* the page's own language, baked into the document: on the hosted site a
     language is a place, not a state — /hi/overview/ is hindi's overview,
     and the prefix never changes within a page because switching languages
     is a navigation, not a mutation */
  var PAGE_LANG = document.documentElement.getAttribute("data-page-lang") || "en";
  function pathForLangView(code, v) {
    v = normaliseView(v);
    var p = v === "overview" ? "/overview/" : v === "register" ? "/logbook/" : "/";
    return (code === "en" ? "" : "/" + code) + p;
  }
  function pathForView(v) {
    return pathForLangView(PAGE_LANG, v);
  }
  function viewFromPath(pathname) {
    if (/\/overview\/?$/.test(pathname)) return "overview";
    if (/\/logbook\/?$/.test(pathname)) return "register";
    return "timeline";
  }
  function plainNavClick(e) {
    return !e.defaultPrevented && (!e.button || e.button === 0) &&
      !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
  }
  function activateViewLink(e, next, onSetView, after) {
    if (!plainNavClick(e)) return;
    e.preventDefault();
    onSetView(next);
    if (after) after();
  }
  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  function initialRailW() {
    var v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--rail-w"));
    return isFinite(v) && v > 0 ? v : RAIL_W;
  }

  /* ---- direction --------------------------------------------------- *
     Time direction is the reader's choice, never the script's. Backward —
     the default — opens on the newest month and travels into the past;
     Forward opens on the oldest month and travels toward today. The timeline and
     citations cover are LTR data surfaces in every language, so scrolling
     uses ordinary left-origin coordinates everywhere; script direction
     belongs to the text inside them, not to the chronology beneath them. */
  var TIME_FWD = false;
  try {
    TIME_FWD = document.documentElement.getAttribute("data-time") === "fwd";
  } catch (e) {}
  function mirrored() { return TIME_FWD; }
  /* px per title line, for line-count fitting: Indic scripts stack vowel
     signs and conjuncts far above and below the line, so their line-height
     is taller (see the script-aware typography rules in the stylesheet);
     Nastaliq Urdu is deepest of all. Mutated by the language loader. */
  var TITLE_LH = 21.5;
  function titleLHFor(code) { return code === "ur" ? 34.5 : (code === "en" ? 21.5 : 24.5); }
  function vGet(el) { return el.scrollLeft; }
  function vSet(el, v) { el.scrollLeft = v; }
  function physToV(el, x) { return x; }

  /* scroll so that canvas position v lands at the viewport's edge —
     callers compute v from physical x through physToV, one formula both ways */
  function scrollToX(el, v) {
    el.scrollTo({ left: Math.max(0, v), behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  /* `color` paints fills (card rules, lane stripes); `ink` is the >=4.5:1 text variant.
     `plain` is the reader-facing lane name; `gloss` says what that lane holds. */
  var CATS = [
    { key: "Parliament & Legislation",     plain: "Laws & Parliament",   short: "Laws",     gloss: "Bills, amendments and votes",
      color: "var(--c-laws)", ink: "var(--c-laws-ink)", tint: "var(--c-laws-tint)" },
    { key: "Investigative Agencies",       plain: "Inves­ti­ga­tions",      short: "Probes",   gloss: "CBI, ED and NIA investigations",
      color: "var(--c-probes)", ink: "var(--c-probes-ink)", tint: "var(--c-probes-tint)" },
    { key: "Judiciary",                    plain: "Courts",              short: "Courts",   gloss: "Court rulings and judgments",
      color: "var(--c-courts)", ink: "var(--c-courts-ink)", tint: "var(--c-courts-tint)" },
    { key: "Election Commission",          plain: "Elections",           short: "Elections",gloss: "How elections are run",
      color: "var(--c-elections)", ink: "var(--c-elections-ink)", tint: "var(--c-elections-tint)" },
    { key: "Human Rights & Civil Society", plain: "Rights Groups",       short: "Rights",   gloss: "Watchdogs, lawyers, activists",
      color: "var(--c-rights)", ink: "var(--c-rights-ink)", tint: "var(--c-rights-tint)" },
    { key: "Media & Speech",               plain: "Media & Speech",      short: "Media",    gloss: "Press, censorship, free speech",
      color: "var(--c-media)", ink: "var(--c-media-ink)", tint: "var(--c-media-tint)" },
    { key: "Religious Minorities",         plain: "Religious Minorities",short: "Minorities",gloss: "Violence against minorities",
      color: "var(--c-minorities)", ink: "var(--c-minorities-ink)", tint: "var(--c-minorities-tint)" },
    { key: "Citations",                   plain: "Citations",           short: "Cites",    gloss: "Dated report endnotes",
      color: "var(--c-cites)", ink: "var(--c-cites-ink)", tint: "var(--c-cites-tint)" }
  ];
  var CATMAP = {};
  CATS.forEach(function (c) { CATMAP[c.key] = c; });
  /* english category words for cross-language search: the translated CATMAP
     entries mutate when a pack loads, but a latin query must still find the
     lane by its english name */
  var CAT_ENMAP = {};
  CATS.forEach(function (c) { CAT_ENMAP[c.key] = c.key + " " + c.plain + " " + c.short + " " + c.gloss; });

  /* ------------------------------------------------------------------ *
   * V-Dem geometry — the background curves.
   *
   * Each lane's annual score sits at the end of its own year on the very
   * same month scale as the events, because the index measures the country
   * at year-end. The path is monotone cubic (Fritsch–Carlson): smooth
   * through the annual points, never overshooting a score the way a plain
   * spline would.
   * ------------------------------------------------------------------ */
  var VDEM_LANE = {
    "Parliament & Legislation":     "laws-parliament",
    "Investigative Agencies":       "investigations",
    "Judiciary":                    "courts",
    "Election Commission":          "elections",
    "Human Rights & Civil Society": "rights-groups",
    "Media & Speech":               "media-speech",
    "Religious Minorities":         "religious-minorities"
  };
  var VDEM_INDEX_INFO = [
    ["laws-parliament", "https://ourworldindata.org/grapher/legislative-constraints-on-the-executive-index"],
    ["investigations", "https://ourworldindata.org/grapher/individual-liberties-and-equality-before-the-law-index"],
    ["courts", "https://ourworldindata.org/grapher/judicial-constraints-on-the-executive-index"],
    ["elections", "https://ourworldindata.org/grapher/free-and-fair-elections-index"],
    ["rights-groups", "https://ourworldindata.org/grapher/strong-civil-society-index"],
    ["media-speech", "https://ourworldindata.org/grapher/freedom-of-expression-index"],
    ["religious-minorities", "https://ourworldindata.org/grapher/equality-of-civil-liberties-across-social-groups-score"]
  ];
  var VDEM_INDEX_URL = {};
  VDEM_INDEX_INFO.forEach(function (item) { VDEM_INDEX_URL[item[0]] = item[1]; });
  function vdemIndexNameNodes(idxLabel) {
    return fillNodes(T["vdem-index-name"] || "{vdem} {index} index", {
      vdem: html`<span class="vdem-idx-src">V-Dem</span>`,
      index: html`<span class="vdem-idx-name">${idxLabel}</span>`
    });
  }
  function fx(v) { return Math.round(v * 100) / 100; }
  function monotonePath(pts) {
    var n = pts.length, i;
    if (!n) return "";
    if (n === 1) return "M" + fx(pts[0].x) + " " + fx(pts[0].y);
    var dx = [], m = [], t = [];
    for (i = 0; i < n - 1; i++) {
      dx[i] = pts[i + 1].x - pts[i].x;
      m[i] = dx[i] ? (pts[i + 1].y - pts[i].y) / dx[i] : 0;
    }
    t[0] = m[0];
    for (i = 1; i < n - 1; i++) {
      if (m[i - 1] * m[i] <= 0) t[i] = 0;
      else {
        var w1 = 2 * dx[i] + dx[i - 1], w2 = dx[i] + 2 * dx[i - 1];
        t[i] = (w1 + w2) / (w1 / m[i - 1] + w2 / m[i]);
      }
    }
    t[n - 1] = m[n - 2];
    var d = "M" + fx(pts[0].x) + " " + fx(pts[0].y);
    for (i = 0; i < n - 1; i++) {
      var h = dx[i] / 3;
      d += "C" + fx(pts[i].x + h) + " " + fx(pts[i].y + h * t[i]) +
           " " + fx(pts[i + 1].x - h) + " " + fx(pts[i + 1].y - h * t[i + 1]) +
           " " + fx(pts[i + 1].x) + " " + fx(pts[i + 1].y);
    }
    return d;
  }
  /* the plotted points: every scored year the canvas actually covers,
     sorted by physical x so the path reads left to right either way */
  function vdemPoints(values, layout, yFor) {
    var firstYear = Math.floor(layout.earliestAbs / 12);
    var pts = [];
    Object.keys(values).forEach(function (ys) {
      var y = +ys;
      if (y < firstYear - 1 || !Object.prototype.hasOwnProperty.call(layout.vdemX, y)) return;
      pts.push({ year: y, x: layout.vdemX[y], y: yFor(values[ys]) });
    });
    pts.sort(function (a, b) { return a.x - b.x; });
    return pts;
  }
  /* the score line joins only observed year-end anchors: v16 ends at 2025,
     so nothing projects a flat score into the unfinished 2026 column */
  function vdemPaths(values, layout, yFor) {
    var pts = vdemPoints(values, layout, yFor);
    if (pts.length < 2) return null;
    var line = monotonePath(pts);
    return { line: line, pts: pts };
  }

  /* ------------------------------------------------------------------ *
   * CSV ingestion
   * ------------------------------------------------------------------ */
  function parseCSV(text) {
    text = text.replace(/^\uFEFF/, "");
    var rows = [], row = [], cur = "", q = false, i, ch;
    for (i = 0; i < text.length; i++) {
      ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i+1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") { row.push(cur); cur = ""; }
      else if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
      else if (ch !== "\r") cur += ch;
    }
    if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.length && !(r.length === 1 && r[0].trim() === ""); })
               .map(function (r) { return r.map(function (c) { return c.trim(); }); });
  }

  function toEvents(rows) {
    if (!rows.length) return { events: [], error: "the file has no data rows" };
    var head = rows[0].map(function (h) { return h.toLowerCase().trim(); });
    function ix(n) { var k = head.indexOf(n); return k === -1 ? -1 : k; }
    var iD = ix("date"), iP = ix("date precision"), iT = ix("event title"),
        iC = ix("category"), iK = ix("key entities"), iS = ix("event summary"),
        iN = ix("citation numbers");
    if (iD === -1) return { events: [], error: "it has no Date column" };
    if (iT === -1) return { events: [], error: "it has no Event Title column" };
    if (iC === -1) return { events: [], error: "it has no Category column" };
    var out = [];
    for (var r = 1; r < rows.length; r++) {
      var x = rows[r];
      if (!x[iD]) continue;
      out.push({ id: "e" + r, date: x[iD], precision: iP > -1 ? x[iP] : "Year",
                 title: iT > -1 ? x[iT] : "", category: iC > -1 ? x[iC] : "",
                 entities: iK > -1 ? x[iK] : "", summary: iS > -1 ? x[iS] : "",
                 cites: iN > -1 ? x[iN] : "" });
    }
    if (!out.length) return { events: [], error: "no row has both a Date and an Event Title" };
    return { events: out, error: null };
  }

  /* ------------------------------------------------------------------ *
   * Layout
   * ------------------------------------------------------------------ */
  function buildLayout(all, padLeft, opts) {
    var PAD = padLeft || PAD_LEFT;
    var clipEmpty = !opts || opts.clipEmpty !== false;
    /* the reading canvas follows the reader's direction; the annual overview
       opts out and is always drawn as chronological time moving left to right */
    var mirror = opts && opts.forceForward ? true : mirrored();
    /* citations are exempt from the crop: the pane is the complete directory,
       reaching back before 2014 and holding the undated statutes too */
    var events = all.filter(function (e) { return e.date >= MIN_DATE || e.category === "Citations"; });
    if (!events.length) return null;

    var latestAbs = -Infinity, earliestAbs = Infinity, i, e;
    for (i = 0; i < events.length; i++) {
      e = events[i];
      if (!e.date) {   /* undated endnotes: no month to stand in, no part in the axis */
        e._y = 0; e._m = 0; e._abs = null; e._disp = T["undated"];
        continue;
      }
      e._y = +e.date.slice(0, 4); e._m = +e.date.slice(5, 7);
      e._abs = e._y * 12 + (e._m - 1);
      /* A year-only event has no month.  It shows the year alone and stands in
         the middle of its own year, never pinned to January. */
      if (e.precision === "Year") e._abs = e._y * 12 + 6;
      e._disp = fmtDateUTC(e._y, e._m, +e.date.slice(8, 10), e.precision);
      /* the axis spans the real months of the record — citations before 2014
         reach further back but the timeline's axis does not follow them there */
      /* the axis spans the months the cards actually stand in — a year-only
         event placed in July must not fall past an axis that ends in the
         January of its date string */
      var realAbs = e._abs;
      if (e.category !== "Citations") {
        if (realAbs > latestAbs) latestAbs = realAbs;
        if (realAbs < earliestAbs) earliestAbs = realAbs;
      }
    }
    /* a crop with no ordinary event has no axis: -Infinity months would
       throw in new Array(). the empty-timeline path takes over instead */
    if (!isFinite(latestAbs) || !isFinite(earliestAbs) || latestAbs < earliestAbs) return null;
    /* the record's opening edge is the crop month itself, not whichever later
       month happens to hold its first card: April 2014 is the boundary in
       both reading directions */
    earliestAbs = +MIN_DATE.slice(0, 4) * 12 + (+MIN_DATE.slice(5, 7) - 1);
    /* the annual overview owns whole calendar years, including the empty
       shoulder months before the crop and after the newest event. That is
       what makes every year column exactly the same width. */
    if (opts && opts.fullYears) {
      earliestAbs = Math.floor(earliestAbs / 12) * 12;
      latestAbs = Math.floor(latestAbs / 12) * 12 + 11;
    }
    var totalMonths = latestAbs - earliestAbs + 1;

    /* empty time is clipped as a run, not month by month: seven silent
       months become one narrow, marked seam rather than seven narrow and
       illegible cells. occupied months keep the full month width, so the
       cards themselves never change size or shape; the crop boundary also
       stays full width so the record still begins flush with the rail. */
    var occupied = {};
    events.forEach(function (ev) {
      if (ev.category !== "Citations" && ev._abs != null) occupied[ev._abs] = true;
    });
    occupied[earliestAbs] = true;
    var emptyRun = {}, clips = [];
    var a;
    if (clipEmpty) {
      for (a = earliestAbs; a <= latestAbs;) {
        if (occupied[a]) { a++; continue; }
        var runStart = a;
        while (a <= latestAbs && !occupied[a]) a++;
        var runEnd = a - 1, runLen = runEnd - runStart + 1;
        var clipIdx = clips.length;
        clips.push({ startAbs: runStart, endAbs: runEnd, months: runLen,
                     startLabel: fmtMonthYear(runStart), endLabel: fmtMonthYear(runEnd) });
        for (var b = runStart; b <= runEnd; b++) {
          emptyRun[b] = { width: CLIP_RUN_W / runLen, clip: clipIdx };
        }
      }
    }
    var monthMeta = {}, recordW = 0;
    for (a = earliestAbs; a <= latestAbs; a++) {
      var mw = occupied[a] || !emptyRun[a] ? MONTH_W : emptyRun[a].width;
      monthMeta[a] = { off: recordW, width: mw };
      recordW += mw;
    }

    /* both chronological ends reserve the frozen rail's width before any
       mirroring: whichever end the reader opens on — newest or oldest, in
       either reading direction — begins exactly at the category margin's
       right edge. Mirroring swaps the ends but never the zero point. */
    var totalWidth  = PAD + recordW + PAD;

    function monthW(abs) { return monthMeta[abs].width; }
    function monthX(abs) {
      var mm = monthMeta[abs];
      return PAD + recordW - (mm.off + mm.width);
    }
    function monthCenter(abs) { return monthX(abs) + monthW(abs) / 2; }

    clips.forEach(function (cl) {
      cl.left = monthX(cl.endAbs);
      cl.right = monthX(cl.startAbs) + monthW(cl.startAbs);
      cl.mid = (cl.left + cl.right) / 2;
    });

    /* month labels, dressed by the active locale */
    var monthLabels = new Array(totalMonths);
    for (i = 0; i < totalMonths; i++) {
      a = latestAbs - i;
      var jan = a % 12 === 0;
      var mx = monthX(a), mw2 = monthW(a);
      monthLabels[i] = { abs: a, jan: jan, year: fmtYearNum(Math.floor(a / 12)), label: fmtMonthYear(a),
                         left: mx, width: mw2, center: mx + mw2 / 2,
                         clip: emptyRun[a] ? emptyRun[a].clip : -1 };
    }

    /* group events by category, then by month */
    var byCat = {};
    CATS.forEach(function (c) { byCat[c.key] = []; });
    events.forEach(function (ev) {
      if (!byCat[ev.category]) byCat[ev.category] = [];
      byCat[ev.category].push(ev);
    });

    /* per-category lane: cluster by month, place side by side inside a month,
       fall back to a deeper sub-row when the group cannot fit the row */
    var lanes = CATS.map(function (cat) {
      var evs = byCat[cat.key] || [];
      /* citations never live in the lanes — the strip or the curtain always
         stands where they would be. Clustering them would stretch the canvas
         back to 1923 and choke on the undated, so they simply ride the flow */
      if (cat.key === "Citations") {
        evs.forEach(function (ev) { ev._x = -9999; ev._row = 0; });
        return { cat: cat.key, cards: evs, subRows: 1 };
      }
      var clusters = {};
      evs.forEach(function (ev) {
        var k = ev._abs;
        if (!clusters[k]) clusters[k] = { abs: k, cellX: monthX(k), cellW: monthW(k), items: [] };
        clusters[k].items.push(ev);
      });
      var keys = Object.keys(clusters).map(Number).sort(function (a, b) { return a - b; });
      var subrows = [[]];
      keys.forEach(function (k) {
        var cl = clusters[k];
        cl.items.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
        var k2 = cl.items.length;
        var gw = k2 * CARD_W + (k2 - 1) * GROUP_GAP;
        var cands = [cl.cellX + (cl.cellW - gw) / 2, cl.cellX, cl.cellX + cl.cellW - gw];
        var placed = false;
        function tryRow(r) {
          for (var ci = 0; ci < cands.length; ci++) {
            var st = Math.max(PAD, cands[ci]);
            var ok = true;
            for (var q = 0; q < subrows[r].length; q++) {
              var p = subrows[r][q];
              if (st < p[1] + GAP_X && p[0] < st + gw + GAP_X) { ok = false; break; }
            }
            if (ok) { subrows[r].push([st, st + gw]); cl.start = st; cl.w = gw; cl.row = r; return true; }
          }
          return false;
        }
        for (var r = 0; r < subrows.length; r++) { if (tryRow(r)) { placed = true; break; } }
        if (!placed) { subrows.push([]); tryRow(subrows.length - 1); }
        /* a month holding several events of this category is one group, not a spread */
      });

      /* final per-card x */
      var cards = [];
      var maxEnd = PAD + recordW;
      keys.forEach(function (k) {
        var cl = clusters[k];
        cl.items.forEach(function (ev, idx) {
          ev._x = cl.start + idx * (CARD_W + GROUP_GAP);
          ev._row = cl.row;
          cards.push(ev);
        });
        if (cl.start + cl.w > maxEnd) maxEnd = cl.start + cl.w;
      });
      /* the canvas must be wide enough for a group that spills past the final
         month, and the spill end keeps the same rail-width inset as the other */
      totalWidth = Math.max(totalWidth, maxEnd + PAD);
      return { cat: cat.key, cards: cards, subRows: subrows.length };
    });

    var totalSubRows = lanes.reduce(function (a, l) { return a + l.subRows; }, 0);

    /* year bands follow the clipped month cells exactly: the comparison
       hairline, the overview year buttons and the axis separators all use
       these same bounds, so no control still believes in the unclipped scale */
    var years = [];
    var firstYear = Math.floor(earliestAbs / 12), lastYear = Math.floor(latestAbs / 12);
    for (var yy = firstYear; yy <= lastYear; yy++) {
      var yStart = Math.max(yy * 12, earliestAbs), yEnd = Math.min(yy * 12 + 11, latestAbs);
      var left = Infinity, right = -Infinity;
      for (a = yStart; a <= yEnd; a++) {
        left = Math.min(left, monthX(a));
        right = Math.max(right, monthX(a) + monthW(a));
      }
      if (!isFinite(left) || right - left < 24) continue;
      years.push({ year: yy, left: left, right: right, mid: (left + right) / 2,
                   boundary: right });
    }

    /* Forward asks for the opposite order: every physical x mirrors about
       the canvas. Script direction never joins that calculation. Scroll
       positions are unaffected here — the scroll abstraction handles those —
       this transform is purely geometric. */
    if (mirror) {
      lanes.forEach(function (l) {
        l.cards.forEach(function (ev) {
          if (ev.category === "Citations") return;
          ev._x = totalWidth - ev._x - CARD_W;
        });
      });
      years.forEach(function (yr) {
        var nl = totalWidth - yr.right, nr = totalWidth - yr.left;
        yr.left = nl; yr.right = nr; yr.mid = (nl + nr) / 2;
        yr.boundary = totalWidth - yr.boundary;
      });
      monthLabels.forEach(function (m) {
        m.left = totalWidth - (m.left + m.width);
        m.center = m.left + m.width / 2;
      });
      clips.forEach(function (cl) {
        var nl = totalWidth - cl.right, nr = totalWidth - cl.left;
        cl.left = nl; cl.right = nr; cl.mid = (nl + nr) / 2;
      });
    }

    /* V-Dem years land on the year-end boundary in the reader's own
       direction: the right edge when time runs left-to-right, the left
       edge when it runs backwards. The score for the year before the record
       opens stands at the opening edge, because that is the score in force
       on its first day. The dashed reference horizon reaches only to the
       last scored year, and the observed score path itself stops there
       rather than projecting into an unrated one. */
    var vdemX = {}, vdLast = 0;
    var vdemYearEnd = {}, vdemYearStart = {};
    years.forEach(function (yr) {
      vdemYearEnd[yr.year] = mirror ? yr.right : yr.left;
      vdemYearStart[yr.year] = mirror ? yr.left : yr.right;
    });
    Object.keys(VDEM.lanes).forEach(function (k) {
      Object.keys(VDEM.lanes[k].values).forEach(function (ys) {
        var y = +ys;
        if (y > vdLast) vdLast = y;
        if (Object.prototype.hasOwnProperty.call(vdemX, y)) return;
        if (y === firstYear - 1) {
          if (!Object.prototype.hasOwnProperty.call(vdemYearStart, firstYear)) return;
          vdemX[y] = vdemYearStart[firstYear];
          return;
        }
        if (y < firstYear || y * 12 + 11 > latestAbs) return;
        if (!Object.prototype.hasOwnProperty.call(vdemYearEnd, y)) return;
        vdemX[y] = vdemYearEnd[y];
      });
    });
    var vdemHead = null, vdemEnd = null;
    if (vdLast) {
      var oldestEdge = PAD + recordW;
      vdemHead = mirror ? totalWidth - oldestEdge : oldestEdge;
      vdemEnd = mirror ? totalWidth - PAD : PAD;
    }

    function timePoint(absF) {
      var clamped = Math.max(earliestAbs, Math.min(latestAbs + 0.999, absF));
      var a0 = Math.floor(clamped), frac = clamped - a0;
      if (!monthMeta[a0]) a0 = latestAbs;
      var mm = monthMeta[a0];
      var left = monthX(a0);
      var unmirrored = left + mm.width - frac * mm.width;
      return mirror ? totalWidth - unmirrored : unmirrored;
    }

    return { events: events, totalMonths: totalMonths, totalWidth: totalWidth, pad: PAD,
             monthLabels: monthLabels, years: years, lanes: lanes, clips: clips, recordW: recordW,
             totalSubRows: totalSubRows, latestAbs: latestAbs, earliestAbs: earliestAbs,
             timePoint: timePoint,
             vdemX: vdemX, vdemLast: vdLast, vdemHead: vdemHead, vdemEnd: vdemEnd };
  }

  /* ------------------------------------------------------------------ *
   * Lane geometry — one calculation, two readers.
   *
   * The live timeline fits its rows into the measured rows window; the
   * the wide overview asks the same function for the natural, uncollapsed
   * stack with a zero origin, so the miniature has bounds of its own and
   * owes nothing to the viewport it is drawn over. `stack` carries
   * { stackTop, bandsHeight, bandsBottom }; the live caller passes its
   * metrics object unchanged.
   * ------------------------------------------------------------------ */
  function computeLaneRows(layout, collapsed, stack) {
    if (!layout) return { rows: [], bottom: 0 };
    /* row pitch floor: guarantees three full title lines whatever the script,
       and lets the canvas scroll rather than compress below readability */
    var MIN_PITCH = Math.ceil(CARD_CHROME + 3 * TITLE_LH + 8);
    var CITE_KEY = "Citations";
    /* the Citations strip never leaves the flow: opening the cover is a
       purely additive overlay, so no lane position, rail row or strip
       changes by a pixel at the moment of the click — the curtain simply
       covers what is already there, and nothing can jump */
    var flowExpanded = layout.lanes.filter(function (l) { return l.cat !== CITE_KEY && !collapsed[l.cat]; });
    var nCollapsed = layout.lanes.length - flowExpanded.length;
    var avail = Math.max(120, stack.bandsHeight - nCollapsed * COLLAPSED_H);
    var totalSub = flowExpanded.reduce(function (a, l) { return a + l.subRows; }, 0) || 1;
    var pitch = Math.max(avail / totalSub, MIN_PITCH);
    /* the overview asks for equal lanes: every lane takes the same height and
       a lane with more sub-rows packs them closer instead of growing taller */
    var equalH = stack.equalLaneH || 0;
    var out = [], y = stack.stackTop;
    layout.lanes.forEach(function (lane) {
      var isCover = lane.cat === CITE_KEY && !collapsed[lane.cat];
      if (isCover) {
        /* the panel is a fixed reading surface: cards flow down newspaper
           columns and the columns run sideways, so there is nothing to
           estimate — the browser packs real card heights itself */
        out.push({ lane: lane, y: stack.stackTop, h: stack.bandsBottom - stack.stackTop,
                   collapsed: false, cover: true });
      }
      var isC = lane.cat === CITE_KEY ? true : !!collapsed[lane.cat];
      /* the citations strip is a resting state, not a collapsed-afterthought:
         it must be tall enough to carry its own title */
      var stripH = stack.citeStripH || 46;
      var h = isC ? (lane.cat === CITE_KEY ? stripH : COLLAPSED_H)
                  : (equalH || Math.max(46, lane.subRows * pitch));
      var rowPitch = isC ? 0 : h / lane.subRows;
      /* lines first, then the card is exactly as tall as the text it holds:
         fixed-pixel heights clamped against fractional line budgets were
         what cut glyphs mid-line and left dead space at the card foot */
      /* a card's title may run to three lines and the card grows to fit
         them; past the third the clamp ellipses the rest, and the full title
         stays in the drawer, the preview and the card's own aria-label */
      var lines = isC ? 0 : Math.max(1, Math.min(3, Math.floor((rowPitch - 8 - CARD_CHROME) / TITLE_LH)));
      var cardH = isC ? 0 : Math.max(34, Math.ceil(CARD_CHROME + lines * TITLE_LH));
      out.push({ lane: lane, y: y, h: h, collapsed: isC, rowPitch: rowPitch, cardH: cardH, lines: lines });
      y += h;
    });
    return { rows: out, bottom: y };
  }

  /* ------------------------------------------------------------------ *
   * Human Rights Watch mark — drawn from the brand asset:
   * a blue square with "HUMAN / RIGHTS / WATCH" in letterspaced white.
   * ------------------------------------------------------------------ */
  function HrwMark(props) {
    var size = props.size || 192;
    return html`
      <svg class="hrw-mark" width=${size} height=${size} viewBox="0 0 192 192"
           direction="ltr" style=${{ direction: "ltr" }}
           role="img" aria-label="Human Rights Watch">
        <rect width="192" height="192" fill="#3070C7"></rect>
        <g fill="#FFFFFF" font-family="'DM Sans','Helvetica Neue',Arial,sans-serif"
           font-size="19" font-weight="700" letter-spacing="10">
          <text x="38" y="62.5">HUMAN</text>
          <text x="38" y="102.5">RIGHTS</text>
          <text x="38" y="142.5">WATCH</text>
        </g>
      </svg>`;
  }

  /* ------------------------------------------------------------------ *
   * Axis — the four calls d3 once supplied, written out plainly:
   * measured positions on the clipped month scale and the tick groups
   * rendered in htm like everything else (no post-render mutation pass)
   * ------------------------------------------------------------------ */
  /* every month chip needs its label's box, but measuring one rect at a time
     interleaved layout reads with attribute writes — a forced reflow per tick
     (64ms in Lighthouse). Refs only queue; a single animation frame reads
     every box first, then writes every rect, so the whole axis costs two
     layouts no matter how many months the record holds */
  var chipQueue = [], chipFrame = 0;
  function measureChip(r) {
    if (!r) return;
    chipQueue.push(r);
    if (chipFrame) return;
    chipFrame = requestAnimationFrame(function () {
      chipFrame = 0;
      var jobs = [], px = 7, pt = 5, pb = 2;
      while (chipQueue.length) {
        var r = chipQueue.shift(), t = r.parentNode && r.parentNode.querySelector("text");
        if (t) jobs.push({ r: r, b: t.getBBox() });
      }
      for (var i = 0; i < jobs.length; i++) {
        var b = jobs[i].b, r2 = jobs[i].r;
        r2.setAttribute("x", b.x - px); r2.setAttribute("y", b.y - pt + 2);
        r2.setAttribute("width", b.width + px * 2); r2.setAttribute("height", b.height + pt + pb);
      }
    });
  }

  function Axis(props) {
    var L = props.layout;
    var ticks = [];
    for (var i = 0; i < L.totalMonths; i++) ticks.push(i);
    /* the rule stops where the category margin begins, so the end is a
       parameter too */
    var xEnd = props.right != null ? props.right : L.totalWidth;
    /* the chevron strip is the axis's direction of time made visible: the
       arrows always point toward the future — rightward when time runs
       forward, leftward when the record reads backwards — a quiet texture
       behind the ticks, never interactive, never animated */
    var chev = TIME_FWD
      ? "M2.5 0L1 1.5 3.5 4 1 6.5 2.5 8l4-4-4-4z"
      : "M5 0L1 4l4 4 1.5-1.5L4 4l2.5-2.5L5 0z";
    return html`
      <svg class="axis" width=${L.totalWidth} height=${props.bandH} style=${{ top: props.top + "px" }}>
        <defs>
          <pattern id="axis-chev-pat" width="68" height=${props.bandH} patternUnits="userSpaceOnUse"
            ref=${function (el) {
              /* the arrows are the fixed current the record glides over: the
                 pattern phase counter-translates with horizontal scroll, so
                 the chevrons hold their place in the viewport while the month
                 stamps travel across them */
              if (!el || el.__sync) return;
              var sc = el.closest(".scroller");
              if (!sc) return; el.__sync = 1;
              var sync = function () {
                el.setAttribute("patternTransform", "translate(" + vGet(sc) + ",0)");
              };
              sc.addEventListener("scroll", sync, { passive: true });
              sync();
            }}>
            <path class="axis-chev" transform=${"translate(22,3.5) scale(1.9)"} d=${chev} />
            <path class="axis-chev" transform=${"translate(31.5,3.5) scale(1.9)"} d=${chev} />
          </pattern>
        </defs>
        <rect class="axis-chev-strip" x=${props.left} y="0" width=${xEnd - props.left} height=${props.bandH} fill="url(#axis-chev-pat)" />
        <line class="axis-line" x1=${props.left} y1=${props.lineY} x2=${xEnd} y2=${props.lineY} />
        <g transform=${"translate(0," + props.lineY + ")"}>
          ${ticks.map(function (i) {
            var m = L.monthLabels[i];
            if (m.clip > -1) return null;
            /* the opening crop month is a boundary, not a point mid-cell:
               in a Forward reading its label begins exactly at the category
               rail's right edge so the record visibly starts there */
            var opening = m.abs === (TIME_FWD ? L.earliestAbs : L.latestAbs);
            return html`<g class="tick" key=${i} transform=${"translate(" + m.center + ",0)"}>
              <line class="month-tick" y2="4"></line>
              <rect class="month-chip" ref=${measureChip} />
              <text class=${(m.jan ? "month-label year-label" : "month-label") + (opening ? " edge-start" : "")}
                  x=${opening ? -m.width / 2 : 0} y="7" dy="0.71em">${m.jan ? m.year : m.label}</text>
            </g>`;
          })}
        </g>
        <g>
          ${L.clips.map(function (cl) {
            var countKey = cl.months === 1 ? "clip-count-one" : "clip-count";
            var titleKey = cl.months === 1 ? "clip-title-one" : "clip-title";
            var count = fill(T[countKey], { n: FMT.num.format(cl.months) });
            var title = fill(T[titleKey], { n: FMT.num.format(cl.months), start: cl.startLabel, end: cl.endLabel });
            return html`<g key=${"clip-" + cl.startAbs} class="axis-clip" transform=${"translate(" + cl.mid + ",0)"}>
              <title>${title}</title>
              <text class="clip-axis-count" y=${props.lineY + 15}>${count}</text>
            </g>`;
          })}
        </g>
        <g>
          ${L.years.map(function (yr) {
            return html`<g key=${yr.year}>
              <line class="year-sep" x1=${yr.boundary} y1=${props.lineY + 2} x2=${yr.boundary} y2=${props.lineY + 17} />
            </g>`;
          })}
        </g>
      </svg>`;
  }

  /* ------------------------------------------------------------------ *
   * Relevance
   * ------------------------------------------------------------------ */
  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

  /* one pass over one text surface — title, entities, category, summary */
  function scoreFields(t, k, c, s, q, words) {
    var score = 0;
    if (t.indexOf(q) !== -1) score += 120;
    if (k.indexOf(q) !== -1) score += 70;
    if (c.indexOf(q) !== -1) score += 55;
    if (s.indexOf(q) !== -1) score += 35;
    if (t.indexOf(q) === 0) score += 45;
    if (t === q) score += 60;

    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      var re = new RegExp("\\b" + escapeRe(w));
      if (re.test(t)) score += 30; else if (t.indexOf(w) !== -1) score += 12;
      if (re.test(k)) score += 16; else if (k.indexOf(w) !== -1) score += 7;
      if (re.test(c)) score += 12;
      if (re.test(s)) score += 8; else if (s.indexOf(w) !== -1) score += 3;
    }
    return score;
  }

  /* search speaks two languages at once: the reader's and the archive's.
     A latin query typed in a kannada reading session still finds the
     english source text, and a kannada query typed later finds the
     translation — the result renders in whichever language is on screen */
  function scoreEvent(e, q, words) {
    var cat = CATMAP[e.category] || { plain: "", gloss: "" };
    var best = scoreFields(
      (e.title || "").toLowerCase(),
      (e.entities || "").toLowerCase(),
      ((e.category || "") + " " + cat.plain + " " + cat.gloss).toLowerCase(),
      (e.summary || "").toLowerCase(),
      q, words);
    if (e._en && (e.title !== e._en.title || e.summary !== e._en.summary)) {
      var enCat = ((e.category || "") + " " + (CAT_ENMAP[e.category] || "")).toLowerCase();
      var en = scoreFields(
        (e._en.title || "").toLowerCase(),
        (e._en.entities || "").toLowerCase(),
        enCat,
        (e._en.summary || "").toLowerCase(),
        q, words);
      if (en > best) best = en;
    }
    return best;
  }

  function rankResults(events, query) {
    var q = query.trim().toLowerCase();
    if (!q) return [];
    var words = q.split(/\s+/).filter(Boolean);
    var scored = [];
    for (var i = 0; i < events.length; i++) {
      var sc = scoreEvent(events[i], q, words);
      if (sc > 0) scored.push({ ev: events[i], score: sc });
    }
    scored.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      return a.ev.date < b.ev.date ? 1 : (a.ev.date > b.ev.date ? -1 : 0);   /* newest first */
    });
    return scored;
  }

  /* ------------------------------------------------------------------ *
   * Card
   * ------------------------------------------------------------------ */
  function Card(props) {
    var ev = props.ev, cat = CATMAP[ev.category] || { color: "var(--c-cites)", ink: "var(--c-cites-ink)", short: "Other", plain: "Other", tint: "var(--c-cites-tint)" };
    var isCite = ev.category === "Citations";
    var style = { borderColor: "color-mix(in srgb, " + cat.color + " 33%, transparent)", "--tint": cat.tint, "--edge": cat.color };
    if (props.markW) style["--mark-w"] = props.markW + "px";
    if (props.openingDelay != null) style["--opening-delay"] = props.openingDelay + "ms";
    if (props.flow) {
      /* a citation longer than the panel is tall degrades to a small in-card
         scroll rather than clipping its text or breaking the column rhythm */
      if (props.maxH) style.maxHeight = props.maxH + "px";
    } else {
      style.left = props.x + "px"; style.top = props.y + "px"; style.width = (props.width || CARD_W) + "px";
      style.height = props.autoH ? "auto" : props.cardH + "px";
    }
    /* overview marks are static because a one-pixel button is not a usable
       control. the stage owns hit-testing, preview and activation instead;
       keyboard readers keep the full-sized Timeline, Register and search
       paths rather than walking hundreds of unusably small tab stops. */
    var pv = props.onPreview;
    if (props.static) {
      return html`<span class="card" aria-hidden="true" data-evid=${ev.id} style=${style}
          onMouseEnter=${pv ? function (e) { pv(ev, e.currentTarget); } : undefined}
          onMouseLeave=${pv ? function () { props.onPreviewEnd(ev); } : undefined}>
        <span class="bar" style=${{ background: cat.color }}></span>
      </span>`;
    }
    return html`
      <button type="button" class=${"card" + (isCite && !ev.url ? " nolink" : "") + (props.flow ? " flow" : "") + (props.opening ? " opening-card" : "")}
           aria-label=${(ev._disp || ev.date) + ". " + cat.short + ". " + (isCite ? ev.summary : ev.title) + (isCite && ev.url ? ". " + T["opens-new-tab"] : "")}
           aria-describedby=${props.previewed ? "ov-preview" : undefined}
           data-abs=${props.flow ? ev._abs : undefined}
           data-evid=${ev.id}
           style=${style}
           onMouseEnter=${pv ? function (e) { pv(ev, e.currentTarget); } : undefined}
           onMouseLeave=${pv ? function () { props.onPreviewEnd(ev); } : undefined}
           onFocus=${pv ? function (e) { pv(ev, e.currentTarget); } : undefined}
           onBlur=${pv ? function () { props.onPreviewEnd(ev); } : undefined}
           onClick=${function () { props.onSelect(ev); }}>
        <span class="bar" style=${{ background: cat.color }}></span>
        <span class="card-meta">
          <span class=${"card-date" + (ev.precision === "Year" ? " year" : "")}>${ev._disp || ev.date}</span>
          ${isCite
            ? html`<span class="cite-ref">[${ev.id.slice(1)}]</span>`
            : html`<span class="card-cat" style=${{ color: cat.ink }}>${cat.short}</span>`}
        </span>
        ${isCite
          ? html`<span class="cite-body">${citeSegs(ev.summary)}</span>`
          : html`<span class="card-title" style=${{ WebkitLineClamp: String(Math.min(3, props.lines || 3)) }}>${ev.title}</span>`}
      </button>`;
  }

  /* ------------------------------------------------------------------ *
   * Drawer
   * ------------------------------------------------------------------ */
  function Drawer(props) {
    var e = props.ev;
    var cat = e && (CATMAP[e.category] || { color: "var(--c-cites)", ink: "var(--c-cites-ink)", plain: e.category });
    var ref = useRef(null);
    var restoreTo = useRef(null);
    var restoreId = useRef(null);
    /* the overview suspends the whole live surface, drawer included.
       a ref, not a dep: suspension must never re-run the focus choreography,
       or the pane would pull focus out of the overview and hand it back to
       the wrong place on the way out */
    var suspRef = useRef(props.suspended);
    suspRef.current = props.suspended;

    /* the pane is unreachable while the overview holds the screen */
    useEffect(function () {
      var d = ref.current;
      if (d) d.inert = !props.open || !!props.suspended;
    }, [props.open, props.suspended]);

    /* move focus into the dialog on open, and back to the card on close */
    useEffect(function () {
      var d = ref.current;
      if (!d) return;
      if (props.open) {
        if (suspRef.current) return;
        var origin = document.activeElement;
        restoreTo.current = origin;
        var item = origin && origin.closest && origin.closest("[data-evid]");
        restoreId.current = item ? item.getAttribute("data-evid") : (props.ev && props.ev.id);
        var first = d.querySelector(".icon-btn");
        (first || d).focus();
      } else {
        var target = restoreTo.current;
        if ((!target || !document.contains(target)) && restoreId.current) {
          target = document.querySelector('[data-evid="' + restoreId.current + '"]');
        }
        if (target && document.contains(target)) target.focus();
        restoreTo.current = null;
        restoreId.current = null;
      }
    }, [props.open]);

    /* clicking anywhere outside the pane closes it */
    useEffect(function () {
      if (!props.open) return;
      function onOutside(e) {
        if (suspRef.current) return;   /* the overview owns the screen: its clicks are not dismissals */
        /* entering the overview is not a dismissal either — the pane must
           still be standing when the reader comes back */
        if (e.target.closest && e.target.closest(".overview-btn, .view-btn")) return;
        var d = ref.current;
        if (d && d.contains(e.target)) return;   /* inside the pane: keep it open */
        props.onClose();
      }
      document.addEventListener("click", onOutside, true);
      return function () { document.removeEventListener("click", onOutside, true); };
    }, [props.open, props.onClose]);

    function onKeyDown(ev) {
      if (ev.key === "Escape") { ev.stopPropagation(); props.onClose(); }
    }

    return html`
      <aside class="drawer ${props.open ? "open" : ""}"
             role="dialog" aria-labelledby=${e ? "drawer-title" : undefined}
             tabIndex=${-1} ref=${ref} onKeyDown=${onKeyDown}>
        <div class="drawer-head">
          <div class="drawer-eyebrow">${T["drawer-eyebrow"]}</div>
          <button class="icon-btn" onClick=${props.onClose} aria-label=${T["drawer-close-aria"]}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"
                 stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
              <path d="M2 2 L10 10 M10 2 L2 10" /></svg>
          </button>
        </div>
        ${e && html`<div class="drawer-body">
          <div class="drawer-row">
            <span class="d-date">${e._disp || e.date}</span>
            <span class="badge big" style=${{ color: cat.ink, background: "color-mix(in srgb, " + cat.color + " 8%, transparent)", borderColor: "color-mix(in srgb, " + cat.color + " 25%, transparent)" }}>${cat.plain}</span>
          </div>
          <h2 class="d-title" id="drawer-title">${e.title}</h2>
          <div class="d-block">
            <div class="d-text">${e.summary || "—"}</div>
          </div>
          <${CitationList} cites=${e.cites} />
        </div>`}
        <div class="drawer-foot">
          <button class="nav-btn" onClick=${function () { props.onStep(-1); }} disabled=${props.pos < 0}>← ${T["prev-event"]}</button>
          <span class="pos">${props.pos >= 0 ? (props.pos + 1) + " / " + props.total : ""}</span>
          <button class="nav-btn" onClick=${function () { props.onStep(1); }} disabled=${props.pos < 0}>${T["next-event"]} →</button>
        </div>
      </aside>`;
  }

  /* ------------------------------------------------------------------ *
   * MobileTimelineOverview — the same record as a vertical reading stack.
     Phone widths cannot make individual event rules meaningfully tappable,
     so nothing inside the surface is interactive: each card states its lane,
     its V-Dem reading and the whole 2013–2025 change, then shows that lane's
     marks and curve across the full viewport. The screen-reader table remains
     the precise data path. */
  function MobileTimelineOverview(props) {
    var layout = props.layout;
    var ovLanes = layout.lanes.filter(function (l) { return l.cat !== "Citations"; });
    var cropL = layout.pad;
    var cropW = Math.max(1, layout.totalWidth - 2 * layout.pad);
    var width = Math.max(1, window.innerWidth || 390);
    var chartH = width >= 720 ? 144 : width >= 480 ? 136 : 128;
    function sx(x) { return Math.max(0, Math.min(width, (x - cropL) / cropW * width)); }
    var firstVdemYear = Math.floor(layout.earliestAbs / 12);
    var firstVdemDataYear = firstVdemYear - 1;
    var range = ovLanes.reduce(function (a, l) {
      var key = VDEM_LANE[l.cat];
      var series = key ? VDEM.lanes[key] : null;
      if (!series) return a;
      Object.keys(series.values).forEach(function (ys) {
        var y = +ys;
        if (y < firstVdemDataYear || !Object.prototype.hasOwnProperty.call(layout.vdemX, y)) return;
        a.min = Math.min(a.min, series.values[ys]);
        a.max = Math.max(a.max, series.values[ys]);
      });
      return a;
    }, { min: 1, max: 0 });
    var curveMin = range.min, curveMax = range.max;
    if (curveMax <= curveMin) { curveMin = 0; curveMax = 1; }
    var vdemKeys = Object.keys(VDEM.lanes);
    var vdemYears = vdemKeys.length ? Object.keys(VDEM.lanes[vdemKeys[0]].values).sort() : [];
    var firstYear = layout.years.length ? layout.years[0].year : 0;

    return html`
      <div class="ov-region ovm-region" id="timeline-overview" role="region" tabIndex=${0}
           aria-label=${T["overview-region"]}>
        <div class="ovm-stack">
          ${ovLanes.map(function (lane) {
            var cat = CATMAP[lane.cat] || { color: "var(--c-cites)", plain: lane.cat };
            var idxKey = VDEM_LANE[lane.cat];
            var series = idxKey ? VDEM.lanes[idxKey] : null;
            var idxLabel = series ? (T["vdem-idx-" + idxKey] || series.label) : "";
            var a = series ? series.values[String(firstVdemDataYear)] : null;
            var b = series ? series.values[String(layout.vdemLast)] : null;
            var d = a != null && b != null ? b - a : null;
            var delta = d == null ? "" : Math.abs(d) < 0.005 ? "±0.00" : (d < 0 ? "−" : "+") + Math.abs(d).toFixed(2);
            var padY = 8;
            var markH = chartH >= 144 ? 30 : 26;
            var plotH = chartH - markH;
            var spanY = Math.max(1, plotH - padY * 2);
            var yFor = function (v) { return plotH - padY - (v - curveMin) / Math.max(0.0001, curveMax - curveMin) * spanY; };
            var canvasPts = series ? vdemPoints(series.values, layout, yFor) : [];
            var pts = canvasPts.map(function (pt) { return { year: pt.year, x: sx(pt.x), y: pt.y }; });
            var line = pts.length > 1 ? monotonePath(pts) : "";
            var endPt = pts.length ? pts[pts.length - 1] : null;
            var startPt = pts.length ? pts[0] : null;
            var safeCat = lane.cat.replace(/[^A-Za-z0-9]/g, "-");
            var yearCounts = {};
            lane.cards.forEach(function (ev) {
              var y = Math.floor(ev._abs / 12);
              yearCounts[y] = (yearCounts[y] || 0) + 1;
            });
            return html`<article key=${lane.cat} class="ovm-card">
              <header class="ovm-head">
                <span class="ovm-stripe" style=${{ background: cat.color }}></span>
                <div class="ovm-heading">
                  <h3 class="ovm-title" id=${"ovm-title-" + safeCat}>${cat.plain}</h3>
                  ${idxLabel && html`<p class="ovm-index">${vdemIndexNameNodes(idxLabel)}</p>`}
                </div>
              </header>
              ${d != null && html`<div class="ovm-change">
                <span class="ovm-change-label">${fill(T["vdem-tip-change"], { y0: fmtYearNum(firstVdemDataYear), y1: fmtYearNum(layout.vdemLast) })}</span>
                <strong class="ovm-delta">${delta}</strong>
                <span class="ovm-values">${a.toFixed(2) + " → " + b.toFixed(2)}</span>
              </div>`}
              ${idxKey && html`<p class="ovm-def">${T["vdem-tip-" + idxKey]}</p>`}
              <div class="ovm-chart" role="img"
                   aria-label=${cat.plain + " — " + idxLabel} aria-describedby=${"ovm-counts-" + safeCat}>
                <svg width="100%" height=${chartH} viewBox=${"0 0 " + width + " " + chartH} aria-hidden="true">
                  ${layout.years.map(function (yr) {
                    if (yr.year % 2) return null;
                    var x = sx(yr.left), w = Math.max(0, sx(yr.right) - x);
                    return html`<rect key=${yr.year} class="ovm-year-band" x=${fx(x)} y="0" width=${fx(w)} height=${chartH}></rect>`;
                  })}
                  ${layout.years.map(function (yr) {
                    var x = sx(yr.left);
                    return html`<line key=${"b" + yr.year} class="ovm-year-rule" x1=${fx(x)} x2=${fx(x)} y1="0" y2=${chartH}></line>`;
                  })}
                  <line class="ovm-mark-rule" x1="0" x2=${width} y1=${plotH + 0.5} y2=${plotH + 0.5}></line>
                  ${lane.cards.map(function (ev) {
                    var x = sx(ev._x + CARD_W / 2);
                    return html`<line key=${ev.id} class="ovm-mark" x1=${fx(x)} x2=${fx(x)} y1=${plotH + 6} y2=${chartH - 5}
                        stroke=${cat.color}></line>`;
                  })}
                  ${startPt && endPt && html`<line class="ovm-base" x1=${fx(startPt.x)} x2=${fx(endPt.x)}
                      y1=${fx(startPt.y)} y2=${fx(startPt.y)} stroke=${cat.color}></line>`}
                  ${line && html`<path class="ovm-line" d=${line} fill="none" stroke=${cat.color}></path>`}
                  ${endPt && html`<circle class="ovm-endpoint" cx=${fx(endPt.x)} cy=${fx(endPt.y)} r="2.5" fill=${cat.color}></circle>`}
                </svg>
              </div>
              <ul class="sr-only" id=${"ovm-counts-" + safeCat}>
                ${Object.keys(yearCounts).sort().map(function (y) {
                  return html`<li key=${y}>${fmtYearNum(+y)}: ${fill(T["register-count"], { n: yearCounts[y] })}</li>`;
                })}
              </ul>
              <div class="ovm-years" aria-hidden="true">
                ${layout.years.map(function (yr) {
                  if ((yr.year - firstYear) % 2) return null;
                  var x = sx(yr.left), w = Math.max(0, sx(yr.right) - x);
                  return html`<span key=${yr.year} class="ovm-year"
                      style=${{ left: x + "px", width: w + "px" }}>${fmtYearNum(yr.year)}</span>`;
                })}
              </div>
            </article>`;
          })}
          <p class="ovm-scale">${T["vdem-tip-scale"]}</p>
        </div>
        <div class="sr-only"><table>
          <caption>${T["vdem-data-caption"]}</caption>
          <thead><tr>
            <th scope="col">${T["vdem-year"]}</th>
            ${vdemKeys.map(function (key) {
              return html`<th key=${key} scope="col">${T["vdem-idx-" + key] || VDEM.lanes[key].label}</th>`;
            })}
          </tr></thead>
          <tbody>
            ${vdemYears.map(function (year) {
              return html`<tr key=${year}>
                <th scope="row">${fmtYearNum(+year)}</th>
                ${vdemKeys.map(function (key) {
                  return html`<td key=${key}>${VDEM.lanes[key].values[year].toFixed(3)}</td>`;
                })}
              </tr>`;
            })}
          </tbody>
        </table></div>
      </div>`;
  }

  /* ------------------------------------------------------------------ *
   * TimelineOverview — the whole record on one wide screen.
   *
   * The same lane rows and card sequence, but laid out on the unclipped
   * month scale: the overview is an annual chart, so every month keeps the
   * same width and empty time is never compressed away. It is drawn once at
   * natural size and shrunk by a single uniform scale until the entire span
   * fits the window. Nothing
   * here scrolls, in either axis, by any gesture. The cards are a few
   * pixels wide by construction, so hover and keyboard focus both raise
   * the same non-interactive preview, and activating one hands the reader
   * back to the live timeline standing on that very event.
   * ------------------------------------------------------------------ */
  var OV_PREVIEW_W = 300;
  var OV_TIP_W = 280;       /* the index tooltip in the margin */
  var OV_MARK_PX = 1;
  var OV_MARK_GAP_PX = 1;
  var OV_SCORE_W = 320;     /* the all-lane V-Dem scrub popover */
  var OV_SCORE_H = 236;
  var OV_CURVE_PAD_PX = 2;
  var OV_YEARS_PX = 48;     /* the year scale band below the record (.ov-years) */
  var OV_EDGE_PAD_PX = 12;

  /* one horizon line per lane: the lane's own hue as a single stroke, drawn
     beneath the event marks and never taking a pointer event. the shared
     observed scale lets the curve use the lane's full height; the dashed
     ghost horizon holds the first scored year in view without adding a number.
     strokes and dashes are measured on screen, so they keep their weight at
     any scale the plate is shrunk to. */
  function VdemRibbon(props) {
    var layout = props.layout, lm = props.lm, scale = props.scale || 1;
    var laneKey = VDEM_LANE[lm.lane.cat];
    var series = laneKey ? VDEM.lanes[laneKey] : null;
    var paths = useMemo(function () {
      if (!series) return null;
      var firstYear = Math.floor(layout.earliestAbs / 12);
      var baseValue = series.values[String(firstYear - 1)];
      if (baseValue == null) baseValue = series.values[String(firstYear)];
      if (baseValue == null) baseValue = series.values["2014"];
      var crestY = OV_CURVE_PAD_PX / scale;
      var zeroY = lm.h - OV_CURVE_PAD_PX / scale;
      var maxV = props.curveMax == null ? 1 : props.curveMax;
      var minV = props.curveMin == null ? 0 : props.curveMin;
      var span = Math.max(1, (zeroY - crestY) / Math.max(0.0001, maxV - minV));
      var yFor = function (v) { return zeroY - (v - minV) * span; };
      var head = layout.vdemHead, end = layout.vdemEnd;
      var ex = props.extendRight || 0;
      if (ex && head != null && end != null) {
        if (head >= end) head += ex; else end += ex;
      }
      var out = vdemPaths(series.values, layout, yFor);
      if (out) {
        out.head = head; out.end = end;
        if (baseValue != null) out.baseY = yFor(baseValue);
      }
      return out;
    }, [layout, lm.h, series, scale, props.curveMin, props.curveMax, props.extendRight]);
    if (!paths) return null;
    var x0 = paths.head == null || paths.end == null ? 0 : Math.min(paths.head, paths.end);
    var x1 = paths.head == null || paths.end == null ? layout.totalWidth : Math.max(paths.head, paths.end);
    var endPt = paths.pts.reduce(function (latest, pt) { return pt.year > latest.year ? pt : latest; }, paths.pts[0]);
    var startPt = paths.pts.reduce(function (earliest, pt) { return pt.year < earliest.year ? pt : earliest; }, paths.pts[0]);
    var baseX0 = endPt.x >= startPt.x ? x0 : x1;
    return html`
      <svg class="vdem-ribbon" width=${layout.totalWidth + (props.extendRight || 0)} height=${lm.h}
           viewBox=${"0 0 " + (layout.totalWidth + (props.extendRight || 0)) + " " + lm.h} aria-hidden="true">
        ${paths.baseY != null && html`<line class="vdem-base" x1=${fx(baseX0)} x2=${fx(endPt.x)} y1=${fx(paths.baseY)} y2=${fx(paths.baseY)}
              stroke="var(--lane)" stroke-width=${1 / scale}
              stroke-dasharray=${(3 / scale) + " " + (4 / scale)}
              stroke-opacity=${props.hover ? 0.3 : 0.15}></line>`}
        <path class="vdem-line" d=${paths.line} fill="none" stroke="var(--lane)"
              stroke-width=${3.5 / scale} stroke-opacity=${1}
              stroke-linecap="butt"></path>
        <circle class="vdem-endpoint" cx=${fx(endPt.x)} cy=${fx(endPt.y)} r=${2.5 / scale}
                fill="var(--lane)"></circle>
      </svg>`;
  }

  function TimelineOverview(props) {
    var layout = props.layout;
    var stageRef = useRef(null);
    var canvasRef = useRef(null);
    /* the plate takes the keyboard on entry: focus stands on the first mark
       so Tab walks the record from inside the overview. that programmatic
       focus stays quiet — the preview is the reader's own hover or focus,
       not an automatic callout pinned over the scrub on arrival */
    var entryFocus = useRef(true);
    useEffect(function () {
      var el = canvasRef.current;
      var card = el && el.querySelector(".card");
      if (card) card.focus({ preventScroll: true });
    }, []);
    var sb = useState(function () {
      var tablet = window.innerWidth <= 1024;
      return { w: Math.max(320, window.innerWidth - (tablet ? 132 : 176)),
               h: Math.max(200, window.innerHeight - (props.headH || HEADER_H) - (tablet ? 16 : 24)) };
    });
    var box = sb[0], setBox = sb[1];
    var sp = useState(null); var prev = sp[0], setPrev = sp[1];
    /* the year scrub: a hairline across all seven lanes and one plain-English
       callout for the lane under the pointer. state changes only when the
       year or lane actually changes, so a sweep across the plate re-renders
       a handful of times, not once per pointer sample */
    var ss = useState(null); var scrub = ss[0], setScrub = ss[1];
    /* the index tooltip: what one lane's V-Dem reading measures, raised by
       hover or keyboard focus on the index name in the margin. pointer hover
       is bridged across the few pixels between label and tooltip; keyboard
       focus keeps its own direct show/hide path */
    var st = useState(null); var tip = st[0], setTip = st[1];
    var tipTimer = useRef(null);
    useEffect(function () {
      return function () {
        if (tipTimer.current) clearTimeout(tipTimer.current);
      };
    }, []);

    /* the miniature's own bounds: the seven event lanes, each the same height,
       and a zero origin — the viewport it is drawn over has no say in how tall
       the record is. Citations are not part of the shape of the decade: the
       endnotes live in the details and in their own reading panel, so the
       overview carries no strip for them.
       equal lanes divide the stage by the lane count; density is carried by
       the horizontal sequencing of the event rules rather than by taller or
       deeper lanes. one uniform scale, centred, and no gesture ever scrolls it. */
    var ovLanes = layout.lanes.filter(function (l) { return l.cat !== "Citations"; });
    var laneCount = ovLanes.length || 1;
    /* every lane shares the combined observed range: the highest plotted
       score touches the top register and the lowest the bottom, amplifying
       slope without letting any lane rescale itself away from the others */
    var firstVdemYear = Math.floor(layout.earliestAbs / 12);
    var firstVdemDataYear = firstVdemYear - 1;
    var range = ovLanes.reduce(function (a, l) {
      var key = VDEM_LANE[l.cat];
      var series = key ? VDEM.lanes[key] : null;
      if (!series) return a;
      Object.keys(series.values).forEach(function (ys) {
        var y = +ys;
        if (y < firstVdemYear - 1 || !Object.prototype.hasOwnProperty.call(layout.vdemX, y)) return;
        a.min = Math.min(a.min, series.values[ys]);
        a.max = Math.max(a.max, series.values[ys]);
      });
      return a;
    }, { min: 1, max: 0 });
    var curveMin = range.min, curveMax = range.max;
    if (curveMax <= curveMin) { curveMin = 0; curveMax = 1; }
    /* the plate is cropped to the record itself: the live canvas reserves a
       rail's clearance at each end, but the overview has no rail — that
       gutter would sit between the chart border and the coloured lines.
       Everything is still drawn in full-canvas coordinates; the crop only
       shifts and scales the window onto them. */
    var cropL = layout.pad;
    var cropW = layout.totalWidth - 2 * layout.pad;
    var contentW = layout.totalWidth;
    /* on a phone the right-hand linger costs almost a year-column of width;
       the record uses the full stage instead, which keeps the annual buttons
       at the 24px minimum on ordinary phone widths */
    var narrow = box.w < 480;
    var edgePad = narrow ? 0 : OV_EDGE_PAD_PX;
    var scaleW = Math.max(1, box.w - edgePad) / cropW;
    /* the year scale is part of the plate, not an overflow: its 48px band is
       reserved out of the stage before the lane height, the scale and the
       vertical centring are derived, so the whole record AND its year scale
       always sit inside the frame — records above the axis, axis within it */
    var stageH = Math.max(120, box.h - OV_YEARS_PX);
    /* a short window shrinks the plate rather than cropping the record;
       scattered blocks carry no row budget, so density never forces the
       whole panorama smaller */
    var lanePx = stageH / laneCount;
    var contentH = lanePx * laneCount / scaleW;
    var rows = computeLaneRows({ lanes: ovLanes }, {},
                               { stackTop: 0, bandsHeight: contentH, bandsBottom: contentH,
                                 equalLaneH: contentH / laneCount }).rows;
    var lanesBottom = rows.reduce(function (a, r) { return Math.max(a, r.y + r.h); }, 0);
    contentH = lanesBottom;

    /* measure the stage rather than assume it: the header wraps, the
       window resizes, and a stale box would either crop the record or
       leave it floating off centre. clientWidth/Height, not the client
       rect — the entrance animation scales the frame, and a rect measured
       mid-flight would feed the shrink back into the scale for good. */
    useEffect(function () {
      function measure() {
        var el = stageRef.current; if (!el) return;
        var w = el.clientWidth, h = el.clientHeight;
        if (w < 1 || h < 1) return;
        setBox(function (b) {
          return (Math.abs(b.w - w) < 0.5 && Math.abs(b.h - h) < 0.5)
            ? b : { w: w, h: h };
        });
      }
      measure();
      window.addEventListener("resize", measure);
      var ro = null;
      if (window.ResizeObserver && stageRef.current) {
        ro = new ResizeObserver(measure);
        ro.observe(stageRef.current);
      }
      return function () {
        window.removeEventListener("resize", measure);
        if (ro) ro.disconnect();
      };
    }, []);

    var scale = Math.max(0.0001, Math.min(scaleW, stageH / contentH));
    /* the record pins to the top and the category margin; only the right-hand
       linger is reserved beyond its final month */
    var tx = 0;
    var ty = 0;
    contentW = layout.totalWidth + edgePad / scale;
    var minYearPx = layout.years.reduce(function (a, yr) {
      return Math.min(a, (yr.right - yr.left) * scale);
    }, Infinity);
    var yearButtons = minYearPx >= 23.5;
    var firstYear = layout.years.length ? layout.years[0].year : 0;

    var markW = OV_MARK_PX / scale;
    var markStep = (OV_MARK_PX + OV_MARK_GAP_PX) / scale;
    var laneMarks = {};
    rows.forEach(function (lm) {
      var marks = lm.lane.cards.map(function (ev) {
        return { ev: ev, x: ev._x + CARD_W / 2 - markW / 2 };
      }).sort(function (a, b) {
        return a.x - b.x || (a.ev.id < b.ev.id ? -1 : a.ev.id > b.ev.id ? 1 : 0);
      });
      var minX = cropL;
      var maxX = cropL + cropW - markW;
      var i;
      for (i = 0; i < marks.length; i++) marks[i].x = Math.max(minX, Math.min(marks[i].x, maxX));
      for (i = 1; i < marks.length; i++) {
        if (marks[i].x < marks[i - 1].x + markStep) marks[i].x = marks[i - 1].x + markStep;
      }
      if (marks.length && marks[marks.length - 1].x > maxX) {
        marks[marks.length - 1].x = maxX;
        for (i = marks.length - 2; i >= 0; i--) {
          if (marks[i].x > marks[i + 1].x - markStep) marks[i].x = marks[i + 1].x - markStep;
        }
      }
      if (marks.length && marks[0].x < minX) {
        marks[0].x = minX;
        for (i = 1; i < marks.length; i++) {
          if (marks[i].x < marks[i - 1].x + markStep) marks[i].x = marks[i - 1].x + markStep;
        }
      }
      laneMarks[lm.lane.cat] = marks;
    });

    /* one preview, positioned from the card's transformed rect. anchoring
       by `bottom` when it sits above the card means its own height never
       has to be known — the box can be as tall as the title needs */
    function show(ev, el) {
      if (!el) return;
      if (entryFocus.current) { entryFocus.current = false; return; }
      var r = el.getBoundingClientRect();
      var pad = 10;
      var left = Math.max(pad, Math.min(r.left + r.width / 2 - OV_PREVIEW_W / 2,
                                        window.innerWidth - OV_PREVIEW_W - pad));
      var above = r.top > 170;
      setPrev({
        ev: ev, left: left,
        pos: above ? { bottom: (window.innerHeight - r.top + 10) + "px" }
                   : { top: (r.bottom + 10) + "px" }
      });
    }
    function hide(ev) {
      setPrev(function (p) { return p && p.ev.id === ev.id ? null : p; });
    }
    function showAtPoint(ev, x, y) {
      var pad = 10;
      var left = Math.max(pad, Math.min(x + 14, window.innerWidth - OV_PREVIEW_W - pad));
      var above = y > 170;
      setPrev({
        ev: ev, left: left,
        pos: above ? { bottom: (window.innerHeight - y + 12) + "px" }
                   : { top: (y + 12) + "px" }
      });
    }
    function stagePoint(e) {
      var el = stageRef.current; if (!el) return null;
      var r = el.getBoundingClientRect();
      return {
        cx: (e.clientX - r.left - tx) / scale + cropL,
        cy: (e.clientY - r.top - ty) / scale,
        x: e.clientX, y: e.clientY
      };
    }
    function nearestLaneMark(cat, cx) {
      var marks = laneMarks[cat] || [];
      var best = null, bestD = Infinity;
      for (var i = 0; i < marks.length; i++) {
        var d = Math.abs((marks[i].x + markW / 2 - cx) * scale);
        if (d < bestD) { bestD = d; best = marks[i]; }
      }
      return best ? { mark: best, distance: bestD } : null;
    }
    function laneAt(cy) {
      for (var i = 0; i < rows.length; i++) {
        if (cy >= rows[i].y && cy < rows[i].y + rows[i].h) return rows[i];
      }
      return null;
    }
    function onStageClick(e) {
      if (e.target.closest && e.target.closest("button, a")) return;
      var pt = stagePoint(e); if (!pt) return;
      var lane = laneAt(pt.cy); if (!lane) return;
      var hit = nearestLaneMark(lane.lane.cat, pt.cx);
      if (hit && hit.distance <= 12) activate(hit.mark.ev);
    }
    function activate(ev) {
      setPrev(null);
      props.onPick(ev);
    }

    /* the tooltip stands beside the margin cell, over the chart, on the
       reading side; aligned with that cell first, then shifted up only by
       the amount needed to keep the measured popover inside the viewport */
    function cancelTipHide() {
      if (!tipTimer.current) return;
      clearTimeout(tipTimer.current);
      tipTimer.current = null;
    }
    function showTip(key, label, el, change) {
      if (!el) return;
      cancelTipHide();
      setTip({ key: key, label: label, change: change || null,
               pos: { top: "-4px" } });
    }
    function hideTip(key, wait) {
      cancelTipHide();
      function check() {
        tipTimer.current = null;
        var tipEl = document.querySelector(".ov-tip");
        if (tipEl && tipEl.matches(":hover")) return;
        if (document.querySelector(".ov-cat:hover")) return;
        var active = document.activeElement;
        if (active && active.classList && active.classList.contains("ov-cat-idx")) return;
        if (active && active.closest && active.closest(".ov-tip")) return;
        setTip(function (t) { return t && t.key === key ? null : t; });
      }
      if (!wait) { check(); return; }
      tipTimer.current = setTimeout(check, 180);
    }

    /* measure the rendered gloss once and align it with its owning cell;
       if the viewport is too short, move it upward just enough to keep it
       visible rather than floating it wholly above the cell it belongs to */
    useLayoutEffect(function () {
      if (!tip || tip.placed) return undefined;
      var tipEl = document.getElementById("ov-idx-tip");
      var cell = tipEl && tipEl.closest(".ov-cat");
      if (!tipEl || !cell) return undefined;
      var tipBox = tipEl.getBoundingClientRect();
      var cellBox = cell.getBoundingClientRect();
      var lowestTop = window.innerHeight - tipBox.height - 8 - cellBox.top;
      var highestTop = 8 - cellBox.top;
      var top = Math.max(highestTop, Math.min(-4, lowestTop));
      if (Math.abs(tipBox.top - (cellBox.top + top)) > 0.5) {
        setTip(function (t) {
          if (!t || t.key !== tip.key) return t;
          return Object.assign({}, t, { pos: { top: top + "px" }, placed: true });
        });
      }
      return undefined;
    }, [tip]);

    /* Escape is a local dismissal for the index gloss alone: focus stays
       where it is, the overview stays open, and an open options sheet keeps
       its own first claim on the key */
    useEffect(function () {
      if (!tip) return undefined;
      function onTipEscape(e) {
        if (e.key !== "Escape" || document.querySelector(".mmenu")) return;
        cancelTipHide();
        setTip(null);
      }
      document.addEventListener("keydown", onTipEscape);
      return function () { document.removeEventListener("keydown", onTipEscape); };
    }, [tip]);

    function scrubXForYear(year) {
      var scoreYear = Math.min(year, layout.vdemLast);
      if (layout.vdemX && layout.vdemX[scoreYear] != null) return layout.vdemX[scoreYear];
      var match = null;
      layout.years.forEach(function (yr) { if (yr.year === year) match = yr; });
      return match ? match.mid : 0;
    }

    function onScrub(e) {
      var el = stageRef.current; if (!el) return;
      var r = el.getBoundingClientRect();
      var cx = (e.clientX - r.left - tx) / scale + cropL;
      var cy = (e.clientY - r.top - ty) / scale;
      var lane = null, year = null;
      rows.forEach(function (lm) { if (cy >= lm.y && cy < lm.y + lm.h) lane = lm; });
      layout.years.forEach(function (yr) { if (cx >= yr.left && cx < yr.right) year = yr; });
      if (!lane || !year || !VDEM_LANE[lane.lane.cat]) {
        setPrev(null);
        setScrub(function (s) { return s && s.keyboard ? s : null; });
        return;
      }
      var previewHit = nearestLaneMark(lane.lane.cat, cx);
      if (previewHit && previewHit.distance <= 12) showAtPoint(previewHit.mark.ev, e.clientX, e.clientY);
      else setPrev(null);
      var mx = e.clientX, my = e.clientY;
      setScrub(function (s) {
        if (s && s.keyboard) return s;
        if (s && s.year === year.year && s.cat === lane.lane.cat &&
            Math.abs(s.mx - mx) < 8 && Math.abs(s.my - my) < 8) return s;
        return { year: year.year, cat: lane.lane.cat, mid: scrubXForYear(year.year), mx: mx, my: my };
      });
    }

    /* the year scale is also the keyboard path into the same comparison:
       activating a year pins only its year and lane; the render below derives
       fresh coordinates from the current layout, so resizing cannot leave the
       hairline on a stale position */
    function chooseYear(yr) {
      var cat = ovLanes[0] && ovLanes[0].cat;
      if (!cat) return;
      setScrub(function (s) {
        if (s && s.keyboard && s.year === yr.year) return null;
        return { year: yr.year, cat: cat, keyboard: true };
      });
    }

    /* keyboard selection owns a year, not a coordinate: derive its year-end
       anchor and panel position from the live layout and stage geometry on
       every render. The overview itself never turns around with the reading
       canvas: time always progresses left to right here */
    var activeScrub = scrub;
    if (scrub && scrub.keyboard) {
      var selectedYear = null;
      layout.years.forEach(function (yr) { if (yr.year === scrub.year) selectedYear = yr; });
      var stageEl = stageRef.current;
      if (!selectedYear || !stageEl) activeScrub = null;
      else {
        var stageRect = stageEl.getBoundingClientRect();
        var anchorX = scrubXForYear(selectedYear.year);
        var yearX = stageRect.left + tx + (anchorX - cropL) * scale;
        activeScrub = { year: scrub.year, cat: scrub.cat, keyboard: true,
                        mid: anchorX, mx: yearX,
                        my: stageRect.top + ty + contentH * scale / 2 };
      }
    }

    /* one scrub, every lane: the score at the first plotted year against the
       score beneath the pointer (clamped to v16's final rated year). numbers
       need no new chrome copy; lane names already speak the reader's language */
    var scrubRows = [];
    var scrubScoreYear = null;
    if (activeScrub) {
      scrubScoreYear = Math.min(activeScrub.year, layout.vdemLast);
      ovLanes.forEach(function (lm) {
        var key = VDEM_LANE[lm.cat];
        var series = key ? VDEM.lanes[key] : null;
        if (!series) return;
        var va = series.values[String(firstVdemDataYear)];
        var vb = series.values[String(scrubScoreYear)];
        if (va == null || vb == null) return;
        var cat = CATMAP[lm.cat] || { plain: lm.cat, color: "var(--c-cites)" };
        scrubRows.push({ key: key, label: cat.plain, color: cat.color,
                         a: va, b: vb, d: vb - va });
      });
    }
    var scrubLeft = 8, scrubTop = 8;
    if (activeScrub) {
      var rightRoom = activeScrub.mx + 14 + OV_SCORE_W + 8 <= window.innerWidth;
      scrubLeft = rightRoom ? activeScrub.mx + 14 : activeScrub.mx - 14 - OV_SCORE_W;
      scrubLeft = Math.max(8, Math.min(scrubLeft, window.innerWidth - OV_SCORE_W - 8));
      scrubTop = Math.max(8, Math.min(activeScrub.my - OV_SCORE_H / 2,
                                      window.innerHeight - OV_SCORE_H - 8));
    }

    var prevCat = prev ? (CATMAP[prev.ev.category] || { plain: prev.ev.category, ink: "var(--c-cites-ink)", tint: "var(--c-cites-tint)" }) : null;
    var vdemCaption = fill(T["vdem-overview-caption"], {
      y0: fmtYearNum(firstVdemDataYear), y1: fmtYearNum(layout.vdemLast),
      a: curveMin.toFixed(2), b: curveMax.toFixed(2) });
    var vdemKeys = Object.keys(VDEM.lanes);
    var vdemYears = vdemKeys.length ? Object.keys(VDEM.lanes[vdemKeys[0]].values).sort() : [];

    function renderIndexTip() {
      if (!tip) return null;
      return html`<div class="ov-tip" id="ov-idx-tip" role="tooltip"
          onMouseEnter=${function () { cancelTipHide(); }}
          onMouseLeave=${function () { hideTip(tip.key, true); }}
          style=${Object.assign({ left: "calc(100% + 10px)", width: OV_TIP_W + "px" }, tip.pos)}>
        <span class="ovt-name">${tip.label}</span>
        ${tip.change && html`<span class="ovt-change">
          <span class="ovt-change-label">${fill(T["vdem-tip-change"], { y0: fmtYearNum(tip.change.y0), y1: fmtYearNum(tip.change.y1) })}</span>
          <span class="ovt-change-delta">${(Math.abs(tip.change.d) < 0.005 ? "±0.00" : (tip.change.d < 0 ? "−" : "+") + Math.abs(tip.change.d).toFixed(2))}</span>
          <span class="ovt-change-values">${tip.change.a.toFixed(2) + " → " + tip.change.b.toFixed(2)}</span>
        </span>`}
        <span class="ovt-body">${T["vdem-tip-" + tip.key]}</span>
        <span class="ovt-scale">${T["vdem-tip-scale"]}</span>
        <a class="ovt-link" href=${VDEM_INDEX_URL[tip.key]} target="_blank" rel="noopener"
            onBlur=${function () { hideTip(tip.key, true); }}>${T["vdem-index-reference"]}<span class="sr-only"> ${T["opens-new-tab"]}</span></a>
      </div>`;
    }

    return html`
      <div class="ov-region" id="timeline-overview" role="region" tabIndex=${-1}
           aria-label=${T["overview-region"]}>
        <div class="ov-frame">
          <div class="ov-margin">
            <span class="ov-margin-rule" aria-hidden="true"
                  style=${{ top: ty + "px", height: (contentH * scale) + "px" }}></span>
            ${rows.map(function (lm) {
              var cat = CATMAP[lm.lane.cat] || { color: "var(--c-cites)", plain: lm.lane.cat };
              /* the lane's V-Dem index, named under the category and marked
                 as a separate reading: the curve behind the marks is one
                 expert-coded index, not the event record itself. hovering the
                 cell or focusing its reference link raises what it measures */
              var idxKey = VDEM_LANE[lm.lane.cat];
              var idxSeries = idxKey ? VDEM.lanes[idxKey] : null;
              var idxLabel = idxSeries ? (T["vdem-idx-" + idxKey] || idxSeries.label) : null;
              var idxA = idxSeries ? idxSeries.values[String(firstVdemDataYear)] : null;
              var idxB = idxSeries ? idxSeries.values[String(layout.vdemLast)] : null;
              var idxChange = idxA != null && idxB != null ? { y0: firstVdemDataYear, y1: layout.vdemLast, a: idxA, b: idxB, d: idxB - idxA } : null;
              var compact = narrow || lm.h * scale < 92;
              var showIdx = lm.h * scale >= (narrow ? 44 : 56);
              return html`<div key=${lm.lane.cat} class=${"ov-cat" + (compact ? " compact" : "") + (lm.lane.cat === "Citations" ? " cite" : "")}
                  style=${{ top: (ty + lm.y * scale) + "px", height: (lm.h * scale) + "px" }}
                  onMouseEnter=${idxLabel ? function (e) { showTip(idxKey, idxLabel, e.currentTarget, idxChange); } : undefined}
                  onMouseLeave=${idxLabel ? function () { hideTip(idxKey, true); } : undefined}>
                <span class="ov-cat-stripe" style=${{ background: cat.color }}></span>
                <span class="ov-cat-text">
                  <span class="ov-cat-topline">
                    <span class="ov-cat-name">${compact ? cat.short : cat.plain}</span>
                    <span class="ov-cat-count">${lm.lane.cards.length}</span>
                  </span>
                  ${idxLabel && showIdx && html`<a class="ov-cat-idx" href=${VDEM_INDEX_URL[idxKey]} target="_blank" rel="noopener"
                      aria-describedby=${tip && tip.key === idxKey ? "ov-idx-tip" : undefined}
                      onFocus=${function (e) { showTip(idxKey, idxLabel, e.currentTarget.closest(".ov-cat") || e.currentTarget, idxChange); }}
                      onBlur=${function () { hideTip(idxKey, true); }}>
                    ${compact ? html`<span class="vdem-idx-src">V-Dem</span>` : vdemIndexNameNodes(idxLabel)}<span class="sr-only"> ${T["opens-new-tab"]}</span>
                  </a>`}
                </span>
                ${tip && tip.key === idxKey && renderIndexTip()}
              </div>`;
            })}
          </div>
          <div class="ov-stage" ref=${stageRef} onPointerMove=${onScrub}
               onPointerLeave=${function () { setPrev(null); setScrub(function (s) { return s && s.keyboard ? s : null; }); }}
               onClick=${onStageClick}>
            <div class="ov-canvas" ref=${canvasRef}
                 style=${{ width: contentW + "px", height: contentH + "px",
                           "--ov-ring": (5 / scale) + "px",
                           transform: "translate(" + (tx - cropL * scale) + "px," + ty + "px) scale(" + scale + ")" }}>
              <div class="ov-year-bands" aria-hidden="true">
                ${layout.years.map(function (yr) {
                  if (yr.year % 2) return null;
                  return html`<span key=${yr.year} class="ov-year-band"
                      style=${{ left: yr.left + "px", width: (yr.right - yr.left) + "px" }}></span>`;
                })}
              </div>
              ${rows.map(function (lm) {
                var cat = CATMAP[lm.lane.cat] || { color: "var(--c-cites)", plain: lm.lane.cat };
                return html`<div key=${lm.lane.cat}
                    class=${"lane" + (lm.collapsed ? " collapsed" : "") + (lm.lane.cat === "Citations" ? " cite" : "")}
                    style=${{ left: 0, top: lm.y + "px", width: contentW + "px", height: lm.h + "px",
                              "--lane": cat.color }}>
                  <${VdemRibbon} layout=${layout} lm=${lm} scale=${scale}
                      curveMin=${curveMin} curveMax=${curveMax}
                      extendRight=${edgePad / scale}
                      hover=${!!(activeScrub && activeScrub.cat === lm.lane.cat)} />
                  ${lm.collapsed ? null : laneMarks[lm.lane.cat].map(function (mark) {
                    var ev = mark.ev;
                    return html`<${Card} key=${ev.id} ev=${ev}
                      x=${mark.x} y=${0}
                      width=${markW} markW=${markW} cardH=${lm.h} lines=${lm.lines} static=${true}
                      previewed=${!!(prev && prev.ev.id === ev.id)} />`;
                  })}
                </div>`;
              })}
            </div>
            <div class="ov-grid" aria-hidden="true"
                 style=${{ left: tx + "px", width: (cropW * scale + edgePad) + "px" }}>
              ${rows.slice(1).map(function (lm) {
                return html`<span key=${lm.lane.cat} class="ov-rule" style=${{ top: (ty + lm.y * scale) + "px" }}></span>`;
              })}
              <span class="ov-rule base" style=${{ top: (ty + lanesBottom * scale) + "px" }}></span>
              ${activeScrub && html`<span class="ov-hairline"
                  style=${{ left: ((activeScrub.mid - cropL) * scale) + "px", top: ty + "px",
                            height: (contentH * scale) + "px" }}></span>`}
            </div>
            <div class="ov-years" style=${{ top: (ty + lanesBottom * scale) + "px" }}>
              ${layout.years.map(function (yr) {
                var pressed = !!(scrub && scrub.keyboard && scrub.year === yr.year);
                var label = fill(T["overview-compare-year"] || "Show V-Dem score changes from {y0} to {a}",
                                 { y0: fmtYearNum(firstVdemDataYear),
                                   a: fmtYearNum(Math.min(yr.year, layout.vdemLast)) });
                var pos = { left: (tx + (yr.left - cropL) * scale) + "px", width: ((yr.right - yr.left) * scale) + "px" };
                var fullYearText = fmtYearNum(yr.year);
                var yearText = narrow && yr.year !== firstYear && yr.year !== lastYear
                  ? fullYearText.slice(-2) : fullYearText;
                if (!yearButtons) {
                  if ((yr.year - firstYear) % 2) return null;
                  return html`<span key=${yr.year} class="ov-year ov-year-static" aria-hidden="true" style=${pos}>${yearText}</span>`;
                }
                return html`<button key=${yr.year} type="button" class="ov-year ov-year-choice"
                    aria-pressed=${pressed ? "true" : "false"} aria-label=${label} title=${label}
                    onClick=${function () { chooseYear(yr); }}
                    style=${pos}>
                  ${yearText}</button>`;
              })}
              ${layout.years.map(function (yr) {
                return html`<span key=${"t" + yr.year} class="ov-year-tick" aria-hidden="true"
                    style=${{ left: (tx + (yr.boundary - cropL) * scale) + "px" }}></span>`;
              })}
              <span class="ov-vdem-caption">${vdemCaption}</span>
            </div>
          </div>
        </div>
        <div class="sr-only"><table>
          <caption>${T["vdem-data-caption"]}</caption>
          <thead><tr>
            <th scope="col">${T["vdem-year"]}</th>
            ${vdemKeys.map(function (key) {
              return html`<th key=${key} scope="col">${T["vdem-idx-" + key] || VDEM.lanes[key].label}</th>`;
            })}
          </tr></thead>
          <tbody>
            ${vdemYears.map(function (year) {
              return html`<tr key=${year}>
                <th scope="row">${fmtYearNum(+year)}</th>
                ${vdemKeys.map(function (key) {
                  return html`<td key=${key}>${VDEM.lanes[key].values[year].toFixed(3)}</td>`;
                })}
              </tr>`;
            })}
          </tbody>
        </table></div>
        ${prev && html`<div class="ov-preview" id="ov-preview" role="tooltip"
            style=${Object.assign({ left: prev.left + "px", width: OV_PREVIEW_W + "px" }, prev.pos)}>
          <span class="ovp-say">${T["overview-preview"]}</span>
          <span class="ovp-top">
            <span class="ovp-date">${prev.ev._disp || prev.ev.date}</span>
            <span class="ovp-cat" style=${{ color: prevCat.ink, background: prevCat.tint }}>${prevCat.plain}</span>
          </span>
          <span class="ovp-title">${prev.ev.title}</span>
        </div>`}
        ${activeScrub && activeScrub.keyboard && scrubRows.length && html`<div class="ov-scrub" role="status"
            style=${{ left: scrubLeft + "px", top: scrubTop + "px", width: OV_SCORE_W + "px" }}>
          <span class="ovs-year">${fmtYearNum(firstVdemDataYear) + "–" + fmtYearNum(scrubScoreYear)}</span>
          ${scrubRows.map(function (row) {
            var flat = Math.abs(row.d) < 0.005;
            return html`<span key=${row.key} class="ovs-row">
              <span class="ovs-dot" style=${{ background: row.color }}></span>
              <span class="ovs-lane">${row.label}</span>
              <span class=${"ovs-delta" + (flat ? "" : row.d < 0 ? " down" : " up")}>
                ${flat ? "±0.00" : (row.d < 0 ? "−" : "+") + Math.abs(row.d).toFixed(2)}</span>
              <span class="ovs-values">${row.a.toFixed(2) + " → " + row.b.toFixed(2)}</span>
            </span>`;
          })}
        </div>`}
      </div>`;
  }

  /* ------------------------------------------------------------------ *
   * Dropdown — the native <select> popup is os-rendered chrome that no
   * css reaches: tiny system type, no theme, no indic fallback shaping.
   * This is a small listbox in the page's own typography instead:
   * button face, themed popup, full keyboard support, closes on escape
   * or a click anywhere outside.
   * ------------------------------------------------------------------ */
  function Dropdown(props) {
    var so = useState(false), open = so[0], setOpen = so[1];
    var sa = useState(-1), active = sa[0], setActive = sa[1];
    var wrapRef = useRef(null);
    var listRef = useRef(null);
    var btnRef = useRef(null);

    var curIdx = -1, current = null;
    props.options.forEach(function (o, i) {
      if (String(o.v) === String(props.value)) { curIdx = i; current = o; }
    });

    /* close on outside press or escape; escape returns focus to the face */
    useEffect(function () {
      if (!open) return;
      function onDoc(e) {
        if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
      }
      document.addEventListener("mousedown", onDoc);
      return function () { document.removeEventListener("mousedown", onDoc); };
    }, [open]);

    /* on open, the active item is the selected one and the list takes focus */
    useEffect(function () {
      if (!open) return;
      setActive(curIdx >= 0 ? curIdx : 0);
      if (listRef.current) listRef.current.focus();
    }, [open]);

    /* keep the active item inside the scroll window */
    useEffect(function () {
      if (!open || active < 0 || !listRef.current) return;
      var el = listRef.current.children[active];
      if (el && el.scrollIntoView) {
        var lr = listRef.current.getBoundingClientRect(), er = el.getBoundingClientRect();
        if (er.bottom > lr.bottom) listRef.current.scrollTop += er.bottom - lr.bottom;
        else if (er.top < lr.top) listRef.current.scrollTop -= lr.top - er.top;
      }
    }, [active, open]);

    function close(refocus) {
      setOpen(false);
      if (refocus && btnRef.current) btnRef.current.focus();
    }
    function pick(v) {
      close(true);
      props.onPick(v);
    }
    function onListKey(e) {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive(function (a) { return Math.min(props.options.length - 1, a + 1); }); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setActive(function (a) { return Math.max(0, a - 1); }); }
      else if (e.key === "Home") { e.preventDefault(); setActive(0); }
      else if (e.key === "End") { e.preventDefault(); setActive(props.options.length - 1); }
      else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (active >= 0 && props.options[active] && !props.options[active].disabled) pick(props.options[active].v);
      }
      else if (e.key === "Escape") { e.preventDefault(); close(true); }
      else if (e.key === "Tab") { close(false); }
    }
    function onFaceKey(e) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setOpen(true);
      }
    }

    return html`
      <div class=${"dd" + (props.className ? " " + props.className : "")} ref=${wrapRef}>
        <button type="button" class="dd-face" ref=${btnRef} disabled=${props.disabled}
                aria-haspopup="listbox" aria-expanded=${open ? "true" : "false"}
                aria-label=${props.ariaLabel} title=${props.title}
                onClick=${function () { setOpen(function (o) { return !o; }); }}
                onKeyDown=${onFaceKey}>
          <span class="dd-label${current ? "" : " ph"}">${current ? current.label : props.placeholder}</span>
          <span class="dd-caret" aria-hidden="true">▾</span>
        </button>
        ${open && html`
          <ul class="dd-pop" role="listbox" ref=${listRef} tabIndex="-1"
              aria-label=${props.ariaLabel} onKeyDown=${onListKey}
              aria-activedescendant=${active >= 0 ? (props.className || "dd") + "-opt-" + active : undefined}>
            ${props.options.map(function (o, i) {
              return html`<li key=${String(o.v)} role="option" aria-selected=${i === curIdx ? "true" : "false"}
                  id=${(props.className || "dd") + "-opt-" + i}
                  aria-disabled=${o.disabled ? "true" : undefined}
                  class=${"dd-item" + (i === active ? " active" : "") + (i === curIdx ? " sel" : "") + (o.disabled ? " disabled" : "")}
                  onMouseEnter=${function () { if (!o.disabled) setActive(i); }}
                  onClick=${function () { if (!o.disabled) pick(o.v); }}>
                <span class="dd-item-label">${o.label}</span>
                ${i === curIdx ? html`<span class="dd-tick" aria-hidden="true">✓</span>` : null}
              </li>`;
            })}
          </ul>`}
      </div>`;
  }

  /* ------------------------------------------------------------------ *
   * MobileMenu — the options menu at every width. On phones and tablets it
   * is one flat scrolling sheet; at reading widths it becomes a compact panel
   * anchored beneath its labelled trigger. One flat control order holds the
   * three themes spelled out as direct links, every language in its own script,
   * every jump year, and at the foot the source and attribution. */
  function MobileMenu(props) {
    /* phones and tablets keep the full-screen sheet: its close control lands
       exactly where the hamburger was — measured, not guessed, so any header
       geometry is correct by construction. Reading widths position a compact
       panel beneath the labelled trigger instead. */
    var closeRef = useRef(null);
    var mastRef = useRef(null);
    var searchPosRef = useRef(null);
    var headRef = useRef(null);
    var sheetRef = useRef(null);
    useEffect(function () {
      if (!props.open) return;
      /* every piece of the chrome is placed by measuring the live header,
         so any geometry — phone, tablet, rotated — is correct by
         construction. re-measured on resize while the sheet is open:
         a rotation must not strand the clones at stale coordinates */
      function place() {
        var hb = document.querySelector(".menu-btn"), x = closeRef.current;
        /* the sheet belongs to the hamburger. if a rotation or resize hides
           the trigger — the desktop width carries every control the sheet
           does — the sheet has no business staying open, and measuring a
           hidden button would strand the clones at the origin */
        if (hb && !hb.getBoundingClientRect().width) { props.onClose(); return; }
        var sheet = sheetRef.current;
        var desktop = window.matchMedia("(min-width:768px)").matches;
        function clearFixed(el) {
          if (!el) return;
          el.style.position = "";
          el.style.left = "";
          el.style.top = "";
          el.style.width = "";
          el.style.height = "";
          el.style.margin = "";
          el.style.zIndex = "";
        }
        function clearSheetPosition() {
          if (!sheet) return;
          sheet.style.left = "";
          sheet.style.top = "";
          sheet.style.right = "";
          sheet.style.bottom = "";
          sheet.style.width = "";
          sheet.style.maxHeight = "";
        }
        if (desktop) {
          [x, searchPosRef.current, mastRef.current].forEach(clearFixed);
          if (headRef.current) {
            headRef.current.style.height = "";
            headRef.current.style.boxSizing = "";
            headRef.current.style.padding = "";
          }
          if (sheet && hb) {
            var r0 = hb.getBoundingClientRect();
            var margin = 12, gap = 8;
            var width = Math.min(600, window.innerWidth - margin * 2);
            var left = Math.max(margin, Math.min(r0.right - width, window.innerWidth - width - margin));
            var top = r0.bottom + gap;
            var maxH = Math.min(window.innerHeight * .8, window.innerHeight - top - margin);
            if (maxH < 240) {
              var preferred = Math.min(240, window.innerHeight - margin * 2);
              top = Math.max(margin, window.innerHeight - margin - preferred);
              maxH = Math.min(window.innerHeight * .8, window.innerHeight - top - margin);
            }
            sheet.style.left = left + "px";
            sheet.style.top = top + "px";
            sheet.style.right = "auto";
            sheet.style.bottom = "auto";
            sheet.style.width = width + "px";
            sheet.style.maxHeight = maxH + "px";
          }
          return;
        }
        clearSheetPosition();
        var xw = 0;
        if (hb && x) {
          var r = hb.getBoundingClientRect();
          xw = r.width;
          x.style.position = "fixed";
          x.style.left = r.left + "px";
          x.style.top = r.top + "px";
          x.style.width = r.width + "px";
          x.style.height = r.height + "px";
          x.style.margin = "0";
          x.style.zIndex = "111";
          var xr = r;
        }
        /* the masthead does not move when the sheet opens: same element
           geometry, same class, same markup — the header appears to stay
           while everything beneath it becomes the menu. but the width is
           the menu's own: the sheet has room the header did not, so the
           title may run as far as the close control rather than keep the
           header's truncation */
        var sw = document.querySelector(".topbar .search-wrap"), swc = searchPosRef.current;
        if (sw && swc) {
          var r3 = sw.getBoundingClientRect();
          swc.style.position = "fixed";
          swc.style.left = r3.left + "px";
          swc.style.top = r3.top + "px";
          swc.style.width = r3.width + "px";
          swc.style.height = r3.height + "px";
          swc.style.zIndex = "111";
          /* each clone keeps its own measured height: the field must stand
             exactly as tall open as closed, never stretched to the button */
        }
        var mh = document.querySelector(".topbar .masthead"), mc = mastRef.current;
        if (mh && mc) {
          var r2 = mh.getBoundingClientRect();
          mc.style.position = "fixed";
          mc.style.left = r2.left + "px";
          mc.style.top = r2.top + "px";
          var avail = hb ? (xr.left - r2.left - 12) : r2.width;
          mc.style.width = Math.max(r2.width, avail) + "px";
          mc.style.height = r2.height + "px";
          mc.style.margin = "0";
          mc.style.zIndex = "111";
          mc.innerHTML = mh.innerHTML;
        }
        /* the body begins below the lowest edge of the fixed chrome —
           measured, never assumed, so no header layout can occlude it */
        var bottom = 0;
        [closeRef.current, searchPosRef.current, mastRef.current].forEach(function (el) {
          if (el) { var b = el.getBoundingClientRect().bottom; if (b > bottom) bottom = b; }
        });
        if (headRef.current && bottom > 0) {
          headRef.current.style.height = Math.ceil(bottom + 6) + "px";
          headRef.current.style.boxSizing = "border-box";
          headRef.current.style.padding = "0";
        }
      }
      place();
      window.addEventListener("resize", place);
      /* the sheet is modal in truth, not just in aria: focus moves inside
         on open and home to the hamburger on close */
      if (sheetRef.current) sheetRef.current.focus();
      var invoker = document.querySelector(".menu-btn");
      return function () {
        window.removeEventListener("resize", place);
        if (invoker && invoker.getBoundingClientRect().width) invoker.focus();
      };
    }, [props.open]);

    /* keep Tab walking the sheet's own controls while it is open */
    function onMenuKey(e) {
      if (e.key !== "Tab") return;
      var sheet = e.currentTarget;
      var f = [].slice.call(sheet.querySelectorAll('button:not([disabled]), a[href], input, select, [tabindex]:not([tabindex="-1"])'))
        .filter(function (el) { return el.getBoundingClientRect().width > 0; });
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }

    useEffect(function () {
      if (!props.open) return;
      var onKey = function (e) { if (e.key === "Escape") props.onClose(); };
      window.addEventListener("keydown", onKey);
      return function () { window.removeEventListener("keydown", onKey); };
    }, [props.open]);
    if (!props.open) return null;
    function tick(on) {
      return on ? html`<span class="mmenu-tick" aria-hidden="true">\u00a0\u2713</span>` : null;
    }
    function flow(items) { return items; }
    function menuViewItem(v, label) {
      var current = props.view === v;
      if (MULTI_PAGE) {
        return html`<li key=${v} role="presentation"><a class=${"mmenu-link mmenu-view-btn" + (current ? " active" : "")}
            href=${pathForView(v)} aria-current=${current ? "page" : undefined}
            onClick=${function (e) { activateViewLink(e, v, props.onSetView, props.onClose); }}>
          ${label}${tick(current)}</a></li>`;
      }
      return html`<li key=${v} role="presentation"><button class=${"mmenu-link mmenu-view-btn" + (current ? " active" : "")}
          role="radio" aria-checked=${current ? "true" : "false"}
          onClick=${function () { props.onSetView(v); }}>
        ${label}${tick(current)}</button></li>`;
    }
    var themes = [["light", T["theme-light"]], ["dark", T["theme-dark"]], ["bw", T["theme-bw"]]];
    return html`
      <div class="mmenu-backdrop" onClick=${props.onClose}></div>
      <div class="mmenu" id="mmenu" role="dialog" aria-modal="true" aria-labelledby="mmenu-title" tabIndex=${-1} ref=${sheetRef} onKeyDown=${onMenuKey}>
        <div class="masthead mmenu-masthead" ref=${mastRef} aria-hidden="true"></div>
        <div class="mmenu-search" ref=${searchPosRef}>${searchBox(props, "mm")}</div>
        <div class="mmenu-head" ref=${headRef}>
          <h2 class="mmenu-heading" id="mmenu-title">${T["menu-title"]}</h2>
          <button class="icon-btn mmenu-x" ref=${closeRef} onClick=${props.onClose} aria-label=${T["menu-close"]}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"
                 stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
              <path d="M2 2 L10 10 M10 2 L2 10" /></svg>
          </button>
        </div>
        <div class="mmenu-body">
          <div class="mmenu-sec">
            <h3 class="mmenu-title" id="mmenu-view-title">${T["menu-view"]}</h3>
            <ul role=${MULTI_PAGE ? undefined : "radiogroup"} aria-labelledby="mmenu-view-title" class="mmenu-list" onKeyDown=${MULTI_PAGE ? undefined : radioGroupKey}>
              ${menuViewItem("timeline", T["timeline-open"])}
              ${props.overviewAvailable ? menuViewItem("overview", T["overview-open"]) : null}
              ${menuViewItem("register", T["view-register"])}
            </ul>
          </div>
          <div class="mmenu-sec">
            <h3 class="mmenu-title" id="mmenu-theme-title">${T["menu-theme"]}</h3>
            <ul role="radiogroup" aria-labelledby="mmenu-theme-title" class="mmenu-list" onKeyDown=${radioGroupKey}>
              ${flow(themes.map(function (th) {
                return html`<li key=${th[0]} role="presentation"><button class=${"mmenu-link" + (props.theme === th[0] ? " active" : "")}
                    role="radio" aria-checked=${props.theme === th[0] ? "true" : "false"}
                    onClick=${function () { props.onSetTheme(th[0]); props.onClose(); }}>
                  ${th[1]}${tick(props.theme === th[0])}</button></li>`;
              }))}
            </ul>
          </div>
          <div class="mmenu-sec">
            <h3 class="mmenu-title" id="mmenu-lang-title">${T["lang-aria"]}</h3>
            <ul role="radiogroup" aria-labelledby="mmenu-lang-title" class="mmenu-list" onKeyDown=${radioGroupKey}>
              ${flow(LANGS.map(function (l) {
                return html`<li key=${l.code} role="presentation"><button class=${"mmenu-link" + (props.lang === l.code ? " active" : "")}
                    role="radio" aria-checked=${props.lang === l.code ? "true" : "false"}
                    onClick=${function () { props.onLang({ target: { value: l.code } }); props.onClose(); }}>
                  ${l.name}${tick(props.lang === l.code)}</button></li>`;
              }))}
            </ul>
          </div>
          <div class="mmenu-sec">
            <h3 class="mmenu-title" id="mmenu-time-title">${T["menu-time"]}</h3>
            <ul role="radiogroup" aria-labelledby="mmenu-time-title" class="mmenu-list" onKeyDown=${radioGroupKey}>
              ${flow([["fwd", T["time-fwd"]], ["back", T["time-back"]]].map(function (d) {
                return html`<li key=${d[0]} role="presentation"><button class=${"mmenu-link" + (props.timeDir === d[0] ? " active" : "")}
                    role="radio" aria-checked=${props.timeDir === d[0] ? "true" : "false"}
                    onClick=${function () { props.onSetTime(d[0]); props.onClose(); }}>
                  ${d[1]}${tick(props.timeDir === d[0])}</button></li>`;
              }))}
            </ul>
          </div>
          <div class="mmenu-sec">
            <h3 class="mmenu-title">${T["jump-tip"]}</h3>
            <ul role="list" class="mmenu-list">
              ${flow(props.years.map(function (y) {
                return html`<li key=${y.y} role="listitem"><button class=${"mmenu-link mmenu-year" + (y.future ? " future" : "")}
                    disabled=${y.future ? true : undefined}
                    onClick=${function () { props.onJump({ target: { value: String(y.y) } }); props.onClose(); }}>
                  ${y.y}</button></li>`;
              }))}
            </ul>
          </div>
          <div class="mmenu-sec">
            <h3 class="mmenu-title">${T["views-title"]}</h3>
            <dl class="mmenu-views">
              <div class="mmenu-view">
                <dt>${T["timeline-open"]}</dt>
                <dd>
                  <p class="mmenu-view-copy">${fillNodes(T["views-timeline"], {
                    hrw: html`<span class="mmenu-inline-name" dir="ltr"><a class="mmenu-inline-link" href="https://www.hrw.org" target="_blank" rel="noopener">Human Rights Watch<span class="sr-only"> ${T["opens-new-tab"]}</span></a></span>`,
                    story: html`<span class="mmenu-inline-name" dir="ltr"><a class="mmenu-inline-link mmenu-story-link" href=${REPORT_URL} target="_blank" rel="noopener"><em>“So What’s This Democracy We’re Talking About?”</em><span class="sr-only"> ${T["opens-new-tab"]}</span></a> Modi's Authoritarian Playbook in India</span>`
                  })}</p>
                </dd>
              </div>
              <div class="mmenu-view">
                <dt>${T["overview-open"]}</dt>
                <dd>
                  <p class="mmenu-view-copy">${fillNodes(T["views-overview"], {
                    vdem: html`<span class="mmenu-inline-name" dir="ltr">Varieties of Democracy (<a class="mmenu-inline-link" href="https://v-dem.net" target="_blank" rel="noopener" dir="ltr">V-Dem<span class="sr-only"> ${T["opens-new-tab"]}</span></a>)</span>`
                  })}${" "}<span class="mmenu-index-label">${T["views-indices-label"]}</span>${" "}<span class="mmenu-index-list">${VDEM_INDEX_INFO.map(function (item, i) {
                    var key = item[0], url = item[1];
                    return html`<span key=${key}><a class="mmenu-index-link" href=${url} target="_blank" rel="noopener">${T["vdem-idx-" + key] || VDEM.lanes[key].label}<span class="sr-only"> ${T["opens-new-tab"]}</span></a>${i < VDEM_INDEX_INFO.length - 1 ? ", " : ""}</span>`;
                  })}</span></p>
                </dd>
              </div>
              <div class="mmenu-view">
                <dt>${T["view-register"]}</dt>
                <dd><p class="mmenu-view-copy">${T["views-logbook"]}</p></dd>
              </div>
            </dl>
          </div>
          <div class="mmenu-foot">
            <div class="mmenu-credit" dir="ltr">
              <div class="mmenu-credit-item">
                <a class="mmenu-credit-link" href=${REPORT_URL} target="_blank" rel="noopener">
                  <span class="mmenu-credit-mark" aria-hidden="true"><${HrwMark} size=${48} /></span>
                  <span class="sr-only">Human Rights Watch report (${T["opens-new-tab"]})</span>
                </a>
                <p class="mmenu-copyline">Report © 2026 Human Rights Watch /${" "}
                  <a class="mmenu-copylink" href="https://creativecommons.org/licenses/by-nc-nd/3.0/us/" target="_blank" rel="noopener">CC BY-NC-ND 3.0 US<span class="sr-only"> ${T["opens-new-tab"]}</span></a></p>
              </div>
              <div class="mmenu-credit-item">
                <a class="mmenu-credit-link" href="https://v-dem.net" target="_blank" rel="noopener">
                  <img class="mmenu-credit-vdem" src="/vdem-logo.png" width="860" height="260" alt="" />
                  <span class="sr-only">Varieties of Democracy (V-Dem) (${T["opens-new-tab"]})</span>
                </a>
                <p class="mmenu-copyline">V-Dem dataset © 2026 Varieties of Democracy /${" "}
                  <a class="mmenu-copylink" href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0<span class="sr-only"> ${T["opens-new-tab"]}</span></a></p>
              </div>
            </div>
            <p class="mmenu-disclaimer" dir="auto">${T["cr-public-service"]}</p>
            <p class="mmenu-cr" dir="ltr">${T["cr-label"]} © Mahesh Shantaram /${" "}
              <a href="https://thecontrarian.in" target="_blank" rel="noopener">thecontrarian.in<span class="sr-only"> ${T["opens-new-tab"]}</span></a></p>
          </div>
        </div>
      </div>`;
  }

  function EventList(props) {
    var groups = [], byYear = {};
    props.events.forEach(function (ev) {
      var year = ev._y || +ev.date.slice(0, 4);
      if (!byYear[year]) {
        byYear[year] = { year: year, events: [] };
        groups.push(byYear[year]);
      }
      byYear[year].events.push(ev);
    });
    useEffect(function () {
      /* the static fallback resolves a fragment before React replaces it, but
         the handover drops the target element — land the reader on the
         interactive copy of the same anchor once it exists */
      var hash = window.location.hash.slice(1);
      if (!hash) return;
      var el = document.getElementById(hash);
      if (el && el.scrollIntoView) el.scrollIntoView();
    }, []);
    return html`<main id="event-list" class="event-list" aria-labelledby="event-list-title" ref=${props.listRef}>
      <div class="event-list-inner">
        <h2 class="event-list-title" id="event-list-title" tabIndex=${-1}>${T["register-title"]}</h2>
        <p class="event-list-count">${fill(T["register-count"], { n: props.events.length })}</p>
        <nav class="event-year-nav" aria-label=${T["event-year-nav"]}>
          <ul role="list">
            ${groups.map(function (group) {
              return html`<li key=${group.year}><a href=${"#event-year-" + group.year}>${fmtYearNum(group.year)}</a></li>`;
            })}
          </ul>
        </nav>
        ${groups.map(function (group) {
          return html`<section class="event-year" key=${group.year} data-year=${group.year}>
            <h3 class="event-year-title" id=${"event-year-" + group.year} tabIndex=${-1}>${fmtYearNum(group.year)}</h3>
            <ol role="list" class="event-items">
              ${group.events.map(function (ev) {
                var cat = CATMAP[ev.category] || { plain: ev.category, ink: "var(--c-cites-ink)", tint: "var(--c-cites-tint)", color: "var(--c-cites)" };
                return html`<li id=${EVENT_ANCHORS[ev.id] || undefined}
                  class=${"event-item" + (props.selectedId === ev.id ? " selected" : "")} key=${ev.id}>
                  <div class="event-meta">
                    <time class="event-time" dateTime=${ev.date}>${ev._disp || ev.date}</time>
                    <span class="badge" style=${{ color: cat.ink, background: cat.tint, borderColor: "color-mix(in srgb, " + cat.color + " 25%, transparent)" }}>${cat.plain}</span>
                  </div>
                  <h4 class="event-title">
                    <button type="button" class="event-open" data-evid=${ev.id}
                        aria-label=${T["event-open"] + " " + ev.title}
                        aria-current=${props.selectedId === ev.id ? "true" : undefined}
                        onClick=${function () { props.onSelect(ev); }}>${ev.title}</button>
                  </h4>
                  <p class="event-summary">${ev.summary || "—"}</p>
                </li>`;
              })}
            </ol>
          </section>`;
        })}
      </div>
    </main>`;
  }

  /* ------------------------------------------------------------------ *
   * Top bar
   * ------------------------------------------------------------------ */
      function searchBox(props, inst) {
      var listId = "search-results-" + (inst || "hdr");
      return html`<div class="search-wrap">
        <input class="search" type="search" dir="auto" value=${props.query} onChange=${props.onQuery}
               onKeyDown=${props.onQueryKey} onFocus=${props.onSearchFocus}
               placeholder=${T["search-placeholder"]} aria-label=${T["search-aria"]}
               role="combobox" aria-expanded=${props.dropOpen} aria-controls=${props.dropOpen ? listId : undefined}
               aria-activedescendant=${props.activeIdx >= 0 ? listId + "-opt-" + props.activeIdx : undefined} />
        ${props.dropOpen && props.query.trim() && html`
          <div class="search-drop" id=${listId} role="listbox" ref=${props.dropRef}>
            ${props.results.length
              ? props.results.map(function (r, i) {
                  var cat = CATMAP[r.ev.category] || { short: "Other", ink: "var(--c-cites-ink)", tint: "var(--c-cites-tint)" };
                  return html`<button type="button" role="option" aria-selected=${i === props.activeIdx}
                      id=${listId + "-opt-" + i}
                      key=${r.ev.id} class=${"sr-item" + (i === props.activeIdx ? " active" : "")}
                      onMouseEnter=${function () { props.onActive(i); }}
                      onClick=${function () { props.onPick(r.ev); }}>
                    <span class="sr-top">
                      <span class="sr-date">${r.ev._disp || r.ev.date}</span>
                      <span class="sr-cat" style=${{ color: cat.ink, background: cat.tint }}>${cat.short}</span>
                      ${r.ev.category === "Citations"
                        ? html`<span class="sr-score" title=${fill(T["endnote-n"], { n: r.ev.n })}>[${r.ev.n}]</span>`
                        : html`<span class="sr-score" title=${T["relevance"]}>${r.score}</span>`}
                    </span>
                    <span class="sr-title">${r.ev.blurb || r.ev.title}</span>
                    ${r.ev.entities ? html`<span class="sr-ent">${r.ev.entities}</span>` : null}
                  </button>`;
                })
              : html`<div class="sr-empty">${fill(T["search-none"], { q: props.query })}</div>`}
          </div>`}
      </div>`;
    }

function TopBar(props) {
    /* the hosted view switch is navigation between real pages; inside the
       portable file it remains an inline radio control because sibling URLs
       do not exist there */
    function viewControl(v, label, tip, extraClass) {
      var current = props.view === v;
      if (MULTI_PAGE) {
        return html`<a key=${v} class=${"reset-btn view-btn" + (extraClass ? " " + extraClass : "")}
            href=${pathForView(v)} aria-current=${current ? "page" : undefined}
            onClick=${function (e) { activateViewLink(e, v, props.onSetView); }} title=${tip}>
          ${label}</a>`;
      }
      return html`<button key=${v} class=${"reset-btn view-btn" + (extraClass ? " " + extraClass : "")}
          role="radio" aria-checked=${current ? "true" : "false"}
          onClick=${function () { props.onSetView(v); }} title=${tip}>
        ${label}</button>`;
    }
    var controls = [
      viewControl("timeline", T["timeline-open"], T["view-timeline-tip"]),
      props.overviewAvailable ? viewControl("overview", T["overview-open"], T["overview-tip"], "overview-btn") : null,
      viewControl("register", T["view-register"], T["view-register-tip"])
    ];
    /* the open Citations panel is a reading surface of its own: the header
       offers its sort order, not a miniature of a record the reader has
       stepped out of. the exit toggle stays while the overview holds the
       screen, so the way back is never hidden */
    return html`
      <header class="topbar">
        <div class="masthead">
          <h1 class="masthead-title">${T["masthead-title"]}${" "}
            <span class="masthead-span">· ${props.span}</span></h1>
        </div>
        <div class="tools">
          ${MULTI_PAGE
            ? html`<nav class="view-switch" aria-label=${T["menu-view"]}>${controls}</nav>`
            : html`<div class="view-switch" role="radiogroup" aria-label=${T["menu-view"]} onKeyDown=${radioGroupKey}>${controls}</div>`}
          <button class="reset-btn theme-btn" onClick=${props.onCycleTheme}
              title=${T["theme-tip"]}>
            ${props.theme === "light" ? T["theme-light"] : props.theme === "dark" ? T["theme-dark"] : T["theme-bw"]}</button>
          <${Dropdown} className="lang-dd" value=${props.lang} disabled=${props.langLoading}
              ariaLabel=${T["lang-aria"]}
              options=${LANGS.map(function (l) { return { v: l.code, label: l.name }; })}
              onPick=${function (v) { props.onLang({ target: { value: v } }); }} />

          ${props.view === "timeline" && props.anyCollapsed && window.innerWidth > 640 && html`<button class="reset-btn" onClick=${props.onExpandAll}>${T["expand-all"]}</button>`}
          ${searchBox(props, "hdr")}
          <button class="reset-btn menu-btn" onClick=${props.onOpenMenu} aria-label=${T["menu-title"]}
              aria-expanded=${props.menuOpen ? "true" : "false"} aria-controls=${props.menuOpen ? "mmenu" : null}>
            <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true"
                 stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
              <path d="M1 1 H15 M1 6 H15 M1 11 H15" /></svg>
            <span class="menu-btn-label">${T["menu-title"]}</span>
          </button>
          ${props.view === "timeline" && props.anyCollapsed && window.innerWidth <= 640 && html`<button class="reset-btn" onClick=${props.onExpandAll}>${T["expand-all"]}</button>`}
        </div>
      </header>`;
  }

  /* ------------------------------------------------------------------ *
   * App
   * ------------------------------------------------------------------ */
  function App() {
    var s0 = useState(function () {
      var raw = document.getElementById("csv-data").textContent;
      var evs = toEvents(parseCSV(raw)).events;
      /* dated endnotes ride the same lanes as events, on the Citations row */
      CITE_EVENTS.forEach(function (c) {
        /* an ibid carries no text of its own — it IS the source it points at,
           so the card shows the resolved citation, exactly as the drawer does */
        var text = CITATIONS[String(c.n)] || "";
        if (isIbid(text)) {
          var r = resolveIbid(c.n);
          if (r) text = r.text;
        }
        var blurb = text.length > 84 ? text.slice(0, 84).replace(/\s+\S*$/, "") + "…" : text;
        var url = extractFirstUrl(text) || null;
        evs.push({ id: "c" + c.n, n: c.n, date: c.date, precision: c.precision,
                   title: "Citation " + c.n, category: "Citations",
                   entities: "", summary: text, cites: "", blurb: blurb, url: url });
      });
      /* every real event keeps its English text and a content key: language
         packs are keyed by what the source says, so a row inserted in 2027
         never shifts a translation onto the wrong event */
      evs.forEach(function (ev) {
        if (ev.category === "Citations") return;
        ev._en = { title: ev.title, summary: ev.summary, entities: ev.entities };
        ev._key = hkey(ev.date + "|" + ev.title);
      });
      /* a language page applies its pack before the first paint: the events
         are born translated, so there is no english frame to flash */
      if (BOOT_PACK) applyEventText(evs, BOOT_PACK);
      return evs;
    });
    var allEvents = s0[0], setAllEvents = s0[1];

    var s2 = useState(null); var selected = s2[0], setSelected = s2[1];
    var s5 = useState(null); var drag = s5[0], setDrag = s5[1];
    var s6 = useState("");   var query = s6[0], setQuery = s6[1];
    var s7 = useState(false); var dropOpen = s7[0], setDropOpen = s7[1];
    var s8 = useState(-1);   var activeIdx = s8[0], setActiveIdx = s8[1];
    var s9 = useState(initialRailW); var railW = s9[0], setRailW = s9[1];
    var s12 = useState(0);   var footH = s12[0], setFootH = s12[1];
    var s13 = useState(HEADER_H); var headH = s13[0], setHeadH = s13[1];
    /* the viewport the layout is fitted into is the scroller's own box, not
       window.innerHeight: mobile browsers size the two differently (static vh
       units ignore dynamic chrome), and the disagreement showed up as the axis
       band floating above a dead margin at the foot of the screen */
    var s13b = useState(0);  var vhH = s13b[0], setVhH = s13b[1];
    var s16 = useState(false); var menuOpen = s16[0], setMenuOpen = s16[1];
    var s17 = useState(false); var railRetracted = s17[0], setRailRetracted = s17[1];
    var s10 = useState({ "Citations": true });  var collapsed = s10[0], setCollapsed = s10[1];
    var s13 = useState("chrono");  var citeSort = s13[0], setCiteSort = s13[1];
    var s15 = useState(function () {
      return document.documentElement.getAttribute("data-theme") || "light";
    });  var theme = s15[0], setTheme = s15[1];
    var s14 = useState(null);  var pendingCite = s14[0], setPendingCite = s14[1];
    var sTime = useState(function () { return TIME_FWD ? "fwd" : "back"; });
    var timeDir = sTime[0], setTimeDir = sTime[1];
    var timeFlip = useRef(null);
    var s11 = useState(false);  var coverClosing = s11[0], setCoverClosing = s11[1];
    var s16 = useState(BOOT_PACK ? PAGE_LANG : "en");   var lang = s16[0], setLang = s16[1];
    var s17 = useState(false);  var langLoading = s17[0], setLangLoading = s17[1];
    var appliedPack = useRef(BOOT_PACK);
    var langSeq = useRef(0);
    var dropRef = useRef(null);
    var railRef = useRef(null);
    var footRef = useRef(null);
    var coverRef = useRef(null);
    var closeTimer = useRef(null);
    var sView = useState(function () {
      if (MULTI_PAGE) return PAGE_VIEW;
      try {
        var saved = localStorage.getItem("hrw-view");
        return saved === "list" || saved === "register" ? "register" : "timeline";
      }
      catch (e) { return "timeline"; }
    });
    var view = sView[0], setView = sView[1];
    var viewRef = useRef(view);
    viewRef.current = view;
    var listRef = useRef(null);
    var lastEventId = useRef(null);
    var timelinePosition = useRef(null);
    var listPosition = useRef(0);
    var pendingViewFocus = useRef(null);
    var pendingOverviewEntry = useRef(false);
    var sPolite = useState(""); var politeMsg = sPolite[0], setPoliteMsg = sPolite[1];
    var sAssertive = useState(""); var assertiveMsg = sAssertive[0], setAssertiveMsg = sAssertive[1];
    var annSeq = useRef(0);
    function announce(msg, assertive) {
      if (!msg) return;
      annSeq.current += 1;
      var text = msg + (annSeq.current % 2 ? "​" : "");
      if (assertive) setAssertiveMsg(text); else setPoliteMsg(text);
    }
    function clearBackgroundInert() {
      [".skip-link", ".topbar", "main"].forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.inert = false;
      });
    }
    function closeMenu() {
      if (!selected) clearBackgroundInert();
      setMenuOpen(false);
    }

    useEffect(function () {
      document.documentElement.removeAttribute("data-static-fallback");
    }, []);

    useEffect(function () {
      document.documentElement.setAttribute("data-view", view);
    }, [view]);

    useEffect(function () {
      document.title = documentTitleFor(view);
    }, [lang, view]);

    useEffect(function () {
      if (!MULTI_PAGE) return;
      var canonical = SITE_ORIGIN + pathForView(view);
      var link = document.querySelector('link[rel="canonical"]');
      if (link) link.setAttribute("href", canonical);
      var og = document.querySelector('meta[property="og:url"]');
      if (og) og.setAttribute("content", canonical);
      var ogTitle = document.querySelector('meta[property="og:title"]');
      if (ogTitle) ogTitle.setAttribute("content", documentTitleFor(view));
      var twitterTitle = document.querySelector('meta[name="twitter:title"]');
      if (twitterTitle) twitterTitle.setAttribute("content", documentTitleFor(view));
      var description = PAGE_DESCRIPTIONS[view] || PAGE_DESCRIPTIONS.timeline;
      var metaDescription = document.querySelector('meta[name="description"]');
      if (metaDescription) metaDescription.setAttribute("content", description);
      var ogDescription = document.querySelector('meta[property="og:description"]');
      if (ogDescription) ogDescription.setAttribute("content", description);
      var twitterDescription = document.querySelector('meta[name="twitter:description"]');
      if (twitterDescription) twitterDescription.setAttribute("content", description);
      /* the hreflang cluster is static markup for the page's own route, but a
         client-side view switch moves the conceptual page — the alternates
         move with it, or the head would keep describing the view the reader
         arrived on rather than the one they are looking at */
      var suffix = view === "overview" ? "overview/" : view === "register" ? "logbook/" : "";
      var alternates = document.querySelectorAll('link[rel="alternate"][hreflang]');
      for (var ai = 0; ai < alternates.length; ai++) {
        var hl = alternates[ai].getAttribute("hreflang");
        alternates[ai].setAttribute("href", SITE_ORIGIN + "/" +
          (hl === "x-default" || hl === "en" ? "" : hl + "/") + suffix);
      }
    }, [lang, view]);

    /* the initial HTML carries the structured data for its own canonical URL.
       when navigation becomes client-side, replace only the page-specific node;
       the shared person, project, report and dataset identities remain intact */
    useEffect(function () {
      if (!MULTI_PAGE) return;
      var nodes = PAGE_JSONLD_NODES[view];
      var script = document.getElementById("structured-data");
      if (!nodes || !script) return;
      try {
        var data = JSON.parse(script.textContent);
        if (!data || !Array.isArray(data["@graph"])) return;
        data["@graph"] = data["@graph"].filter(function (node) {
          var id = node && node["@id"] || "";
          return id.indexOf("#webpage") === -1 && id.indexOf("#event-logbook") === -1;
        });
        data["@graph"].push(nodes.webpage);
        (nodes.extra || []).forEach(function (node) { data["@graph"].push(node); });
        script.textContent = JSON.stringify(data).replace(/</g, "\\u003c");
      } catch (e) {}
    }, [view]);

    useEffect(function () {
      function onFocus(e) {
        var item = e.target && e.target.closest && e.target.closest("[data-evid]");
        if (item) lastEventId.current = item.getAttribute("data-evid");
      }
      document.addEventListener("focusin", onFocus);
      return function () { document.removeEventListener("focusin", onFocus); };
    }, []);

    /* ---- overview ------------------------------------------------------ *
       the live timeline stays mounted underneath, untouched: its lanes,
       citations state, selection and scroll are the very things the
       overview promises to hand back. only the saved offsets and the
       focus origin travel, and only explicit dismissal spends them. */
    var overview = view === "overview";
    var overviewRef = useRef(overview);
    overviewRef.current = overview;
    function setOverview(on) { setView(on ? "overview" : "timeline"); }
    var ovSave = useRef(null);
    var ovRestore = useRef(null);
    var onPickRef = useRef(null);
    var overviewAvailable = true;

    /* the chosen view is the reader's setting: it survives the visit, and
       the page opens on it next time. Timeline is the default; a transient
       retirement (tablet width) leaves the setting alone */
    function saveView(v) {
      try { localStorage.setItem("hrw-view", v); } catch (e) {}
    }

    var lastViewAnnounced = useRef(null);
    useEffect(function () {
      if (lastViewAnnounced.current === null) { lastViewAnnounced.current = view; return; }
      if (lastViewAnnounced.current === view) return;
      lastViewAnnounced.current = view;
      var label = view === "overview" ? T["overview-open"] : view === "register" ? T["view-register"] : T["timeline-open"];
      announce(fill(T["view-changed"], { view: label }));
    }, [view]);

    function enterOverview() {
      if (viewRef.current !== "timeline" || overviewRef.current || !layout) return;
      var el = scrollRef.current;
      ovSave.current = {
        v: el ? vGet(el) : 0,
        top: el ? el.scrollTop : 0,
        focus: document.activeElement
      };
      /* transient surfaces do not survive the trip: a half-open result
         list or options sheet would hang over the miniature */
      setDropOpen(false);
      setActiveIdx(-1);
      closeMenu();
      setOverview(true);
      saveView("overview");
    }

    /* refocus=false is the header-control path: overview steps aside and
       the control that was pressed keeps the focus and does its work.
       transient=true is the width retirement, which spends no setting */
    function dismissOverview(refocus, transient) {
      if (!overviewRef.current) return;
      /* a direct /overview/ entry has no earlier timeline position to restore;
         leaving the view is still ordinary navigation. a spent snapshot simply
         produces the same state change a second time, harmlessly */
      if (!ovSave.current) {
        setOverview(false);
        if (!transient) saveView("timeline");
        return;
      }
      var save = ovSave.current;
      ovSave.current = null;
      ovRestore.current = {
        v: save ? save.v : null,
        top: save ? save.top : null,
        refocus: !!refocus,
        focus: save ? save.focus : null
      };
      setOverview(false);
      if (!transient) saveView("timeline");
    }
    var dismissOverviewRef = useRef(dismissOverview);
    dismissOverviewRef.current = dismissOverview;

    /* a miniature card is a jump, not a dismissal: the old scroll snapshot
       is spent, and the search-pick flow takes the reader to that event.
       the pick itself waits for the commit that releases the live surface's
       inert flags — see the handover effect below */
    var ovPick = useRef(null);
    /* a year chosen from the options sheet is a plainer handover: first the
       reader's saved place returns, then the year jump runs from there */
    var ovJump = useRef(null);
    /* a pick of the event already selected changes no state, so React would
       bail out of the commit and leave the pending scroll waiting for some
       later, unrelated render. this nonce guarantees the commit every pick
       needs, without touching what is selected */
    var sPickNonce = useState(0);
    var pickNonce = sPickNonce[0], bumpPick = sPickNonce[1];
    var ovFocus = useRef(null);
    var overviewPick = useCallback(function (ev) {
      var live = ev;
      for (var i = 0; i < allEvents.length; i++) {
        if (allEvents[i].id === ev.id) { live = allEvents[i]; break; }
      }
      ovSave.current = null;
      ovRestore.current = null;
      ovPick.current = live;
      setOverview(false);
      try { localStorage.setItem("hrw-view", "timeline"); } catch (e) {}
    }, [allEvents]);

    /* closing the Citations cover is choreographed: the curtain slides back
       down first and only then do the lanes underneath reclaim their state,
       so nothing ever snaps — everything moves together */
    function toggleCollapse(k) {
      if (k === "Citations" && !collapsed[k]) {
        if (coverClosing) return;
        setCoverClosing(true);
        var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        closeTimer.current = setTimeout(function () {
          setCollapsed(function (o) {
            var n = {};
            for (var c in o) if (Object.prototype.hasOwnProperty.call(o, c)) n[c] = o[c];
            n[k] = true;
            return n;
          });
          setCoverClosing(false);
          announce(fill(T["category-collapsed"], { cat: (CATMAP[k] || { plain: k }).plain }));
        }, reduced ? 0 : 700);
        return;
      }
      if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; setCoverClosing(false); }
      var willCollapse = !collapsed[k];
      announce(fill(T[willCollapse ? "category-collapsed" : "category-expanded"], { cat: (CATMAP[k] || { plain: k }).plain }));
      setCollapsed(function (o) {
        var n = {};
        for (var c in o) if (Object.prototype.hasOwnProperty.call(o, c)) n[c] = o[c];
        if (n[k]) delete n[k]; else n[k] = true;
        return n;
      });
    }
    /* expanding all rows is about the rows the reader folded —
     the Citations lane is not one of them: it keeps whatever
     state it is in, strip or open pane */
    function toggleCiteSort() {
      setCiteSort(function (cur) { return cur === "num" ? "chrono" : "num"; });
      citeMapRef.current = null;
      if (coverRef.current) vSet(coverRef.current, 0);
    }

    function expandAll() {
      setCollapsed(function (prev) {
        var next = {};
        if (prev["Citations"]) next["Citations"] = true;
        return next;
      });
    }

    var scrollRef = useRef(null);

    var layout = useMemo(function () { return buildLayout(allEvents, railW); }, [allEvents, railW]);
    /* the overview is an annual chart, not a compressed reading canvas: it
       keeps every month at the full scale so equal years keep equal widths.
       It lays out copies because buildLayout writes card positions onto the
       event objects it receives; the live timeline must keep its own. */
    var overviewEvents = useMemo(function () {
      return allEvents.map(function (ev) { return Object.assign({}, ev); });
    }, [allEvents]);
    var overviewLayout = useMemo(function () {
      return buildLayout(overviewEvents, railW, { clipEmpty: false, fullYears: true, forceForward: true });
    }, [overviewEvents, railW]);

    /* open on the reader's saved view once the record exists to draw it.
       Timeline is the default; a saved overview returns through
       through the same entry the toggle uses, so the scroll snapshot and
       the quiet entry focus are taken exactly as on a manual entry */
    var ovRestored = useRef(false);
    useEffect(function () {
      if (ovRestored.current || !layout) return;
      ovRestored.current = true;
      var saved = null;
      try { saved = localStorage.getItem("hrw-view"); } catch (e) {}
      if (!MULTI_PAGE && saved === "overview") enterOverview();
    }, [layout]);

    var metrics = useMemo(function () {
      var vh = vhH || window.innerHeight || 800;
      /* The axis rule sits exactly on the top border of the logo + source block in
         the rail, so the card stack ends there and one hairline runs unbroken
         across the foot of the app. */
      var footTop = Math.max(220, vh - (footH || 109));
      var stackTop = headH || HEADER_H;
      var bandsBottom = footTop;
      var bandsHeight = Math.max(120, bandsBottom - stackTop);
      var totalSubRows = layout ? layout.totalSubRows : 1;
      var pitch = bandsHeight / totalSubRows;
      var lines = Math.max(1, Math.min(3, Math.floor((pitch - 8 - CARD_CHROME) / TITLE_LH)));
      var cardH = Math.max(42, Math.ceil(CARD_CHROME + lines * TITLE_LH));
      return { vh: vh, footTop: footTop, stackTop: stackTop, bandsBottom: bandsBottom,
               bandsHeight: bandsHeight, pitch: pitch, cardH: cardH, lines: lines,
               totalSubRows: totalSubRows };
    }, [layout, allEvents, footH, headH, vhH]);

    useEffect(function () {
      var measureHeader = function () {
        var tb = document.querySelector(".topbar");
        if (!tb) return;
        var hh = tb.getBoundingClientRect().height;
        setHeadH(hh);
        document.documentElement.style.setProperty("--header-h", hh + "px");
      };
      var onResize = function () {
        if (window.innerWidth > 640) setRailRetracted(false);
        if (railRef.current) setRailW(railRef.current.offsetWidth);
        if (footRef.current) {
          /* on phones the rail foot moves into the menu — a hidden foot means
             the bottom of the window belongs to the axis ticks alone */
          /* offsetHeight rounds to whole pixels but the foot is rem-padded and
             therefore fractional — measuring low pushes the sticky axis band
             up to a full pixel off the foot's top border, and the hairline
             that should run unbroken across the foot of the app steps at the
             rail boundary. measure the truth, fraction and all */
          var fh = footRef.current.getBoundingClientRect().height;
          /* with the colophon in the menu the band is the axis alone: its
             content — tick, month label, year numeral — bottoms out at 32px,
             so the foot zone shrinks to little more than a third of what the
             colophon plate once needed */
          setFootH(fh > 0 ? fh : 34);
        }
        /* the header wraps to two rows on narrow screens — measure the truth
           and share it with the css that positions everything below it */
        if (scrollRef.current) {
          var sh = scrollRef.current.getBoundingClientRect().height;
          if (sh > 0) setVhH(sh);
        }
        measureHeader();
        citeMapRef.current = null;   /* columns reflow with the window */
        setAllEvents(function (a) { return a.slice(); });
      };
      onResize();
      window.addEventListener("resize", onResize);
      /* the rail changes width on its own account — retracting on a phone —
         with no window resize to measure it by. observe the rail itself so
         the canvas inset tracks the transition as it happens */
      var ro = null;
      if (window.ResizeObserver && railRef.current) {
        ro = new ResizeObserver(function () {
          measureHeader();
          if (railRef.current) setRailW(railRef.current.offsetWidth);
          /* mobile chrome collapses without a resize event on some browsers —
             the scroller's own box is the layout truth, so watch it directly */
          if (scrollRef.current) {
            var sh2 = scrollRef.current.getBoundingClientRect().height;
            if (sh2 > 0) setVhH(sh2);
          }
        });
        ro.observe(railRef.current);
        var topbarEl = document.querySelector(".topbar");
        if (topbarEl) ro.observe(topbarEl);
        if (scrollRef.current) ro.observe(scrollRef.current);
      }
      return function () {
        window.removeEventListener("resize", onResize);
        if (ro) ro.disconnect();
      };
    }, [view]);

    /* shift+wheel -> horizontal pan; plain wheel is native in both axes */
    useEffect(function () {
      var el = scrollRef.current; if (!el) return;
      var onWheel = function (e) {
        if (overviewRef.current) { e.preventDefault(); return; }
        if (e.ctrlKey) return;
        /* the open Citations panel scrolls only sideways: any wheel gesture
           over it pans the columns, whichever axis dominates. shift+wheel
           anywhere else scrolls the rows vertically (native). */
        /* the axes are free: vertical wheel scrolls the rows, horizontal
           wheel pans the record, both native. shift+wheel keeps the old
           convenience of panning sideways with a vertical-only mouse */
        if (!e.shiftKey) return;
        if (e.ctrlKey) return;
        e.preventDefault();
        var d = e.deltaY;
        if (e.deltaMode === 1) d *= 18;
        else if (e.deltaMode === 2) d *= el.clientWidth;
        var horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY);
        vSet(el, vGet(el) + (horiz ? e.deltaX : d));
      };
      el.addEventListener("wheel", onWheel, { passive: false });
      return function () { el.removeEventListener("wheel", onWheel); };
    }, [view]);

    useEffect(function () {
      document.documentElement.setAttribute("data-theme", theme);
      try { localStorage.setItem("hrw-theme", theme); } catch (e) {}
    }, [theme]);

    function cycleTheme() {
      setTheme(function (cur) { return cur === "light" ? "dark" : cur === "dark" ? "bw" : "light"; });
    }

    /* ---- which way time runs ---------------------------------------- *
       Turning the record around must not throw the reader away from the
       month they were reading. The canvas is the same width in either
       order, so the position that keeps the same month under the eye is
       simply the far end of the scroll range minus where they stood.
       The write is instant: a direction change is a new page, not a
       thirty-thousand-pixel glide. */
    function setTimeDirection(dir) {
      var next = dir === "fwd" ? "fwd" : "back";
      if (next === timeDir) return;
      if (viewRef.current === "register") {
        pendingViewFocus.current = { id: selected ? selected.id : lastEventId.current, year: currentListYear() };
      }
      var el = scrollRef.current;
      /* the overview can still be holding the screen — the header stays
         reachable above it, so a keyboard reader can turn the record around
         from inside the miniature. its saved return position is in the same
         scroll coordinates and must turn with everything else, or exiting
         the overview would set the reader down on the mirrored month */
      timeFlip.current = {
        v: el ? vGet(el) : 0,
        ov: ovSave.current ? ovSave.current.v : null
      };
      TIME_FWD = next === "fwd";
      try { localStorage.setItem("hrw-time", next); } catch (e) {}
      document.documentElement.setAttribute("data-time", next);
      citeMapRef.current = null;
      setTimeDir(next);
      setAllEvents(function (a) { return a.slice(); });
    }

    useEffect(function () {
      var f = timeFlip.current;
      if (!f) return;
      timeFlip.current = null;
      var el = scrollRef.current;
      if (!el) return;
      var maxV = el.scrollWidth - el.clientWidth;
      var flip = function (v) { return Math.max(0, Math.min(maxV, maxV - v)); };
      vSet(el, flip(f.v));
      if (f.ov != null && ovSave.current) ovSave.current.v = flip(f.ov);
    });

    /* ---- language packs -------------------------------------------- *
       English is the baked default; a pack rewords everything in place
       and the events array is re-announced, so layout recomputes but
       geometry does not move — the reader keeps their place. */
    var loadLang = useCallback(function (code) {
      var meta = null;
      LANGS.forEach(function (l) { if (l.code === code) meta = l; });
      /* every choice supersedes the one still travelling: a slow pack can
         never overwrite a newer language the reader has already asked for */
      langSeq.current += 1;
      var seq = langSeq.current;
      if (code === "en") {
        applyPack(null);
        applyEventText(allEvents, null);
        appliedPack.current = null;
        document.documentElement.setAttribute("lang", "en");
        document.documentElement.setAttribute("dir", "ltr");
        TITLE_LH = titleLHFor("en");
        setLang("en");
        setLangLoading(false);
        try { localStorage.setItem("hrw-lang", code); } catch (e) {}
        announce(fill(T["lang-loaded"], { lang: meta ? meta.name : "English" }));
        setAllEvents(function (a) { return a.slice(); });
        return;
      }
      /* the current locale stays fully active while the pack travels: text
         and script direction commit together when it arrives — the page is
         never half one language and half another, and the preference is
         only remembered once it has actually applied */
      setLangLoading(true);
      announce(fill(T["lang-loading"], { lang: meta ? meta.name : code }));
      var packSrc = EMBEDDED_PACKS[code]
        ? Promise.resolve(EMBEDDED_PACKS[code])
        : fetch("/i18n/" + code + ".json?v=" + I18N_V)
            .then(function (r) { if (!r.ok) throw new Error("pack status " + r.status); return r.json(); });
      packSrc
        .then(function (pack) {
          if (seq !== langSeq.current) return;
          document.documentElement.setAttribute("lang", code);
          document.documentElement.setAttribute("dir", meta ? meta.dir : "ltr");
          TITLE_LH = titleLHFor(code);
          applyPack(pack);
          applyEventText(allEvents, pack);
          appliedPack.current = pack;
          setLang(code);
          setLangLoading(false);
          try { localStorage.setItem("hrw-lang", code); } catch (e) {}
          announce(fill(T["lang-loaded"], { lang: meta ? meta.name : code }));
          citeMapRef.current = null;   /* text direction changed — measure the columns afresh */
          setAllEvents(function (a) { return a.slice(); });
        })
        .catch(function (err) {
          if (seq !== langSeq.current) return;
          setLangLoading(false);
          announce(fill(T["lang-failed"], { lang: meta ? meta.name : code }), true);
          if (window.console && console.warn) console.warn("language pack failed to load", err);
        });
    }, [allEvents]);

    /* the event anchor nearest the top of the logbook — anchors are derived
       from the english source text, so the very same id exists in every
       language's page, and the hop can carry it in the url fragment */
    function currentEventAnchor() {
      /* dated anchors only — "event-2019-…" or the year headings — never the
         list container itself, whose box spans the whole viewport and would
         always win a document-order search */
      var els = document.querySelectorAll('[id^="event-2"], [id^="event-year-"]');
      for (var i = 0; i < els.length; i++) {
        var r = els[i].getBoundingClientRect();
        if (r.bottom > 90) return els[i].id;
      }
      return null;
    }

    var onLang = useCallback(function (e) {
      var code = e.target.value;
      if (!MULTI_PAGE) { loadLang(code); return; }
      if (code === lang) return;
      /* on the hosted site switching language is a navigation: the reader
         keeps their place — the timeline's scroll offset crosses in
         session storage, the logbook's position as the fragment of the
         url itself, exactly the way a shared link would carry it */
      try {
        localStorage.setItem("hrw-lang", code);
        if (view === "timeline" && scrollRef.current) {
          sessionStorage.setItem("hrw-lang-hop", JSON.stringify({
            view: view, sl: vGet(scrollRef.current), top: scrollRef.current.scrollTop, when: Date.now()
          }));
        }
      } catch (e2) {}
      var url = pathForLangView(code, view);
      if (view === "register") {
        var anchor = currentEventAnchor();
        if (anchor) url += "#" + anchor;
      }
      window.location.href = url;
    }, [loadLang, lang, view]);

    /* a returning reader gets the language they left in — but only in the
       standalone file, where language is a state. on the hosted site a
       language is a place: the boot script has already redirected the
       english root to the reader's preferred language before anything
       rendered, and within a page the language never mutates */
    useEffect(function () {
      if (MULTI_PAGE) return;
      var saved = null;
      try { saved = localStorage.getItem("hrw-lang"); } catch (e) {}
      if (saved && saved !== "en") {
        for (var i = 0; i < LANGS.length; i++) {
          if (LANGS[i].code === saved) { loadLang(saved); break; }
        }
      }
    }, []);

    /* the Citations panel is no descendant of the scroller, so it needs its own
       listener: whichever axis the gesture dominates, it pans the columns */
    var citeOpen = !collapsed["Citations"];
    useEffect(function () {
      if (!citeOpen) return;
      var cover = coverRef.current; if (!cover) return;
      var onCoverWheel = function (e) {
        if (overviewRef.current) { e.preventDefault(); return; }
        if (e.ctrlKey) return;
        /* a card taller than the panel scrolls inside itself — a vertical
           gesture over such a card belongs to it, not to the columns */
        var card = e.target && e.target.closest && e.target.closest(".card.flow");
        if (card && card.scrollHeight > card.clientHeight && Math.abs(e.deltaY) >= Math.abs(e.deltaX)
            && ((e.deltaY < 0 && card.scrollTop > 0)
             || (e.deltaY > 0 && card.scrollTop + card.clientHeight < card.scrollHeight - 1))) return;
        e.preventDefault();
        var d = e.deltaY;
        if (e.deltaMode === 1) d *= 18;
        else if (e.deltaMode === 2) d *= cover.clientWidth;
        var horiz = Math.abs(e.deltaX) > Math.abs(e.deltaY);
        vSet(cover, vGet(cover) + (horiz ? e.deltaX : d));
      };
      cover.addEventListener("wheel", onCoverWheel, { passive: false });
      return function () { cover.removeEventListener("wheel", onCoverWheel); };
    }, [citeOpen]);

    /* a citation picked in search: the curtain is already rising or long open —
       centre the card in the window and flash it so the eye lands on it */
    useEffect(function () {
      if (!citeOpen || !pendingCite) return;
      var cover = coverRef.current; if (!cover) return;
      var card = cover.querySelector('.card.flow[data-evid="' + pendingCite + '"]');
      if (!card) return;
      var cr = card.getBoundingClientRect(), vr = cover.getBoundingClientRect();
      cover.scrollLeft += (cr.left - vr.left) - (vr.width - cr.width) / 2;
      card.classList.add("flash");
      /* the timer lives on its own terms: clearing pendingCite reruns this
         effect, and a cleanup-bound timer would die before it could strip
         the class — in reduced-motion the highlight would never leave */
      setTimeout(function () { card.classList.remove("flash"); }, 1800);
      setPendingCite(null);
    }, [citeOpen, pendingCite]);

    /* drag to pan */
    var dragState = useRef(null);
    var panMoved = useRef(false);
    var onMouseDown = useCallback(function (e) {
      if (overviewRef.current) return;
      if (e.button !== 0 || e.target.closest("select")) return;
      panMoved.current = false;
      /* dragging on the open Citations panel pans its columns; anywhere else
         it pans the timeline */
      var coverEl = e.target.closest && e.target.closest(".lane.cover");
      var target = coverEl || scrollRef.current;
      dragState.current = { x: e.clientX, y: e.clientY, left: target.scrollLeft, top: target.scrollTop, el: target, twoD: !coverEl };
      setDrag(true);
    }, []);
    useEffect(function () {
      var move = function (e) {
        if (!dragState.current) return;
        if (Math.abs(e.clientX - dragState.current.x) + Math.abs(e.clientY - dragState.current.y) > 4) panMoved.current = true;
        dragState.current.el.scrollLeft = dragState.current.left - (e.clientX - dragState.current.x);
        if (dragState.current.twoD) dragState.current.el.scrollTop = dragState.current.top - (e.clientY - dragState.current.y);
      };
      var up = function () {
        if (dragState.current && panMoved.current) {
          var swallow = function (ev) {
            ev.stopPropagation(); ev.preventDefault();
            panMoved.current = false;
            window.removeEventListener("click", swallow, true);
          };
          window.addEventListener("click", swallow, true);
          setTimeout(function () { window.removeEventListener("click", swallow, true); panMoved.current = false; }, 60);
        }
        dragState.current = null; setDrag(false);
      };
      window.addEventListener("mousemove", move);
      window.addEventListener("mouseup", up);
      return function () {
        window.removeEventListener("mousemove", move);
        window.removeEventListener("mouseup", up);
      };
    }, []);

    useEffect(function () {
      var onKey = function (e) {
        if (e.defaultPrevented) return;
        /* the overview holds both axes still: no arrow, page or shift-step
           may move the miniature or the timeline waiting behind it */
        if (overviewRef.current) return;
        var t = e.target;
        if (t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]')) return;
        /* focus inside a dialog — the mobile sheet, the drawer — means the
           keys belong to that surface, not to the timeline behind it */
        if (t && t.closest && t.closest('.mmenu, .drawer, [role="dialog"]')) return;
        var el = scrollRef.current; if (!el) return;
        var horiz = coverRef.current || el;   /* arrows walk the open panel's columns */
        var step = e.shiftKey ? horiz.clientWidth * 0.8 : 460;
        if (e.key === "ArrowRight") { e.preventDefault(); horiz.scrollLeft += step; }
        if (e.key === "ArrowLeft") { e.preventDefault(); horiz.scrollLeft -= step; }
        if (e.key === "ArrowDown") { e.preventDefault(); el.scrollTop += 120; }
        if (e.key === "ArrowUp") { e.preventDefault(); el.scrollTop -= 120; }
        if (e.key === "PageDown") { e.preventDefault(); el.scrollTop += el.clientHeight * 0.8; }
        if (e.key === "PageUp") { e.preventDefault(); el.scrollTop -= el.clientHeight * 0.8; }
        if (e.key === "Escape") setSelected(null);
      };
      window.addEventListener("keydown", onKey);
      return function () { window.removeEventListener("keydown", onKey); };
    }, []);

    var onJump = useCallback(function (e) {
      var y = String(e.target.value);
      if (!y || !layout) return;
      var yr = null;
      for (var i = 0; i < layout.years.length; i++) if (String(layout.years[i].year) === y) yr = layout.years[i];
      if (!yr) return;
      var el = scrollRef.current;
      scrollToX(el, physToV(el, yr.mid) - el.clientWidth / 2);
    }, [layout]);

    /* the sheet's year jump is not a search pick: overview first hands the
       live surface its saved position back, then the committed jump below
       moves from that restored place to the requested year */
    var onMenuJump = useCallback(function (e) {
      var y = e && e.target ? String(e.target.value) : "";
      if (!y) return;
      if (viewRef.current === "register") {
        pendingViewFocus.current = { id: null, year: +y };
        return;
      }
      if (!overviewRef.current) { onJump(e); return; }
      ovJump.current = { target: { value: y } };
      dismissOverviewRef.current(false);
    }, [onJump]);

    /* ---- search: ranked results, no dimming of the timeline ---- */
    /* the same capped list drives rendering, wrapping navigation and the
       Enter pick — the keyboard can never reach a result the reader
       cannot see */
    var results = useMemo(function () {
      return layout ? rankResults(layout.events, query).slice(0, 40) : [];
    }, [query, layout]);

    useEffect(function () {
      var q = query.trim();
      if (!q) return;
      var timer = setTimeout(function () {
        announce(results.length ? fill(T[results.length === 1 ? "search-results-count-one" : "search-results-count"], { n: results.length }) : fill(T["search-none"], { q: q }));
      }, 350);
      return function () { clearTimeout(timer); };
    }, [query, results.length]);

    var onQuery = useCallback(function (e) { setQuery(e.target.value); setActiveIdx(-1); setDropOpen(true); }, []);
    var onSearchFocus = useCallback(function () { setDropOpen(true); }, []);
    var onActive = useCallback(function (i) { setActiveIdx(i); }, []);

    var pendingPick = useRef(null);
    /* clicking a result goes to that card on the timeline and opens its detail;
       a citation result opens its link instead */
    var onPick = useCallback(function (ev) {
      if (ev.category === "Citations") {
        setDropOpen(false);
        setActiveIdx(-1);
        /* open the pane without ever reading stale state: the functional
           update decides against the live collapse map — and if the curtain
           is mid-descent, cancel the close before it commits */
        if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; setCoverClosing(false); }
        setCollapsed(function (o) {
          if (!o["Citations"]) return o;
          var n = {};
          for (var c in o) if (Object.prototype.hasOwnProperty.call(o, c)) n[c] = o[c];
          delete n["Citations"];
          return n;
        });
        setPendingCite(ev.id);
        return;
      }
      /* a result in a collapsed lane is not even mounted: open its lane
         first, then the post-render effect walks both axes to it */
      lastEventId.current = ev.id;
      setCollapsed(function (o) {
        if (!o[ev.category]) return o;
        var n = {};
        for (var c in o) if (Object.prototype.hasOwnProperty.call(o, c)) n[c] = o[c];
        delete n[ev.category];
        return n;
      });
      if (!collapsedRef.current["Citations"]) toggleCollapseRef.current("Citations");
      pendingPick.current = ev;
      setDropOpen(false);
      setActiveIdx(-1);
      setSelected(ev);
    }, []);

    /* picking an ordinary event while the Citations curtain is up must drop
       the curtain — the drawer opening beneath an opaque cover is no pick at
       all. mirrors keep the stable callback reading live state */
    var collapsedRef = useRef(collapsed);
    collapsedRef.current = collapsed;
    var toggleCollapseRef = useRef(toggleCollapse);
    toggleCollapseRef.current = toggleCollapse;
    onPickRef.current = onPick;

    /* search has one public behaviour in both header and sheet: a result
       belongs to the live timeline. if the miniature still holds the screen,
       route through its pick handover; otherwise pick in place */
    var pickSearchResult = useCallback(function (ev) {
      if (ev.category === "Citations" && viewRef.current === "register") {
        listPosition.current = window.scrollY || document.documentElement.scrollTop || 0;
        pendingViewFocus.current = null;
        viewRef.current = "timeline";
        setView("timeline");
        saveView("timeline");
        onPick(ev);
        return;
      }
      if (overviewRef.current) overviewPick(ev);
      else onPick(ev);
    }, [overviewPick, onPick]);

    /* after a pick renders — lane expansion included — bring the card into
       view on both axes. the vertical write comes first: a direct scrollTop
       assignment cancels an in-flight smooth scroll on the other axis, so
       the horizontal glide has to be the last thing that touches the box. */
    var pendingPickScroll = useEffect(function () {
      var ev = pendingPick.current;
      if (!ev) return;
      pendingPick.current = null;
      if (viewRef.current === "register") {
        var listButton = listRef.current && listRef.current.querySelector('[data-evid="' + ev.id + '"]');
        if (listButton) listButton.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
        return;
      }
      var el = scrollRef.current;
      if (!el) return;
      for (var i = 0; i < laneMeta.rows.length; i++) {
        var lm = laneMeta.rows[i];
        if (lm.lane.cat !== ev.category) continue;
        var cardTop = lm.y + ev._row * (lm.rowPitch || 0);
        var target = Math.max(0, cardTop - headH - 24);
        if (el.scrollTop < target - 4 || el.scrollTop > cardTop + 40) el.scrollTop = target;
        break;
      }
      var drawerEl = document.querySelector(".drawer");
      var paneW = drawerEl ? drawerEl.getBoundingClientRect().width : 480;
      var room = Math.max(240, el.clientWidth - paneW);   /* keep clear of the detail pane */
      var visibleMid = document.documentElement.getAttribute("dir") === "rtl"
        ? paneW + room / 2     /* the pane enters from the left in RTL */
        : room / 2;
      scrollToX(el, physToV(el, ev._x + CARD_W / 2) - visibleMid);
    });

    /* ---- overview: suspension, dismissal, restoration ---------------- */

    /* the header must stay reachable above the overview, and the whole
       live surface — scroller, rail, curtain, colophon — must stop being
       a pointer or keyboard destination while the miniature holds the
       screen. the drawer carries its own inert flag, coordinated through
       its `suspended` prop */
    useEffect(function () {
      document.documentElement.setAttribute("data-overview", overview ? "on" : "off");
      [".scroller", ".rail", ".cover-clip", ".copyright"].forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.inert = overview;
      });
    }, [overview, citeOpen, layout]);

    useEffect(function () {
      var modalOpen = menuOpen;
      [".skip-link", ".topbar", "main"].forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.inert = modalOpen;
      });
    }, [menuOpen, selected, view, overview, citeOpen, layout]);

    /* the handover: once the miniature is gone and the live surface is
       interactive again, the search-pick flow runs on the chosen event.
       the nonce guarantees a commit even when the event is already selected,
       so the pending scroll is carried by this pick and never left waiting
       for a later, unrelated render */
    useEffect(function () {
      if (overview || !ovPick.current) return;
      var ev = ovPick.current;
      ovPick.current = null;
      onPickRef.current(ev);
      bumpPick(function (n) { return n + 1; });
      if (ev.category !== "Citations") ovFocus.current = ev.id;
    });

    /* focus follows the pick onto the selected event's pane. the pane may
       already have been open on another event — its open-edge choreography
       only runs when `open` flips, so without this the focus would stay on
       the miniature card that just unmounted. ordinary dismissal keeps its
       own restoration untouched */
    useEffect(function () {
      var id = ovFocus.current;
      if (!id) return;
      if (!selected || selected.id !== id) return;
      ovFocus.current = null;
      var d = document.querySelector(".drawer");
      if (!d || !d.classList.contains("open") || d.inert) return;
      var first = d.querySelector(".icon-btn");
      (first || d).focus();
    }, [selected, pickNonce]);

    /* explicit dismissal puts the reader back exactly where they stood:
       both axes in ordinary left-origin scroll coordinates, and focus home
       to the toggle. runs after the live surface has rendered and released
       its inert flags */
    useEffect(function () {
      var r = ovRestore.current;
      if (!r) return;
      ovRestore.current = null;
      var el = scrollRef.current;
      if (el) {
        if (r.v != null) vSet(el, r.v);
        if (r.top != null) el.scrollTop = r.top;
      }
      if (!r.refocus) return;
      var f = r.focus;
      /* body and html answer contains() and have a width but take no focus:
         treating them as a restoration target would silently drop the reader
         at the top of the document instead of on a header control */
      if (f && f !== document.body && f !== document.documentElement &&
          document.contains(f) && f.getBoundingClientRect().width) { f.focus(); return; }
      /* the toggle may have stepped aside for the citations sort order —
         hand focus to the control that took its place, not to the body */
      var btn = document.querySelector(".overview-btn") || document.querySelector(".cite-sort-btn");
      if (btn) btn.focus();
    });

    /* the menu's year jump runs only after the restoration effect above has
       put both saved axes back. effect order is the sequencing: restore first,
       then jump, in the same commit that releases the live surface */
    useEffect(function () {
      if (overview || !ovJump.current) return;
      var jump = ovJump.current;
      ovJump.current = null;
      onJump(jump);
    }, [overview, onJump]);

    /* the overview is a view, not a modal: blank space, escape, and merely
       touching another header control never leave it. only its own toggle
       leaves the view directly; choosing a card, search result or year is
       explicit navigation to the live record instead */
    var onQueryKey = useCallback(function (e) {
      if (e.key === "Escape") { setDropOpen(false); setActiveIdx(-1); return; }
      if (e.key === "ArrowDown" && results.length) {
        e.preventDefault();
        /* Escape closed the list — the first arrow reopens it rather than
           navigating results the reader cannot see */
        if (!dropOpen) { setDropOpen(true); setActiveIdx(0); return; }
        setActiveIdx((activeIdx + 1) % results.length);
      } else if (e.key === "ArrowUp" && results.length) {
        e.preventDefault();
        if (!dropOpen) { setDropOpen(true); setActiveIdx(results.length - 1); return; }
        setActiveIdx(activeIdx <= 0 ? results.length - 1 : activeIdx - 1);
      } else if (e.key === "Enter") {
        /* a closed list means no visible selection — Enter must not fire
           into results the reader cannot see */
        if (!dropOpen) return;
        e.preventDefault();
        var pick = activeIdx >= 0 ? results[activeIdx] : (results[0] || null);
        if (pick) pickSearchResult(pick.ev);
      }
    }, [results, activeIdx, pickSearchResult, dropOpen]);

    /* arrow navigation keeps the active option inside the list viewport —
       the input holds focus, so the list must scroll itself */
    useEffect(function () {
      if (activeIdx < 0 || !dropOpen) return;
      var el = document.getElementById("search-results-hdr-opt-" + activeIdx) ||
               document.getElementById("search-results-mm-opt-" + activeIdx);
      if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
    }, [activeIdx, dropOpen]);

    /* close the results list when the click lands outside it */
    useEffect(function () {
      if (!dropOpen) return;
      function onDoc(e) {
        if (e.target.closest && e.target.closest(".search-drop, .search")) return;
        setDropOpen(false);
      }
      document.addEventListener("click", onDoc, true);
      return function () { document.removeEventListener("click", onDoc, true); };
    }, [dropOpen]);

    /* the drawer steps through events only — endnotes live in search and
       the citations directory, never in the event sequence */
    var visible = useMemo(function () {
      if (!layout) return [];
      return layout.events.filter(function (e) { return e.category !== "Citations"; })
        .slice()
        .sort(function (a, b) {
          var cmp = (a._abs - b._abs) ||
            (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
            (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
          return timeDir === "fwd" ? cmp : -cmp;
        });
    }, [layout, timeDir]);

    var composeOpening = useRef(view === "timeline");
    var openingComposed = useRef(false);
    var openingDelays = {};
    if (visible.length && document.documentElement.getAttribute("data-opening") === "pending") {
      var openingEvent = visible.reduce(function (a, ev) { return ev._x < a._x ? ev : a; }, visible[0]);
      visible.filter(function (ev) { return ev._x >= openingEvent._x - 1 && ev._x < openingEvent._x + 900; })
        .sort(function (a, b) { return (a._x - b._x) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || (a.id < b.id ? -1 : 1); })
        .slice(0, 12)
        .forEach(function (ev, i) { openingDelays[ev.id] = Math.min(i * 24, 160); });
    }
    useLayoutEffect(function () {
      if (!composeOpening.current || openingComposed.current || view !== "timeline" || !layout || !visible.length) return;
      var el = scrollRef.current;
      if (!el) return;
      var measuredRail = railRef.current ? railRef.current.offsetWidth : railW;
      if (Math.abs(measuredRail - railW) > 1) return;
      openingComposed.current = true;
      /* a language hop carries its scroll offset across the navigation:
         positions on the timeline derive from dates, not words, so the same
         offset is the same moment of the record in every language. it
         displaces the opening composition entirely — the reader resuming
         their place has no use for the guided first screen */
      var hop = null;
      try {
        var rawHop = sessionStorage.getItem("hrw-lang-hop");
        sessionStorage.removeItem("hrw-lang-hop");
        if (rawHop) hop = JSON.parse(rawHop);
      } catch (e) {}
      if (hop && hop.view === "timeline" && typeof hop.sl === "number" && Date.now() - hop.when < 60000) {
        vSet(el, hop.sl);
        el.scrollTop = hop.top || 0;
        return;
      }
      var readingW = Math.max(0, el.clientWidth - measuredRail);
      var lead = readingW >= CARD_W + 64 ? 32 : Math.max(0, (readingW - CARD_W) / 2);
      var openingEvent = visible.reduce(function (a, ev) { return ev._x < a._x ? ev : a; }, visible[0]);
      var target = Math.max(0, physToV(el, openingEvent._x) - measuredRail - lead);
      vSet(el, target);
    }, [view, layout, visible, railW]);

    var openingMarked = useRef(false);
    useEffect(function () {
      if (!layout || openingMarked.current) return;
      openingMarked.current = true;
      try { localStorage.setItem("hrw-opening-seen", "1"); } catch (e) {}
      if (document.documentElement.getAttribute("data-opening") !== "pending") return;
      setTimeout(function () { document.documentElement.setAttribute("data-opening", "done"); }, 900);
    }, [layout]);

    /* citations link out instead of opening the detail panel */
    var onSelect = useCallback(function (e) {
      if (e.category === "Citations") {
        if (e.url) window.open(e.url, "_blank", "noopener");
        return;
      }
      lastEventId.current = e.id;
      setSelected(e);
    }, []);
    var onClose = useCallback(function () {
      [".skip-link", ".topbar", "main"].forEach(function (sel) {
        var el = document.querySelector(sel);
        if (el) el.inert = false;
      });
      setSelected(null);
    }, []);
    var onStep = useCallback(function (dir) {
      setSelected(function (cur) {
        if (!cur) return cur;
        var idx = visible.indexOf(cur);
        var next = visible[idx + dir];
        if (next) lastEventId.current = next.id;
        if (next && scrollRef.current) {
          var el = scrollRef.current;
          scrollToX(el, physToV(el, next._x + CARD_W / 2) - el.clientWidth / 2);
        }
        return next || cur;
      });
    }, [visible]);

    useEffect(function () {
      if (view !== "register" || !selected || !listRef.current) return;
      var item = listRef.current.querySelector('[data-evid="' + selected.id + '"]');
      if (item) item.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    }, [selected, view]);

    function currentTimelineYear() {
      var el = scrollRef.current;
      if (!el || !layout) return null;
      var x = el.scrollLeft + el.clientWidth / 2;
      var nearest = null, distance = Infinity;
      layout.years.forEach(function (yr) {
        if (x >= yr.left && x <= yr.right) { nearest = yr.year; distance = 0; return; }
        if (distance === 0) return;
        var d = Math.abs(x - yr.mid);
        if (d < distance) { distance = d; nearest = yr.year; }
      });
      return nearest;
    }

    function currentListYear() {
      var root = listRef.current;
      if (!root) return null;
      var sections = root.querySelectorAll(".event-year[data-year]");
      if (!sections.length) return null;
      var current = +sections[0].getAttribute("data-year");
      for (var i = 0; i < sections.length; i++) {
        if (sections[i].getBoundingClientRect().top > headH + 48) break;
        current = +sections[i].getAttribute("data-year");
      }
      return current;
    }

    function prepareTimelineTarget(id) {
      var targetEvent = null;
      for (var i = 0; i < visible.length; i++) if (visible[i].id === id) targetEvent = visible[i];
      if (!targetEvent) return null;
      pendingPick.current = targetEvent;
      setCollapsed(function (old) {
        var nextCollapsed = {};
        Object.keys(old).forEach(function (key) {
          if (key !== targetEvent.category) nextCollapsed[key] = old[key];
        });
        nextCollapsed["Citations"] = true;
        return nextCollapsed;
      });
      return targetEvent;
    }

    function switchView(next) {
      if (next !== "overview" && next !== "register") next = "timeline";
      setDropOpen(false);
      setActiveIdx(-1);
      closeMenu();
      var current = viewRef.current;
      if (next === current) return;
      var id = selected ? selected.id : lastEventId.current;
      if (id && !visible.some(function (ev) { return ev.id === id; })) id = null;

      if (next === "register") {
        var el = scrollRef.current;
        if (el) timelinePosition.current = { v: vGet(el), top: el.scrollTop };
        pendingViewFocus.current = id ? { id: id, year: currentTimelineYear() } : { id: null, year: null };
        setCollapsed(function (old) { var next = {}; for (var c in old) if (Object.prototype.hasOwnProperty.call(old, c)) next[c] = old[c]; next["Citations"] = true; return next; });
        ovSave.current = null;
        ovRestore.current = null;
        ovPick.current = null;
        ovJump.current = null;
        viewRef.current = next;
        setView(next);
        saveView(next);
        return;
      }

      if (next === "overview") {
        if (!overviewAvailable) return;
        if (current === "register") {
          listPosition.current = window.scrollY || document.documentElement.scrollTop || 0;
          var year = currentListYear();
          if (!prepareTimelineTarget(id)) pendingViewFocus.current = { id: null, year: year };
          pendingOverviewEntry.current = { id: id, year: year };
          viewRef.current = "timeline";
          setView("timeline");
          return;
        }
        enterOverview();
        return;
      }

      if (current === "overview") {
        dismissOverviewRef.current(false);
        return;
      }
      if (current === "register") {
        listPosition.current = window.scrollY || document.documentElement.scrollTop || 0;
        pendingViewFocus.current = { id: id, year: currentListYear() };
        prepareTimelineTarget(id);
      }
      viewRef.current = next;
      setView(next);
      saveView(next);
    }

    /* direct HTML entry points make the view a real URL; once the app is
       running, the same paths are kept in sync client-side. the transient
       timeline render used when crossing from Logbook to Overview is not a
       navigation and must never become a history entry of its own */
    var routeBoot = useRef(true);
    useEffect(function () {
      if (!MULTI_PAGE) return;
      if (view === "timeline" && pendingOverviewEntry.current) return;
      var path = pathForView(view);
      if (window.location.pathname === path) {
        routeBoot.current = false;
        return;
      }
      var state = { hrwView: view };
      if (routeBoot.current) window.history.replaceState(state, "", path);
      else window.history.pushState(state, "", path);
      routeBoot.current = false;
    }, [view]);

    useEffect(function () {
      if (!MULTI_PAGE) return;
      function onPop() {
        var next = viewFromPath(window.location.pathname);
        if (next !== viewRef.current) switchView(next);
      }
      window.addEventListener("popstate", onPop);
      return function () { window.removeEventListener("popstate", onPop); };
    });

    /* the ledger runs ahead of the writing: a few future years are printed
       in the jump lists, disabled, as a standing promise that the timeline
       will continue to be updated */
    var FUTURE_YEARS = [2027, 2028, 2029];
    var yearList = useMemo(function () {
      if (!layout) return [];
      var dataYears = layout.years.map(function (y) { return y.year; });
      var maxYear = Math.max.apply(null, dataYears);
      var all = dataYears.map(function (y) { return { y: y, future: false }; });
      FUTURE_YEARS.forEach(function (y) {
        if (y > maxYear) all.push({ y: y, future: true });
      });
      return all.sort(function (a, b) { return timeDir === "fwd" ? a.y - b.y : b.y - a.y; });
    }, [layout, timeDir]);

    /* the masthead names where the record starts and leaves the end open:
       the report keeps growing, and the axis already carries the last year */
    var span = layout ? (Math.floor(layout.earliestAbs / 12) + "–") : "";

    /* lane vertical positions. The Citations lane never takes flow space:
       collapsed it is a slim strip at the bottom; expanded it becomes a
       sticky panel covering the rows window under the header. Expanded rows
       keep a minimum pitch — when they would compress below it the canvas
       grows and the rows window scrolls. Returns { rows, bottom } where
       bottom is the canvas y just past the last lane. */
    var laneMeta = useMemo(function () {
      return computeLaneRows(layout, collapsed, metrics);
    }, [layout, metrics, collapsed]);


    var pos = selected ? visible.indexOf(selected) : -1;
    var anyCollapsed = Object.keys(collapsed).some(function (k) { return k !== "Citations" && collapsed[k]; });

    /* the open Citations panel and the axis are sticky bars inside the
       canvas; everything else is ordinary flow content that scrolls */
    var coverMeta = null;
    var flowRows = [];
    laneMeta.rows.forEach(function (lm) { if (lm.cover) coverMeta = lm; else flowRows.push(lm); });
    var clipTop = flowRows.length ? flowRows.reduce(function (a, lm) { return Math.min(a, lm.y); }, Infinity) : 0;
    var clipBottom = flowRows.length ? flowRows.reduce(function (a, lm) { return Math.max(a, lm.y + lm.h); }, 0) : 0;

    useEffect(function () {
      var pending = pendingViewFocus.current;
      if (!pending) return;
      function focusOpenDrawer() {
        var drawer = document.querySelector(".drawer.open");
        if (!drawer) return;
        var first = drawer.querySelector(".icon-btn");
        (first || drawer).focus();
      }
      if (view === "register") {
        var root = listRef.current;
        if (!root) return;
        pendingViewFocus.current = null;
        var listTarget = pending.id ? root.querySelector('[data-evid="' + pending.id + '"]') : null;
        if (!listTarget && pending.year) listTarget = document.getElementById("event-year-" + pending.year);
        if (!listTarget && pending.id) listTarget = document.getElementById("event-list-title");
        if (!pending.id && !pending.year) {
          pendingViewFocus.current = null;
          window.scrollTo(0, 0);
          var title = document.getElementById("event-list-title");
          if (title) title.focus({ preventScroll: true });
          return;
        }
        if (listTarget) {
          listTarget.scrollIntoView({ block: pending.id ? "center" : "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
          if (selected) focusOpenDrawer();
          else listTarget.focus({ preventScroll: true });
        } else {
          window.scrollTo(0, listPosition.current || 0);
        }
        return;
      }
      var el = scrollRef.current;
      if (!el) return;
      pendingViewFocus.current = null;
      if (!pending.id) {
        var saved = timelinePosition.current;
        if (saved) {
          vSet(el, saved.v);
          el.scrollTop = saved.top;
        } else if (timeDir === "fwd") {
          vSet(el, 0);
        } else if (pending.year && layout) {
          for (var i = 0; i < layout.years.length; i++) {
            if (layout.years[i].year === pending.year) {
              scrollToX(el, physToV(el, layout.years[i].mid) - el.clientWidth / 2);
              break;
            }
          }
        }
      }
      var card = pending.id ? el.querySelector('.card[data-evid="' + pending.id + '"]') : null;
      if (selected) focusOpenDrawer();
      else (card || el).focus({ preventScroll: true });
    }, [view, timeDir, menuOpen]);

    useEffect(function () {
      var pending = pendingOverviewEntry.current;
      if (!pending) return;
      if (view !== "timeline" || !layout || !scrollRef.current) return;
      pendingOverviewEntry.current = null;
      var el = scrollRef.current;
      var target = null;
      for (var i = 0; i < visible.length; i++) if (visible[i].id === pending.id) target = visible[i];
      if (target) {
        vSet(el, physToV(el, target._x + CARD_W / 2) - el.clientWidth / 2);
      } else if (!timelinePosition.current && pending.year) {
        for (var j = 0; j < layout.years.length; j++) {
          if (layout.years[j].year === pending.year) {
            vSet(el, physToV(el, layout.years[j].mid) - el.clientWidth / 2);
            break;
          }
        }
      }
      enterOverview();
    }, [view, layout, visible]);

    var spacerH = layout ? laneMeta.bottom : 0;
    /* slack exists only when the lane stack overflows the fitted viewport:
       enough for the citations strip to scroll clear of the pinned axis band
       and no more — a margin, not a void. when the stack fits there is nothing
       to reach, so there is nothing to scroll */
    var bottomSlack = 0;

    var railPanRef = useRef({ v: null, fwd: 0, back: 0 });
    var onScroll = useCallback(function () {
      var el = scrollRef.current;
      /* phones: panning deeper into the record folds the category rail to its
         colour stripes — the cards carry their category labels, so nothing is
         lost — and panning back brings it home. the fold is lazy (a sustained
         pan, not a twitch) and the return eager. the stripes stay tappable. */
      if (el && window.innerWidth <= 640) {
        var v = vGet(el), st = railPanRef.current;
        if (st.v === null) { st.v = v; return; }   /* first sample only seeds the baseline */
        var dv = v - st.v; st.v = v;
        if (dv > 1.5) { st.fwd += dv; st.back = 0; }
        else if (dv < -1.5) { st.back -= dv; st.fwd = 0; }
        if (st.fwd > 45) setRailRetracted(true);
        else if (st.back > 24) setRailRetracted(false);
      }
    }, []);

    /* the citations columns are packed by volume, not time, so a proportional
       scroll mapping drifts months away from the truth. Instead the axis is
       driven by measured fact: each month's first card position in the flow,
       interpolated, so the month under the reader's eye is the month the axis
       shows at that edge of the window. */
    var citeMapRef = useRef(null);
    function measureCiteMap() {
      var cover = coverRef.current; if (!cover) return null;
      var flow = cover.querySelector(".cite-flow"); if (!flow) return null;
      var fl = flow.getBoundingClientRect().left;
      var seen = {}, arr = [];
      var cards = cover.querySelectorAll(".card[data-abs]");
      for (var i = 0; i < cards.length; i++) {
        var abs = +cards[i].getAttribute("data-abs");
        if (!isFinite(abs)) continue;   /* undated endnotes take no part in the axis */
        if (seen[abs]) continue;   /* first occurrence in flow order stands for its month */
        seen[abs] = 1;
        arr.push({ x: cards[i].getBoundingClientRect().left - fl, abs: abs });
      }
      arr.sort(function (a, b) { return a.x - b.x; });
      return arr;
    }

    var onCoverScroll = useCallback(function () {
      var cover = coverRef.current, el = scrollRef.current;
      if (!cover || !el || !layout) return;
      if (citeSort === "num") return;   /* numeric order carries no time to sync to */
      if (!citeMapRef.current) citeMapRef.current = measureCiteMap();
      var map = citeMapRef.current;
      if (!map || !map.length) return;
      var inset = 30;              /* judge the month a little inside the panel's leading edge */
      /* the window's leading edge in the map's own coordinates. the map is
         measured from the flow's left edge and does not move with scroll,
         so the leading edge is simply the scroll offset plus the inset */
      var edge = cover.scrollLeft + inset;
      var absF;
      if (edge <= map[0].x) absF = map[0].abs;
      else if (edge >= map[map.length - 1].x) absF = map[map.length - 1].abs;
      else {
        var lo = 0, hi = map.length - 1;
        while (lo + 1 < hi) { var mid = (lo + hi) >> 1; if (map[mid].x <= edge) lo = mid; else hi = mid; }
        var a = map[lo], b = map[hi];
        var frac = b.x > a.x ? (edge - a.x) / (b.x - a.x) : 0;
        absF = a.abs + (b.abs - a.abs) * frac;
      }
      /* positions on the main canvas follow the clipped month scale and are
         mirrored only for a Forward reading order — the same left-origin
         formula then places the month at the leading edge either way */
      var mxPhys = layout.timePoint ? layout.timePoint(absF) : layout.pad;
      var maxV = el.scrollWidth - el.clientWidth;
      var v = Math.max(0, Math.min(maxV, physToV(el, mxPhys) - inset));
      vSet(el, v);
    }, [layout, railW, citeSort]);

    function railRow(lm, extraClass) {
      var cat = CATMAP[lm.lane.cat] || { color: "var(--c-cites)", ink: "var(--c-cites-ink)", plain: lm.lane.cat, gloss: "" };
      return html`<div key=${lm.lane.cat} class=${"rail-row" + (lm.collapsed ? " collapsed" : "") + (lm.lane.cat === "Citations" ? " cite" : "") + (extraClass ? " " + extraClass : "")}
          style=${extraClass === "pinned" ? { "--lane": cat.color } : { top: lm.y + "px", height: lm.h + "px", "--lane": cat.color }}>
        <span class="rail-stripe" style=${{ background: cat.color }}></span>
        <button class="rail-toggle" aria-expanded=${!lm.collapsed}
            title=${fill(T[lm.collapsed ? "expand-cat" : "collapse-cat"], { cat: cat.plain })}
            onClick=${function () { toggleCollapse(lm.lane.cat); }}>
          <span class="rail-caret">${lm.collapsed ? "▸" : "▾"}</span>
          <span class="rail-text">
            <span class="rail-nameline">
              <span class="rail-name">${cat.plain}</span>${" "}
              <span class="rail-count" title=${lm.lane.cat === "Citations" ? fill(T["cites-strip-tip"], { n: lm.lane.cards.length, total: CITE_TOTAL }) : null}>(${lm.lane.cat === "Citations" && lm.lane.cards.length !== CITE_TOTAL ? fill(T["count-of"], { n: lm.lane.cards.length, total: CITE_TOTAL }) : lm.lane.cards.length})</span>
            </span>
            ${lm.collapsed ? null : html`<span class="rail-gloss">${cat.gloss}</span>`}
          </span>
        </button>
      </div>`;
    }

    var pinCite = window.innerWidth <= 640;
    var citeLm = null;
    flowRows.forEach(function (lm) { if (lm.lane.cat === "Citations") citeLm = lm; });

    var timelineCards = [];
    flowRows.forEach(function (lm) {
      if (lm.collapsed) return;
      lm.lane.cards.forEach(function (ev) {
        timelineCards.push({ ev: ev, y: lm.y + ev._row * lm.rowPitch, lm: lm });
      });
    });
    timelineCards.sort(function (a, b) {
      var cmp = (a.ev._abs - b.ev._abs) ||
        (a.ev.date < b.ev.date ? -1 : a.ev.date > b.ev.date ? 1 : 0) ||
        (a.ev.id < b.ev.id ? -1 : a.ev.id > b.ev.id ? 1 : 0);
      return timeDir === "fwd" ? cmp : -cmp;
    });

    var coarsePointer = !!(window.matchMedia && window.matchMedia("(pointer:coarse)").matches);
    var phoneLike = window.innerWidth <= 640 ||
      (coarsePointer && Math.min(window.innerWidth, window.innerHeight) <= 480);
    var OverviewSurface = phoneLike ? MobileTimelineOverview : TimelineOverview;

    return html`
      <div class="sr-only" aria-live="polite" aria-atomic="true">${politeMsg}</div>
      <div class="sr-only" aria-live="assertive" aria-atomic="true">${assertiveMsg}</div>
      <a class="skip-link" href=${view === "register" ? "#event-list-title" : view === "overview" ? "#timeline-overview" : "#timeline-content"}>${view === "register" ? T["skip-to-events"] : view === "overview" ? T["overview-region"] : T["skip-to-timeline"]}</a>
      ${html`<${TopBar}
        total=${layout ? layout.events.length : 0} span=${span}
        view=${view} onSetView=${switchView}
        query=${query}
        results=${results.slice(0, 40)} dropOpen=${dropOpen} dropRef=${dropRef}
        activeIdx=${activeIdx} anyCollapsed=${anyCollapsed} onExpandAll=${expandAll}
        citeOpen=${!collapsed["Citations"]} citeSort=${citeSort} onToggleCiteSort=${toggleCiteSort}
        theme=${theme} onCycleTheme=${cycleTheme} onOpenMenu=${function () { setMenuOpen(true); }} menuOpen=${menuOpen}
        lang=${lang} langLoading=${langLoading} onLang=${onLang}
        onQuery=${onQuery} onQueryKey=${onQueryKey} onSearchFocus=${onSearchFocus}
        onActive=${onActive} onPick=${pickSearchResult}
        overviewAvailable=${overviewAvailable} />`}

      <${MobileMenu} open=${menuOpen} onClose=${closeMenu}
        view=${view} onSetView=${switchView} overviewAvailable=${overviewAvailable}
        theme=${theme} onSetTheme=${setTheme} lang=${lang} onLang=${onLang}
        timeDir=${timeDir} onSetTime=${setTimeDirection}
        years=${yearList} onJump=${onMenuJump}
        query=${query} results=${results.slice(0, 40)} dropOpen=${dropOpen} dropRef=${dropRef}
        activeIdx=${activeIdx} onQuery=${onQuery}
        onSearchFocus=${onSearchFocus} onActive=${onActive}
        onQueryKey=${function (e) { onQueryKey(e); if (e.key === "Enter") closeMenu(); }}
        onPick=${function (ev) { pickSearchResult(ev); closeMenu(); }} />

      ${view !== "register" && html`
      <main class="timeline-main">
      <h2 class="sr-only">${overview ? T["overview-region"] : T["timeline-open"]}</h2>
      <p class="copyright">${T["cr-label"]} © Mahesh Shantaram /${" "}
        <a href="https://thecontrarian.in" target="_blank" rel="noopener">thecontrarian.in<span class="sr-only"> ${T["opens-new-tab"]}</span></a><br />
        <span class="cr-hrw">${T["cr-report"]} © Human Rights Watch /${" "}
          <a href="https://www.hrw.org" target="_blank" rel="noopener">www.hrw.org<span class="sr-only"> ${T["opens-new-tab"]}</span></a><br />
          <a href=${REPORT_URL} target="_blank" rel="noopener">${T["colophon-source"]}<span class="sr-only"> ${T["opens-new-tab"]}</span></a></span></p>

      <nav class=${"rail" + (railRetracted ? " retracted" : "")} ref=${railRef} onMouseDown=${onMouseDown}
          aria-label=${T["rail-nav-label"]}
          onClick=${railRetracted ? function () { setRailRetracted(false); } : undefined}>
        <div class="rail-foot" ref=${footRef}>
          <div class="rail-logo"><${HrwMark} size=${84} /></div>
          <p class="colophon">
            <strong>${T["colophon-source"]}</strong><br />
            <span style=${{ whiteSpace: "nowrap" }}>Human Rights Watch,</span>${" "}
            <a href=${REPORT_URL} target="_blank" rel="noopener"><em>“So What’s This Democracy We’re Talking About?”</em><span class="sr-only"> ${T["opens-new-tab"]}</span></a><br />
            (Nov 2026).
          </p>
        </div>
      </nav>

      <div class=${"scroller" + (drag ? " dragging" : "")} id="timeline-content" tabIndex=${-1}
          ref=${scrollRef} onMouseDown=${onMouseDown} onScroll=${onScroll}>
        <div class="canvas" style=${{ width: layout ? layout.totalWidth + "px" : "100%" }}>
          ${layout && html`<div class="stick-axis" style=${{ top: metrics.footTop + "px", height: (metrics.vh - metrics.footTop) + "px" }}>
            <${Axis} layout=${layout} bandH=${AXIS_BAND} left=${railW} top=${0} lineY=${0} />
          </div>`}
          ${layout && html`<div class="rail-rows-anchor" style=${{ height: (spacerH + metrics.vh - metrics.footTop + bottomSlack) + "px", marginTop: -(metrics.vh - metrics.footTop) + "px" }}>
            <div class=${"flow-space rail-rows-inner" + (railRetracted ? " retracted" : "")} style=${{ height: "calc(100% + 3px)" }}>
              ${flowRows.map(function (lm) {
                return railRow(lm);
              })}
            </div>
          </div>`}
          ${flowRows.map(function (lm) {
            var lcat = CATMAP[lm.lane.cat] || { color: "var(--c-cites)" };
            return html`<div key=${lm.lane.cat} class=${"lane" + (lm.collapsed ? " collapsed" : "") + (lm.lane.cat === "Citations" ? " cite" : "")}
                style=${{ left: 0, top: lm.y + "px", width: layout.totalWidth + "px", height: lm.h + "px",
                          "--lane": lcat.color, "--lane-pad": layout.pad + "px" }}
                onClick=${lm.collapsed ? function () { toggleCollapse(lm.lane.cat); } : undefined}>
            </div>`;
          })}
          ${layout && flowRows.length > 0 && html`<div class="clip-bands" aria-hidden="true"
              style=${{ top: clipTop + "px", width: layout.totalWidth + "px", height: (clipBottom - clipTop) + "px" }}>
            ${layout.clips.map(function (cl) {
              return html`<span key=${"clip-" + cl.startAbs} class="clip-band"
                  style=${{ left: cl.left + "px", width: (cl.right - cl.left) + "px" }}></span>`;
            })}
          </div>`}
          ${timelineCards.map(function (item) {
            return html`<${Card} key=${item.ev.id} ev=${item.ev}
              x=${item.ev._x} y=${item.y}
              cardH=${item.lm.cardH} lines=${item.lm.lines} autoH=${true}
              opening=${openingDelays[item.ev.id] != null} openingDelay=${openingDelays[item.ev.id]}
              onSelect=${onSelect} />`;
          })}
          ${!layout && html`<div class="empty">
            <p class="empty-title">${T["empty-data-title"]}</p>
            <p class="empty-body">${fill(T["empty-none-body"], { min: MIN_DATE })}
              Check <code>hrw_india_timeline.csv</code> in the project folder.</p>
          </div>`}
          ${layout && visible.length === 0 && html`<div class="empty">
            <p class="empty-title">${T["empty-none-title"]}</p>
            <p class="empty-body">${fill(T["empty-none-body"], { min: MIN_DATE })}</p>
          </div>`}
        </div>
      </div>

      ${coverMeta && html`<div class="cover-clip" style=${{ top: metrics.stackTop + "px", height: coverMeta.h + "px", "--lane": (CATMAP.Citations || { color: "var(--c-cites)" }).color }}>
        <h3 class="sr-only">${(CATMAP.Citations || { plain: "Citations" }).plain}</h3>
        <div class=${"lane cover" + (coverClosing ? " closing" : "")} ref=${coverRef}
          onScroll=${onCoverScroll}
          onMouseDown=${onMouseDown}
          onClick=${function (e) {
            if (e.target.closest(".card")) return;
            if (panMoved.current) { panMoved.current = false; return; }
            toggleCollapse("Citations");
          }}
          style=${{ "--lane": (CATMAP.Citations || { color: "var(--c-cites)" }).color }}>
          <div class="cite-flow">
            ${coverMeta.lane.cards.slice()
              .sort(citeSort === "num"
                ? function (a, b) { return a.n - b.n; }
                : function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; })
              .map(function (ev) {
                return html`<${Card} key=${ev.id} ev=${ev} flow=${true} maxH=${coverMeta.h - 32} onSelect=${onSelect} />`;
              })}
          </div>
        </div>
        <button class=${"reset-btn cite-sort-btn cite-sort-cover" + (coverClosing ? " closing" : "")}
            title=${T["sort-tip"]} onClick=${function (e) { e.stopPropagation(); toggleCiteSort(); }}>
          ${citeSort === "num" ? T["sort-by-date"] : T["sort-by-number"]}</button>
        <button class=${"cite-close" + (coverClosing ? " closing" : "")}
            title=${T["cite-close-tip"]} aria-expanded="true"
            onClick=${function () { toggleCollapse("Citations"); }}>
          <span class="rail-caret">▾</span>
          <span class="cite-close-name">${(CATMAP.Citations || { plain: "Citations" }).plain}</span>
          <span class="rail-count">${coverMeta.lane.cards.length === CITE_TOTAL ? coverMeta.lane.cards.length : fill(T["count-of"], { n: coverMeta.lane.cards.length, total: CITE_TOTAL })}</span>
        </button>
      </div>`}

      ${overview && overviewLayout && html`<${OverviewSurface}
        layout=${overviewLayout} railW=${railW} headH=${headH} lang=${lang}
        onPick=${overviewPick} />`}
      </main>
      `}

      ${view === "register" && html`<${EventList} events=${visible} selectedId=${selected && selected.id}
        listRef=${listRef} onSelect=${onSelect} />`}

      <${Drawer} ev=${selected} open=${!!selected} pos=${pos} total=${visible.length}
        suspended=${overview || menuOpen}
        onClose=${onClose} onStep=${onStep} />

    `;
  }

  function mountApp() {
    ReactDOM.createRoot(document.getElementById("root")).render(html`<${App} />`);
  }

  /* a language page does not render its interactive tree in english first:
     the pack the head script already started downloading is awaited, applied
     to the module state, and only then does the app mount — the static
     fallback underneath is already in the page's language, so the wait is
     invisible however long it takes. failure degrades to an english
     interactive tree rather than no tree at all. */
  if (MULTI_PAGE && PAGE_LANG !== "en") {
    var bootSrc = window.__bootPackPromise;
    if (!bootSrc) {
      bootSrc = fetch("/i18n/" + PAGE_LANG + ".json?v=" + I18N_V)
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    }
    bootSrc.then(function (pack) {
      if (pack && pack.ui) {
        BOOT_PACK = pack;
        applyPack(pack);
        document.documentElement.setAttribute("lang", PAGE_LANG);
      } else if (window.console && console.warn) {
        console.warn("language pack for " + PAGE_LANG + " unavailable — rendering english");
      }
      mountApp();
    });
  } else {
    mountApp();
  }
})();
