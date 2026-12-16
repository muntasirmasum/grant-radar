import { initTheme } from "./ui.js";
import { codesOf, dueInfo, isOpportunity, weekMonday } from "./logic.js";

/* global Plot, d3 */

const todayIso = new Date().toISOString().slice(0, 10);

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function wireBarClicks(container, labels, param) {
  const rects = container.querySelectorAll("rect");
  // Observable Plot renders one rect per bar in data order (excluding tip rects if any).
  let idx = 0;
  for (const rect of rects) {
    if (rect.closest("[aria-label='tip']")) continue;
    const label = labels[idx++];
    if (!label) break;
    rect.style.cursor = "pointer";
    rect.addEventListener("click", () => {
      window.location.href = `index.html?${param}=${encodeURIComponent(label)}`;
    });
  }
}

function draw(items) {
  const accent = cssVar("--accent");
  const gold = cssVar("--gold");
  const muted = cssVar("--muted");
  const style = { background: "transparent", color: muted, fontFamily: "'IBM Plex Sans',sans-serif" };

  // Anchor relative windows to the latest release date in the dataset so charts
  // always render meaningful trailing 12-week / 90-day windows even on snapshots.
  const latestRel = items.reduce((max, i) => ((i.release_date || "") > max ? i.release_date : max), "");
  const anchorMs = latestRel ? Date.parse(latestRel + "T00:00:00Z") : Date.now();

  // 1. Stacked weekly chart (Opportunities vs Policy) — explicit sorted band labels avoid Plot's ISO-date warning badge.
  const cutoffWeek = new Date(anchorMs - 12 * 7 * 86400000).toISOString().slice(0, 10);
  const recent = items.filter((i) => (i.release_date || "") >= cutoffWeek);
  const weekSet = new Set(recent.map((i) => weekMonday(i.release_date)));
  const sortedWeeks = [...weekSet].sort();
  const shortLabel = (iso) => iso.slice(5).replace("-", "/");
  const weekDomain = sortedWeeks.map(shortLabel);

  const weeklyRows = [];
  for (const wk of sortedWeeks) {
    const inWk = recent.filter((i) => weekMonday(i.release_date) === wk);
    const opps = inWk.filter(isOpportunity).length;
    const pol = inWk.length - opps;
    weeklyRows.push({ label: shortLabel(wk), week: wk, kind: "Opportunities", n: opps });
    weeklyRows.push({ label: shortLabel(wk), week: wk, kind: "Policy notices", n: pol });
  }

  const volEl = document.getElementById("chart-volume");
  const volWidth = Math.max(volEl.clientWidth || 720, 320);
  volEl.replaceChildren(Plot.plot({
    style,
    width: volWidth,
    height: 240,
    x: { type: "band", domain: weekDomain, label: null },
    y: { label: "items", grid: true },
    color: { domain: ["Opportunities", "Policy notices"], range: [accent, gold] },
    marks: [
      Plot.barY(weeklyRows, Plot.stackY({
        x: "label",
        y: "n",
        fill: "kind",
        rx: 2,
        title: (d) => `Week of ${d.week}\n${d.kind}: ${d.n}`,
      })),
      Plot.tip(weeklyRows, Plot.pointerX(Plot.stackY({
        x: "label",
        y: "n",
        title: (d) => `Week of ${d.week}\n${d.kind}: ${d.n}`,
      }))),
    ],
  }));

  // 2. Most active institutes (last 90 days) — clickable to filter index.html?ic=...
  const cutoff90 = new Date(anchorMs - 90 * 86400000).toISOString().slice(0, 10);
  const ics = d3.rollups(
    items.filter((i) => (i.release_date || "") >= cutoff90 && i.primary_ic),
    (v) => v.length, (i) => i.primary_ic)
    .sort((a, b) => b[1] - a[1]).slice(0, 10).map(([ic, n]) => ({ ic, n }));

  const icsEl = document.getElementById("chart-ics");
  const icsWidth = Math.max(icsEl.clientWidth || 480, 280);
  icsEl.replaceChildren(Plot.plot({
    style,
    width: icsWidth,
    height: 280,
    marginLeft: 66,
    marginRight: 28,
    x: { label: "items (90d)", grid: true },
    y: { type: "band", domain: ics.map((d) => d.ic), label: null },
    marks: [
      Plot.barX(ics, { y: "ic", x: "n", fill: accent, rx: 3, tip: true }),
      Plot.text(ics, { y: "ic", x: "n", text: "n", dx: 6, textAnchor: "start", fill: muted, fontSize: 11 }),
    ],
  }));
  wireBarClicks(icsEl, ics.map((d) => d.ic), "ic");

  // 3. Activity codes among open opportunities — clickable to filter index.html?code=...
  const codes = d3.rollups(
    items.filter((i) => isOpportunity(i) && dueInfo(i, todayIso)).flatMap((i) => codesOf(i)),
    (v) => v.length, (c) => c)
    .sort((a, b) => b[1] - a[1]).slice(0, 10).map(([code, n]) => ({ code, n }));

  const codesEl = document.getElementById("chart-codes");
  const codesWidth = Math.max(codesEl.clientWidth || 480, 280);
  codesEl.replaceChildren(Plot.plot({
    style,
    width: codesWidth,
    height: 280,
    marginLeft: 56,
    marginRight: 28,
    x: { label: "open opportunities", grid: true },
    y: { type: "band", domain: codes.map((d) => d.code), label: null },
    marks: [
      Plot.barX(codes, { y: "code", x: "n", fill: accent, rx: 3, tip: true }),
      Plot.text(codes, { y: "code", x: "n", text: "n", dx: 6, textAnchor: "start", fill: muted, fontSize: 11 }),
    ],
  }));
  wireBarClicks(codesEl, codes.map((d) => d.code), "code");
}

async function boot() {
  initTheme();
  try {
    const payload = await (await fetch("notices.json")).json();
    const items = payload.items || [];
    draw(items);
    document.getElementById("theme-toggle").addEventListener("click", () => draw(items));
    let resizeTimer;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => draw(items), 150);
    });
  } catch {
    document.getElementById("chart-volume").innerHTML =
      `<div class="error-card">Couldn't load the data file.</div>`;
  }
}

boot();
