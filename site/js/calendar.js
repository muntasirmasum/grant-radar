import { initTheme, esc, fmtDate, fmtMoney, downloadText, showToast } from "./ui.js";
import {
  DEFAULT_PROFILE, buildIcs, codesOf, dueInfo, extractFacets,
  groupDeadlines, icOf,
} from "./logic.js";

const PROFILE_KEY = "grant-radar.profile.v2";
const SAVED_KEY = "grant-radar.saved.v1";

function loadJSON(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}

const state = {
  items: [],
  byId: new Map(),
  scope: "all",
  query: "",
  ic: "",
  todayIso: new Date().toISOString().slice(0, 10),
  profile: loadJSON(PROFILE_KEY) || DEFAULT_PROFILE,
  savedSet: new Set(loadJSON(SAVED_KEY) || []),
};

function renderScopeCounts() {
  const counts = {
    all: groupDeadlines(state.items, { scope: "all", query: state.query, ic: state.ic, profile: state.profile, savedSet: state.savedSet, todayIso: state.todayIso })
      .reduce((a, m) => a + m.count, 0),
    foryou: groupDeadlines(state.items, { scope: "foryou", query: state.query, ic: state.ic, profile: state.profile, savedSet: state.savedSet, todayIso: state.todayIso })
      .reduce((a, m) => a + m.count, 0),
    saved: groupDeadlines(state.items, { scope: "saved", query: state.query, ic: state.ic, profile: state.profile, savedSet: state.savedSet, todayIso: state.todayIso })
      .reduce((a, m) => a + m.count, 0),
  };
  const labels = [["all", "All deadlines"], ["foryou", "For you"], ["saved", "♡ Saved"]];
  document.getElementById("cal-chips").innerHTML = labels.map(([id, label]) =>
    `<button class="chip${state.scope === id ? " chip--on" : ""}" type="button" data-scope="${id}">
      ${label} <span class="n">${counts[id]}</span></button>`).join("");
}

function renderCalItem(entry) {
  const { item, due } = entry;
  const org = icOf(item);
  const codes = codesOf(item).map((c) => `<span class="pill pill--code" style="cursor:default;">${esc(c)}</span>`).join("");
  const ceil = item.award_ceiling ? `<span class="ceiling">≤ ${esc(fmtMoney(item.award_ceiling))}</span>` : "";
  const saved = state.savedSet.has(item.notice_id);
  return `<div class="cal-item">
    <div class="cal-item-main">
      <div class="cal-item-title"><a href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.title)}</a></div>
      <div class="cal-item-meta">
        <span>${esc(item.doctype || "Notice")} · ${esc(org)} · ${esc(item.notice_id)}</span>
        <span>· ${esc(due.label)}</span>
        ${codes}${ceil}
      </div>
    </div>
    <div class="cal-item-actions">
      <button class="act-btn${saved ? " saved" : ""}" type="button" data-save="${esc(item.notice_id)}"
        aria-pressed="${saved}" aria-label="${saved ? "Remove from saved" : "Save for later"}">${saved ? "♥ Saved" : "♡ Save"}</button>
      <button class="act-btn" type="button" data-ics="${esc(item.notice_id)}" title="Download .ics reminder">+ .ics</button>
    </div>
  </div>`;
}

function currentFlatItems(months) {
  return months.flatMap((m) => m.dates.flatMap((d) => d.entries.map((e) => e.item)));
}

function render() {
  renderScopeCounts();
  const months = groupDeadlines(state.items, {
    scope: state.scope,
    query: state.query,
    ic: state.ic,
    profile: state.profile,
    savedSet: state.savedSet,
    todayIso: state.todayIso,
  });

  const total = months.reduce((a, m) => a + m.count, 0);
  document.getElementById("cal-summary").textContent =
    `${total} upcoming ${total === 1 ? "deadline" : "deadlines"}`;
  document.getElementById("cal-export-ics").hidden = total === 0;

  if (months.length === 0) {
    const msg = state.scope === "saved"
      ? "No saved opportunities with upcoming deadlines yet."
      : "No upcoming deadlines match this filter.";
    document.getElementById("calendar").innerHTML = `<p class="load-note">${msg}</p>`;
    return;
  }

  document.getElementById("calendar").innerHTML = months.map((m) => `
    <div class="cal-month-head">
      <h2 class="cal-month">${esc(m.label)}</h2>
      <span class="cal-month-count">${m.count} ${m.count === 1 ? "opportunity" : "opportunities"}</span>
    </div>
    ${m.dates.map((d) => {
      const mid = d.days > 30 ? " days--mid" : "";
      const dayText = d.days === 0 ? "TODAY" : `${d.days}`;
      const smallText = d.days === 0 ? "DUE" : "DAYS";
      return `<section class="cal-date-group">
        <div class="cal-date-head">
          <div class="days${mid}">${dayText}<small>${smallText}</small></div>
          <span class="cal-date-label">${esc(fmtDate(d.date))}</span>
          <span class="cal-date-sub">${d.entries.length} ${d.entries.length === 1 ? "opportunity" : "opportunities"}</span>
        </div>
        <div>${d.entries.map(renderCalItem).join("")}</div>
      </section>`;
    }).join("")}
  `).join("");
}

function wireEvents() {
  document.getElementById("cal-chips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-scope]");
    if (!b) return;
    state.scope = b.dataset.scope;
    render();
  });

  let timer;
  const searchEl = document.getElementById("cal-search");
  const clearBtn = document.getElementById("cal-search-clear");
  searchEl.addEventListener("input", (e) => {
    clearBtn.hidden = !e.target.value;
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.query = e.target.value;
      render();
    }, 180);
  });
  clearBtn.addEventListener("click", () => {
    searchEl.value = "";
    clearBtn.hidden = true;
    state.query = "";
    render();
    searchEl.focus();
  });

  document.getElementById("cal-ic").addEventListener("change", (e) => {
    state.ic = e.target.value;
    render();
  });

  document.getElementById("cal-export-ics").addEventListener("click", () => {
    const months = groupDeadlines(state.items, {
      scope: state.scope, query: state.query, ic: state.ic,
      profile: state.profile, savedSet: state.savedSet, todayIso: state.todayIso,
    });
    const list = currentFlatItems(months);
    downloadText(`grant-radar-${state.scope}-deadlines.ics`, buildIcs(list, state.todayIso), "text/calendar;charset=utf-8");
    showToast(`Exported ${list.length} deadlines (.ics)`);
  });

  document.getElementById("calendar").addEventListener("click", (e) => {
    const saveBtn = e.target.closest("[data-save]");
    if (saveBtn) {
      const id = saveBtn.dataset.save;
      const adding = !state.savedSet.has(id);
      adding ? state.savedSet.add(id) : state.savedSet.delete(id);
      localStorage.setItem(SAVED_KEY, JSON.stringify([...state.savedSet]));
      showToast(adding ? `Saved ${id}` : `Removed ${id} from saved`);
      render();
      return;
    }
    const icsBtn = e.target.closest("[data-ics]");
    if (icsBtn) {
      const item = state.byId.get(icsBtn.dataset.ics);
      if (item) {
        downloadText(`${item.notice_id}.ics`, buildIcs([item], state.todayIso), "text/calendar;charset=utf-8");
        showToast(`Downloaded ${item.notice_id}.ics`);
      }
    }
  });
}

async function boot() {
  initTheme();
  try {
    const payload = await (await fetch("notices.json")).json();
    state.items = payload.items || [];
    state.byId = new Map(state.items.map((i) => [i.notice_id, i]));

    const openItems = state.items.filter((i) => dueInfo(i, state.todayIso));
    const facets = extractFacets(openItems);
    document.getElementById("cal-ic").innerHTML = `<option value="">All institutes</option>` +
      facets.ics.map(({ value, count }) => `<option value="${esc(value)}">${esc(value)} (${count})</option>`).join("");

    wireEvents();
    render();
  } catch {
    document.getElementById("calendar").innerHTML =
      `<div class="error-card">Couldn't load the data file.</div>`;
  }
}

boot();
