#!/usr/bin/env node
/* Harvests CLDR date formats for every supported language into JSON on stdout.

   The interactive app formats dates with the browser's Intl. The Python static
   renderer cannot call Intl, so this script extracts the same formats once —
   template part ordering, literals and month names — and build.py composes
   dates from the harvested table. Run it again if CLDR conventions ever move:

       node build/harvest_dates.js > build/i18n/date-formats.json

   Latin digits throughout, mirroring the app's -u-nu-latn policy (see setupFmt
   in app.js): mixed digit systems on one page read as a mistake. */

const LANGS = {
  "en": "en-GB",
  "as": "as", "bn": "bn", "gu": "gu", "hi": "hi", "kn": "kn",
  "ml": "ml", "mr": "mr", "or": "or", "pa": "pa", "ta": "ta",
  "te": "te", "ur": "ur",
};

function latn(locale) {
  return locale !== "en-GB" && locale.indexOf("-u-") === -1 ? locale + "-u-nu-latn" : locale;
}

function partsOf(fmt, time) {
  return fmt.formatToParts(time).map((p) => {
    if (p.type === "literal") return { t: "literal", v: p.value };
    return { t: p.type };   // day | month | year — value substituted at compose time
  });
}

const out = {};
for (const [code, baseLocale] of Object.entries(LANGS)) {
  const locale = latn(baseLocale);
  const full = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const monthYear = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  const year = new Intl.DateTimeFormat(locale, { year: "numeric", timeZone: "UTC" });
  const months = [];
  for (let m = 0; m < 12; m++) {
    const parts = monthYear.formatToParts(Date.UTC(2026, m, 15));
    months.push(parts.find((p) => p.type === "month").value);
  }
  // a mid-month probe with a two-digit day, so no padding ambiguity leaks in
  const probe = Date.UTC(2026, 10, 21);
  out[code] = {
    months,
    full: partsOf(full, probe),
    monthYear: partsOf(monthYear, probe),
    year: year.format(probe).replace(/[^0-9]/g, "").length === 4 ? "plain" : "other",
  };
}
process.stdout.write(JSON.stringify(out, null, 1) + "\n");
