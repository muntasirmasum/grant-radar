import { initTheme, fmtDateLong, esc, downloadText, showToast } from "./ui.js";
import {
  DEFAULT_PROFILE, INSTITUTE_NAMES, applyChip, applyFacets, buildIcs,
  buildSavedCsv, buildSavedMarkdown, buildUrlQuery, chipCounts, closingSoon,
  dueInfo, extractFacets, formatTopic, fuseHybridScores, isOpportunity,
  readUrlState, searchScoreMap, sortItems, weekLabel, weekMonday,
} from "./logic.js";
import { renderCard, renderSoonRow } from "./cards.js";
import { loadEmbeddingsIndex, semanticScoreQuery } from "./semantic.js";

const PROFILE_KEY = "grant-radar.profile.v2";
const SAVED_KEY = "grant-radar.saved.v1";
const WEEKS_PER_PAGE = 4;
const FLAT_PAGE_SIZE = 30;

const COMMON_CODES = ["R01", "R21", "R03", "R34", "R15", "K01", "K08", "K23", "K99", "F31", "F32", "U01", "P01", "T32", "R43", "R44"];
const SUGGESTED_KEYWORDS = ["aging", "alcohol", "cancer", "clinical trial", "data science",
  "demography", "disparities", "epidemiology", "implementation", "mental health",
  "mortality", "substance use", "training"];

function loadJSON(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

function save(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function loadProfile() {
  const saved = loadJSON(PROFILE_KEY);
  if (!saved) return { ...DEFAULT_PROFILE, ics: [...DEFAULT_PROFILE.ics], codes: [...DEFAULT_PROFILE.codes], keywords: [...DEFAULT_PROFILE.keywords] };
  return {
    ics: Array.isArray(saved.ics) ? saved.ics : [],
    codes: Array.isArray(saved.codes) ? saved.codes : [],
    keywords: Array.isArray(saved.keywords) ? saved.keywords : [],
    minMatches: saved.minMatches === 1 ? 1 : 2,
  };
}

const urlInit = readUrlState(window.location.search);

const state = {
  items: [],
  byId: new Map(),
  facets: { ics: [], codes: [], topics: [] },
  chip: urlInit.chip,
  query: urlInit.query,
  ic: urlInit.ic,
  code: urlInit.code,
  topic: urlInit.topic,
  sort: urlInit.sort,
  sortBeforeSearch: urlInit.sort === "relevance" ? "newest" : urlInit.sort,
  openOnly: urlInit.openOnly,
  semanticEnabled: false,
  semanticScores: null,
  scoreMap: null,
  weeksShown: WEEKS_PER_PAGE,
  flatShown: FLAT_PAGE_SIZE,
  expanded: new Set(),
  topicsExpanded: new Set(),
  similarExpanded: new Set(),
  todayIso: new Date().toISOString().slice(0, 10),
  profile: loadProfile(),
  hasCustomProfile: Boolean(loadJSON(PROFILE_KEY)),
  savedSet: new Set(loadJSON(SAVED_KEY) || []),
  generatedAt: null,
};

const CHIP_LABELS = [
  ["all", "All"],
  ["foryou", "For you"],
  ["opps", "Opportunities"],
  ["nosi", "NOSIs"],
  ["career", "Career K/F"],
  ["policy", "Policy"],
  ["saved", "♡ Saved"],
];

function syncUrl() {
  const qs = buildUrlQuery(state);
  const next = window.location.pathname + qs + window.location.hash;
  window.history.replaceState(null, "", next);
}

function hasActiveFilters() {
  return Boolean(state.query.trim() || state.ic || state.code || state.topic || state.openOnly);
}

function computeScores() {
  const q = state.query.trim();
  if (!q) {
    state.scoreMap = null;
    return null;
  }
  const lex = searchScoreMap(state.items, q);
  if (state.semanticScores && state.semanticScores.size > 0) {
    state.scoreMap = fuseHybridScores(state.items, lex, state.semanticScores);
  } else {
    state.scoreMap = lex;
  }
  return state.scoreMap;
}

function facetedItems() {
  return applyFacets(state.items, {
    query: state.query,
    ic: state.ic,
    code: state.code,
    topic: state.topic,
    openOnly: state.openOnly,
    todayIso: state.todayIso,
    semanticScores: state.semanticEnabled ? state.semanticScores : null,
  });
}

function visibleItems() {
  const scores = computeScores();
  const base = applyChip(facetedItems(), state.chip, state.profile, state.savedSet);
  return sortItems(base, state.sort, state.profile, state.todayIso, scores);
}

let semanticSeq = 0;
async function refreshSemanticScores() {
  const seq = ++semanticSeq;
  const q = state.query.trim();
  if (!q || !state.semanticEnabled) {
    state.semanticScores = null;
    return;
  }
  const btn = document.getElementById("semantic-toggle");
  const lex = searchScoreMap(state.items, q);
  const anchorIds = lex ? [...lex.entries()].sort((a, b) => b[1].score - a[1].score).map(([id]) => id) : [];
  const scores = await semanticScoreQuery(q, {
    useNeural: true,
    anchorIds,
    onProgress: (msg) => { if (btn) btn.textContent = `✦ ${msg}`; },
  });
  if (seq !== semanticSeq) return;
  if (btn) btn.textContent = "✦ Semantic AI";
  state.semanticScores = scores;
  renderAll();
}

function renderHeaderSummary() {
  const latestRel = state.items.reduce((max, i) => ((i.release_date || "") > max ? i.release_date : max), "");
  const anchorWeek = weekMonday(latestRel || state.todayIso);
  const newestThisWeek = state.items.filter((i) => weekMonday(i.release_date || "1900-01-01")
    === weekMonday(state.todayIso)).length;
  const openOpps = state.items.filter((i) => isOpportunity(i) && dueInfo(i, state.todayIso)).length;
  const foryou = applyChip(state.items, "foryou", state.profile, state.savedSet).length;
  const weekOf = fmtDateLong(anchorWeek).split(",")[0];
  document.getElementById("page-eyebrow").textContent = `NIH Guide · Latest week of ${weekOf}`;
  document.getElementById("page-title").textContent = newestThisWeek > 0
    ? "This week in NIH funding"
    : "NIH funding radar";
  const stamp = state.generatedAt ? new Date(state.generatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "unknown";
  const leadParts = [
    `<strong>${openOpps}</strong> open opportunities`,
    `<strong>${foryou}</strong> match your profile`,
    newestThisWeek > 0 ? `${newestThisWeek} new this week` : `${state.items.length} total tracked`,
    `refreshed ${stamp}`,
  ];
  document.getElementById("page-lead").innerHTML = leadParts.join(" · ");
}

function populateSelects() {
  const icSel = document.getElementById("filter-ic");
  icSel.innerHTML = `<option value="">All institutes</option>` + state.facets.ics.map(({ value, count }) =>
    `<option value="${esc(value)}">${esc(value)} (${count})</option>`).join("");
  if (state.ic && !state.facets.ics.some((f) => f.value === state.ic)) {
    icSel.innerHTML += `<option value="${esc(state.ic)}">${esc(state.ic)}</option>`;
  }
  icSel.value = state.ic;

  const codeSel = document.getElementById("filter-code");
  codeSel.innerHTML = `<option value="">All activity codes</option>` + state.facets.codes.map(({ value, count }) =>
    `<option value="${esc(value)}">${esc(value)} (${count})</option>`).join("");
  if (state.code && !state.facets.codes.some((f) => f.value === state.code)) {
    codeSel.innerHTML += `<option value="${esc(state.code)}">${esc(state.code)}</option>`;
  }
  codeSel.value = state.code;

  document.getElementById("sort-by").value = state.sort;
  const openBtn = document.getElementById("filter-open");
  openBtn.setAttribute("aria-pressed", String(state.openOnly));
  const searchEl = document.getElementById("search");
  if (searchEl.value !== state.query) searchEl.value = state.query;
  document.getElementById("search-clear").hidden = !state.query;
}

function renderChips() {
  const counts = chipCounts(facetedItems(), state.profile, state.savedSet);
  const html = CHIP_LABELS
    .filter(([id]) => {
      // Hide empty NOSIs chip unless currently selected so it doesn't clutter the bar.
      if (id === "nosi" && counts[id] === 0 && state.chip !== "nosi") return false;
      return true;
    })
    .map(([id, label]) => {
      const on = state.chip === id;
      return `<button class="chip${on ? " chip--on" : ""}" type="button" role="tab"
        aria-selected="${on}" data-chip="${id}">${label} <span class="n">${counts[id]}</span></button>`;
    }).join("");
  document.getElementById("chips").innerHTML = html;
}

function renderActiveFilters() {
  const box = document.getElementById("active-filters");
  const tags = [];
  if (state.ic) tags.push(`<span class="facet-tag">Institute: ${esc(state.ic)} <button type="button" data-clear-facet="ic" aria-label="Remove institute filter">×</button></span>`);
  if (state.code) tags.push(`<span class="facet-tag">Code: ${esc(state.code)} <button type="button" data-clear-facet="code" aria-label="Remove activity code filter">×</button></span>`);
  if (state.topic) tags.push(`<span class="facet-tag">Topic: ${esc(formatTopic(state.topic))} <button type="button" data-clear-facet="topic" aria-label="Remove topic filter">×</button></span>`);
  if (state.openOnly) tags.push(`<span class="facet-tag">Open deadlines only <button type="button" data-clear-facet="openOnly" aria-label="Remove open deadlines filter">×</button></span>`);
  if (state.query.trim()) tags.push(`<span class="facet-tag">Search: “${esc(state.query.trim())}” <button type="button" data-clear-facet="query" aria-label="Clear search">×</button></span>`);

  box.hidden = tags.length === 0;
  if (tags.length > 0) {
    box.innerHTML = tags.join("") + `<button class="clear-all-btn" type="button" data-clear-all>Clear all</button>`;
  } else {
    box.innerHTML = "";
  }
}

function renderSavedBar(visible) {
  const bar = document.getElementById("saved-bar");
  const show = state.chip === "saved" && visible.length > 0;
  bar.hidden = !show;
  if (show) {
    const withDue = visible.filter((i) => dueInfo(i, state.todayIso)).length;
    document.getElementById("saved-bar-title").textContent =
      `${visible.length} saved ${visible.length === 1 ? "notice" : "notices"}${withDue ? ` · ${withDue} with upcoming deadlines` : ""}`;
    document.getElementById("export-ics").hidden = withDue === 0;
  }
}

function renderSoon() {
  const soon = closingSoon(state.items, state.profile, state.todayIso, 5);
  const rowsEl = document.getElementById("soon-rows");
  if (soon.length === 0) {
    rowsEl.innerHTML = `<p class="soon-empty">No upcoming deadlines match your current profile. Try broadening your <button class="clear-all-btn" type="button" data-open-profile>profile criteria</button>.</p>`;
  } else {
    rowsEl.innerHTML = soon.map((i) => renderSoonRow(i, dueInfo(i, state.todayIso))).join("");
  }
  const foryouCount = applyChip(state.items, "foryou", state.profile, state.savedSet).length;
  document.getElementById("mobile-side-summary").textContent =
    soon.length > 0
      ? `Closing soon (${soon.length}) · ${foryouCount} match profile`
      : `Profile · ${foryouCount} matches`;
}

function renderProfileCard() {
  document.getElementById("sample-badge").hidden = state.hasCustomProfile;
  const p = state.profile;
  const pills = (arr, cls = "") => arr.length
    ? arr.map((v) => `<span class="mini-pill ${cls}">${esc(v)}</span>`).join("")
    : `<span class="mini-pill">Any</span>`;
  const note = !state.hasCustomProfile
    ? `<p class="profile-summary-note">Using a starter profile (aging &amp; alcohol research). Customize it to rank grants for your lab.</p>`
    : "";
  const modeLabel = p.minMatches === 1 ? "Match any 1 criterion" : "Match 2+ criteria";
  const matches = applyChip(state.items, "foryou", p, state.savedSet).length;
  document.getElementById("profile-summary").innerHTML = `
    ${note}
    <div class="profile-group">
      <div class="profile-group-label">Institutes</div>
      <div class="profile-mini-pills">${pills(p.ics, "mini-pill--accent")}</div>
    </div>
    <div class="profile-group">
      <div class="profile-group-label">Activity codes</div>
      <div class="profile-mini-pills">${pills(p.codes, "mini-pill--accent")}</div>
    </div>
    <div class="profile-group">
      <div class="profile-group-label">Keywords</div>
      <div class="profile-mini-pills">${pills(p.keywords)}</div>
    </div>
    <div class="profile-card-foot">
      <span class="match-mode-hint">${modeLabel} · ${matches} matched</span>
      <button class="btn btn--sm" type="button" data-open-profile>${state.hasCustomProfile ? "Edit profile" : "Customize"}</button>
    </div>`;
}

function renderFeed() {
  const allVisible = visibleItems();
  renderSavedBar(allVisible);

  const summaryEl = document.getElementById("result-summary");
  const loadWrap = document.getElementById("load-more-wrap");
  const loadBtn = document.getElementById("load-more-btn");

  if (allVisible.length === 0) {
    summaryEl.textContent = "0 results";
    loadWrap.hidden = true;
    const msg = state.chip === "saved"
      ? "No saved notices yet — click <strong>♡ Save</strong> on any card to build a shortlist."
      : "Nothing matches your current filters — try clearing the search or adjusting facets.";
    document.getElementById("feed").innerHTML = `<p class="load-note">${msg}</p>`;
    return;
  }

  const ctx = {
    profile: state.profile,
    savedSet: state.savedSet,
    todayIso: state.todayIso,
    expanded: state.expanded,
    topicsExpanded: state.topicsExpanded,
    similarExpanded: state.similarExpanded,
    byId: state.byId,
    showReleaseDate: state.sort !== "newest",
  };
  const cardHtml = (i) => renderCard(i, { ...ctx, scoreInfo: state.scoreMap?.get(i.notice_id) || null });

  // When sorted by newest without active search/facet filters (or on large tabs), group by week.
  // When actively filtering/searching or using a non-chronological sort, show a clean flat ranked list.
  const useWeeklyGroups = state.sort === "newest" && !hasActiveFilters() && state.chip !== "saved";

  if (useWeeklyGroups) {
    const groups = new Map();
    for (const item of allVisible) {
      const wk = weekMonday(item.release_date || state.todayIso);
      if (!groups.has(wk)) groups.set(wk, []);
      groups.get(wk).push(item);
    }
    const allWeeks = [...groups.keys()].sort().reverse();
    const shownWeeks = allWeeks.slice(0, state.weeksShown);
    const renderedCount = shownWeeks.reduce((acc, wk) => acc + groups.get(wk).length, 0);

    document.getElementById("feed").innerHTML = shownWeeks.map((wk) => {
      const list = groups.get(wk);
      return `<div class="week"><span>${weekLabel(wk)}</span><span class="week-count">${list.length}</span></div>` +
        list.map(cardHtml).join("");
    }).join("");

    summaryEl.textContent = renderedCount < allVisible.length
      ? `Showing ${renderedCount} of ${allVisible.length}`
      : `${allVisible.length} ${allVisible.length === 1 ? "notice" : "notices"}`;

    const remainingWeeks = allWeeks.length - shownWeeks.length;
    loadWrap.hidden = remainingWeeks <= 0;
    if (remainingWeeks > 0) {
      loadBtn.textContent = `Load earlier weeks (${allVisible.length - renderedCount} more)`;
    }
  } else {
    const shown = allVisible.slice(0, state.flatShown);
    document.getElementById("feed").innerHTML = shown.map(cardHtml).join("");
    summaryEl.textContent = shown.length < allVisible.length
      ? `Showing ${shown.length} of ${allVisible.length}`
      : `${allVisible.length} ${allVisible.length === 1 ? "notice" : "notices"}`;
    const remaining = allVisible.length - shown.length;
    loadWrap.hidden = remaining <= 0;
    if (remaining > 0) {
      loadBtn.textContent = `Show more (${remaining} remaining)`;
    }
  }
}

function renderAll() {
  renderHeaderSummary();
  renderChips();
  renderActiveFilters();
  renderSoon();
  renderProfileCard();
  renderFeed();
  syncUrl();
}

/* ---------- PROFILE DRAWER ---------- */
let draftProfile = null;

function openProfileDrawer() {
  draftProfile = {
    ics: [...state.profile.ics],
    codes: [...state.profile.codes],
    keywords: [...state.profile.keywords],
    minMatches: state.profile.minMatches === 1 ? 1 : 2,
  };
  const backdrop = document.getElementById("profile-drawer");
  backdrop.hidden = false;
  document.body.style.overflow = "hidden";
  mountDrawerShell();
  updateDrawerLists();
  document.getElementById("drawer-close").focus();
}

function closeProfileDrawer() {
  document.getElementById("profile-drawer").hidden = true;
  document.body.style.overflow = "";
  draftProfile = null;
}

function updateDrawerPreview() {
  if (!draftProfile) return;
  const n = applyChip(state.items, "foryou", draftProfile, state.savedSet).length;
  document.getElementById("drawer-preview").textContent =
    `Matches ${n} ${n === 1 ? "notice" : "notices"}`;
}

function mountDrawerShell() {
  document.getElementById("drawer-body").innerHTML = `
    <div class="drawer-section">
      <div class="drawer-label"><span>Match strictness</span></div>
      <div class="seg-control" id="pf-seg" role="radiogroup" aria-label="Match strictness">
        <button type="button" class="seg-btn" data-min-matches="2">
          Focused (2+ criteria)
          <small>Higher precision, fewer false positives</small>
        </button>
        <button type="button" class="seg-btn" data-min-matches="1">
          Broad (any 1 criterion)
          <small>Good if tracking a single institute or topic</small>
        </button>
      </div>
    </div>

    <div class="drawer-section">
      <div class="drawer-label">
        <span>NIH Institutes</span>
        <span id="pf-ic-count">0 selected</span>
      </div>
      <input class="drawer-search" id="pf-ic-search" placeholder="Filter institutes (e.g. NIA, Cancer, Mental)…">
      <div class="picker-grid" id="pf-ic-grid"></div>
    </div>

    <div class="drawer-section">
      <div class="drawer-label">
        <span>Activity codes</span>
        <span id="pf-code-count">0 selected</span>
      </div>
      <input class="drawer-search" id="pf-code-search" placeholder="Filter activity codes (e.g. R01, K99, F31)…">
      <div class="picker-grid" id="pf-code-grid"></div>
    </div>

    <div class="drawer-section">
      <div class="drawer-label">
        <span>Keywords</span>
        <span id="pf-kw-count">0 active</span>
      </div>
      <p class="drawer-help">Matched as whole words against title, synopsis, TL;DR, and topics.</p>
      <div class="kw-row">
        <input id="pf-kw-input" placeholder="Add keyword and press Enter…">
        <button class="btn btn--sm btn--ghost" id="pf-kw-add" type="button">Add</button>
      </div>
      <div class="kw-chips" id="pf-kw-chips"></div>
      <div id="pf-kw-suggested"></div>
    </div>`;

  document.getElementById("pf-ic-search").addEventListener("input", () => updateDrawerLists());
  document.getElementById("pf-code-search").addEventListener("input", () => updateDrawerLists());

  const addKw = () => {
    const input = document.getElementById("pf-kw-input");
    const parts = input.value.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    for (const part of parts) {
      if (!draftProfile.keywords.includes(part)) draftProfile.keywords.push(part);
    }
    input.value = "";
    updateDrawerLists();
    input.focus();
  };
  document.getElementById("pf-kw-add").addEventListener("click", addKw);
  document.getElementById("pf-kw-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      addKw();
    }
  });
}

function updateDrawerLists() {
  if (!draftProfile) return;
  const icQuery = document.getElementById("pf-ic-search")?.value || "";
  const codeQuery = document.getElementById("pf-code-search")?.value || "";

  for (const btn of document.querySelectorAll("#pf-seg [data-min-matches]")) {
    btn.classList.toggle("seg-btn--on", Number(btn.dataset.minMatches) === draftProfile.minMatches);
  }

  const allIcs = new Map();
  for (const [ic, name] of Object.entries(INSTITUTE_NAMES)) allIcs.set(ic, { code: ic, name, count: 0 });
  for (const { value, count } of state.facets.ics) {
    allIcs.set(value, { code: value, name: INSTITUTE_NAMES[value] || "", count });
  }
  const icList = [...allIcs.values()]
    .sort((a, b) => {
      const aOn = draftProfile.ics.includes(a.code) ? 1 : 0;
      const bOn = draftProfile.ics.includes(b.code) ? 1 : 0;
      return bOn - aOn || b.count - a.count || a.code.localeCompare(b.code);
    })
    .filter((x) => {
      const q = icQuery.trim().toLowerCase();
      return !q || x.code.toLowerCase().includes(q) || x.name.toLowerCase().includes(q);
    });
  document.getElementById("pf-ic-count").textContent = `${draftProfile.ics.length} selected`;
  document.getElementById("pf-ic-grid").innerHTML = icList.map((x) => {
    const on = draftProfile.ics.includes(x.code);
    return `<button type="button" class="pick-chip${on ? " pick-chip--on" : ""}" data-toggle-ic="${esc(x.code)}" title="${esc(x.name || x.code)}">
      ${esc(x.code)}${x.name ? ` <small>${esc(x.name)}</small>` : ""}
    </button>`;
  }).join("");

  const allCodes = new Map();
  for (const c of COMMON_CODES) allCodes.set(c, 0);
  for (const { value, count } of state.facets.codes) allCodes.set(value, count);
  for (const c of draftProfile.codes) if (!allCodes.has(c)) allCodes.set(c, 0);
  const codeList = [...allCodes.entries()]
    .sort((a, b) => {
      const aOn = draftProfile.codes.includes(a[0]) ? 1 : 0;
      const bOn = draftProfile.codes.includes(b[0]) ? 1 : 0;
      return bOn - aOn || b[1] - a[1] || a[0].localeCompare(b[0]);
    })
    .filter(([c]) => !codeQuery.trim() || c.toLowerCase().includes(codeQuery.trim().toLowerCase()));
  document.getElementById("pf-code-count").textContent = `${draftProfile.codes.length} selected`;
  document.getElementById("pf-code-grid").innerHTML = codeList.map(([code, count]) => {
    const on = draftProfile.codes.includes(code);
    return `<button type="button" class="pick-chip${on ? " pick-chip--on" : ""}" data-toggle-code="${esc(code)}">
      ${esc(code)}${count ? ` <small>${count}</small>` : ""}
    </button>`;
  }).join("");

  document.getElementById("pf-kw-count").textContent = `${draftProfile.keywords.length} active`;
  document.getElementById("pf-kw-chips").innerHTML = draftProfile.keywords.map((kw) =>
    `<span class="kw-chip">${esc(kw)} <button type="button" data-remove-kw="${esc(kw)}" aria-label="Remove ${esc(kw)}">×</button></span>`).join("");

  const suggested = SUGGESTED_KEYWORDS.filter((k) => !draftProfile.keywords.includes(k));
  document.getElementById("pf-kw-suggested").innerHTML = suggested.length
    ? `<div class="drawer-label" style="margin-top:12px;"><span>Quick add</span></div>
      <div class="picker-grid">${suggested.map((kw) =>
        `<button type="button" class="pick-chip" data-add-kw="${esc(kw)}">+ ${esc(kw)}</button>`).join("")}</div>`
    : "";

  updateDrawerPreview();
}

function wireEvents() {
  // Category chips
  document.getElementById("chips").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-chip]");
    if (!chip) return;
    state.chip = chip.dataset.chip;
    state.weeksShown = WEEKS_PER_PAGE;
    state.flatShown = FLAT_PAGE_SIZE;
    renderAll();
  });

  // Search input + clear button + auto-relevance sorting
  let timer;
  const searchEl = document.getElementById("search");
  const clearBtn = document.getElementById("search-clear");
  const applySearchChange = (val) => {
    const hadQuery = Boolean(state.query.trim());
    const hasQuery = Boolean(val.trim());
    state.query = val;
    if (!hadQuery && hasQuery && state.sort === "newest") {
      state.sortBeforeSearch = state.sort;
      state.sort = "relevance";
      document.getElementById("sort-by").value = "relevance";
    } else if (hadQuery && !hasQuery && state.sort === "relevance") {
      state.sort = state.sortBeforeSearch || "newest";
      document.getElementById("sort-by").value = state.sort;
      state.semanticScores = null;
    }
    state.weeksShown = WEEKS_PER_PAGE;
    state.flatShown = FLAT_PAGE_SIZE;
    renderAll();
    if (state.semanticEnabled && hasQuery) refreshSemanticScores();
  };
  searchEl.addEventListener("input", (e) => {
    clearBtn.hidden = !e.target.value;
    clearTimeout(timer);
    timer = setTimeout(() => applySearchChange(e.target.value), 180);
  });
  clearBtn.addEventListener("click", () => {
    searchEl.value = "";
    clearBtn.hidden = true;
    applySearchChange("");
    searchEl.focus();
  });

  // Semantic AI hybrid toggle
  document.getElementById("semantic-toggle").addEventListener("click", (e) => {
    state.semanticEnabled = !state.semanticEnabled;
    e.currentTarget.setAttribute("aria-pressed", String(state.semanticEnabled));
    if (state.semanticEnabled) {
      loadEmbeddingsIndex();
      showToast("Hybrid semantic search enabled (bge-small-en-v1.5)");
      if (state.query.trim()) refreshSemanticScores();
    } else {
      state.semanticScores = null;
      e.currentTarget.textContent = "✦ Semantic AI";
      renderAll();
    }
  });

  // Facet dropdowns & toggles
  document.getElementById("filter-ic").addEventListener("change", (e) => {
    state.ic = e.target.value;
    state.flatShown = FLAT_PAGE_SIZE;
    renderAll();
  });
  document.getElementById("filter-code").addEventListener("change", (e) => {
    state.code = e.target.value;
    state.flatShown = FLAT_PAGE_SIZE;
    renderAll();
  });
  document.getElementById("sort-by").addEventListener("change", (e) => {
    state.sort = e.target.value;
    state.flatShown = FLAT_PAGE_SIZE;
    renderAll();
  });
  document.getElementById("filter-open").addEventListener("click", () => {
    state.openOnly = !state.openOnly;
    document.getElementById("filter-open").setAttribute("aria-pressed", String(state.openOnly));
    state.flatShown = FLAT_PAGE_SIZE;
    renderAll();
  });

  // Active facet tag removal
  document.getElementById("active-filters").addEventListener("click", (e) => {
    const clearFacet = e.target.closest("[data-clear-facet]");
    if (clearFacet) {
      const k = clearFacet.dataset.clearFacet;
      if (k === "openOnly") state.openOnly = false;
      else state[k] = "";
      populateSelects();
      renderAll();
      return;
    }
    if (e.target.closest("[data-clear-all]")) {
      state.query = "";
      state.ic = "";
      state.code = "";
      state.topic = "";
      state.openOnly = false;
      populateSelects();
      renderAll();
    }
  });

  // Load more button
  document.getElementById("load-more-btn").addEventListener("click", () => {
    state.weeksShown += WEEKS_PER_PAGE;
    state.flatShown += FLAT_PAGE_SIZE;
    renderFeed();
  });

  // Saved bar exports
  document.getElementById("export-ics").addEventListener("click", () => {
    const saved = visibleItems();
    const ics = buildIcs(saved, state.todayIso);
    downloadText("grant-radar-deadlines.ics", ics, "text/calendar;charset=utf-8");
    showToast("Downloaded calendar file (.ics)");
  });
  document.getElementById("export-csv").addEventListener("click", () => {
    const saved = visibleItems();
    downloadText("grant-radar-saved.csv", buildSavedCsv(saved, state.todayIso), "text/csv;charset=utf-8");
    showToast("Downloaded saved notices (CSV)");
  });
  document.getElementById("copy-md").addEventListener("click", async () => {
    const md = buildSavedMarkdown(visibleItems(), state.todayIso);
    try {
      await navigator.clipboard.writeText(md);
      showToast("Copied Markdown list to clipboard");
    } catch {
      downloadText("grant-radar-saved.md", md, "text/markdown;charset=utf-8");
      showToast("Downloaded Markdown list");
    }
  });
  document.getElementById("clear-saved").addEventListener("click", () => {
    state.savedSet.clear();
    save(SAVED_KEY, []);
    showToast("Cleared saved shortlist");
    renderAll();
  });

  // Feed card interactions (save, expand, copy ID, .ics, clickable facet pills)
  document.getElementById("feed").addEventListener("click", async (e) => {
    const saveBtn = e.target.closest("[data-save]");
    if (saveBtn) {
      const id = saveBtn.dataset.save;
      const adding = !state.savedSet.has(id);
      adding ? state.savedSet.add(id) : state.savedSet.delete(id);
      save(SAVED_KEY, [...state.savedSet]);
      showToast(adding ? `Saved ${id}` : `Removed ${id} from saved`);
      renderAll();
      return;
    }
    const expandBtn = e.target.closest("[data-expand]");
    if (expandBtn) {
      const id = expandBtn.dataset.expand;
      state.expanded.has(id) ? state.expanded.delete(id) : state.expanded.add(id);
      renderFeed();
      return;
    }
    const simBtn = e.target.closest("[data-similar]");
    if (simBtn) {
      const id = simBtn.dataset.similar;
      state.similarExpanded.has(id) ? state.similarExpanded.delete(id) : state.similarExpanded.add(id);
      renderFeed();
      return;
    }
    const showTopicsBtn = e.target.closest("[data-show-topics]");
    if (showTopicsBtn) {
      state.topicsExpanded.add(showTopicsBtn.dataset.showTopics);
      renderFeed();
      return;
    }
    const copyBtn = e.target.closest("[data-copy-id]");
    if (copyBtn) {
      const id = copyBtn.dataset.copyId;
      try {
        await navigator.clipboard.writeText(id);
        showToast(`Copied ${id}`);
      } catch {
        showToast(id);
      }
      return;
    }
    const icsBtn = e.target.closest("[data-ics]");
    if (icsBtn) {
      const item = state.byId.get(icsBtn.dataset.ics);
      if (item) {
        downloadText(`${item.notice_id}.ics`, buildIcs([item], state.todayIso), "text/calendar;charset=utf-8");
        showToast(`Downloaded ${item.notice_id}.ics`);
      }
      return;
    }
    const icBtn = e.target.closest("[data-filter-ic]");
    if (icBtn) {
      state.ic = state.ic === icBtn.dataset.filterIc ? "" : icBtn.dataset.filterIc;
      populateSelects();
      renderAll();
      return;
    }
    const codeBtn = e.target.closest("[data-filter-code]");
    if (codeBtn) {
      state.code = state.code === codeBtn.dataset.filterCode ? "" : codeBtn.dataset.filterCode;
      populateSelects();
      renderAll();
      return;
    }
    const topicBtn = e.target.closest("[data-filter-topic]");
    if (topicBtn) {
      state.topic = state.topic === topicBtn.dataset.filterTopic ? "" : topicBtn.dataset.filterTopic;
      renderAll();
    }
  });

  // Mobile sidebar collapsible toggle
  document.getElementById("mobile-side-toggle").addEventListener("click", (e) => {
    const side = document.getElementById("side-col");
    const collapsed = side.classList.toggle("side-col--collapsed");
    e.currentTarget.textContent = collapsed ? "Show" : "Hide";
    e.currentTarget.setAttribute("aria-expanded", String(!collapsed));
  });

  // Open profile drawer from any trigger
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-open-profile]")) openProfileDrawer();
  });

  // Drawer interactions
  document.getElementById("drawer-body").addEventListener("click", (e) => {
    if (!draftProfile) return;

    const seg = e.target.closest("[data-min-matches]");
    if (seg) {
      draftProfile.minMatches = Number(seg.dataset.minMatches);
      updateDrawerLists();
      return;
    }
    const icBtn = e.target.closest("[data-toggle-ic]");
    if (icBtn) {
      const code = icBtn.dataset.toggleIc;
      draftProfile.ics = draftProfile.ics.includes(code)
        ? draftProfile.ics.filter((x) => x !== code)
        : [...draftProfile.ics, code];
      updateDrawerLists();
      return;
    }
    const codeBtn = e.target.closest("[data-toggle-code]");
    if (codeBtn) {
      const code = codeBtn.dataset.toggleCode;
      draftProfile.codes = draftProfile.codes.includes(code)
        ? draftProfile.codes.filter((x) => x !== code)
        : [...draftProfile.codes, code];
      updateDrawerLists();
      return;
    }
    const rmKw = e.target.closest("[data-remove-kw]");
    if (rmKw) {
      draftProfile.keywords = draftProfile.keywords.filter((x) => x !== rmKw.dataset.removeKw);
      updateDrawerLists();
      return;
    }
    const addKwBtn = e.target.closest("[data-add-kw]");
    if (addKwBtn) {
      const kw = addKwBtn.dataset.addKw;
      if (!draftProfile.keywords.includes(kw)) draftProfile.keywords.push(kw);
      updateDrawerLists();
    }
  });

  document.getElementById("drawer-close").addEventListener("click", closeProfileDrawer);
  document.getElementById("pf-cancel").addEventListener("click", closeProfileDrawer);
  document.getElementById("profile-drawer").addEventListener("click", (e) => {
    if (e.target.id === "profile-drawer") closeProfileDrawer();
  });
  document.getElementById("pf-save").addEventListener("click", () => {
    if (!draftProfile) return;
    state.profile = { ...draftProfile };
    state.hasCustomProfile = true;
    save(PROFILE_KEY, state.profile);
    closeProfileDrawer();
    showToast("Profile updated");
    renderAll();
  });
  document.getElementById("pf-reset").addEventListener("click", () => {
    localStorage.removeItem(PROFILE_KEY);
    state.profile = loadProfile();
    state.hasCustomProfile = false;
    closeProfileDrawer();
    showToast("Reset to default profile");
    renderAll();
  });

  // Keyboard shortcuts: Esc closes drawer, "/" focuses search
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !document.getElementById("profile-drawer").hidden) {
      closeProfileDrawer();
      return;
    }
    if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) &&
        document.getElementById("profile-drawer").hidden) {
      e.preventDefault();
      searchEl.focus();
    }
  });
}

async function boot() {
  initTheme();
  try {
    const resp = await fetch("notices.json");
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = await resp.json();
    state.items = payload.items || [];
    state.byId = new Map(state.items.map((i) => [i.notice_id, i]));
    state.generatedAt = payload.generated_at || null;
    state.facets = extractFacets(state.items);
    populateSelects();
    wireEvents();
    renderAll();
  } catch (err) {
    document.getElementById("feed").innerHTML =
      `<div class="error-card"><strong>Couldn't load the data file.</strong><br>
       ${esc(err.message)}. Try reloading; if it persists the weekly refresh may have failed —
       <a href="https://github.com/muntasirmasum/grant-radar/actions">check the Actions log</a>.</div>`;
    document.getElementById("page-lead").textContent = "Data unavailable.";
  }
}

boot();
