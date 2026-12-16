import { esc, fmtDate, fmtMoney } from "./ui.js";
import { codesOf, dueInfo, formatTopic, icOf, isOpportunity, matchReasons } from "./logic.js";

function duePill(due) {
  if (!due) return "";
  const hot = due.days <= 30 ? " due--hot" : "";
  const daysHint = due.days <= 60 ? ` · ${due.days}d` : "";
  return `<span class="due${hot}" title="${esc(due.label)} ${esc(fmtDate(due.date))} (${due.days} days)">${esc(due.label)} ${esc(fmtDate(due.date))}${daysHint}</span>`;
}

function ceilingBadge(item) {
  if (!item.award_ceiling) return "";
  const short = fmtMoney(item.award_ceiling);
  if (!short) return "";
  const full = `$${Number(item.award_ceiling).toLocaleString("en-US")}`;
  return `<span class="ceiling" title="Award ceiling: ${esc(full)}">≤ ${esc(short)}</span>`;
}

function metaLine(item, showDate) {
  const kind = item.title?.startsWith("Notice of Special Interest") ? "NOSI"
    : (isOpportunity(item) ? item.doctype : "Policy");
  const org = icOf(item);
  const icBtn = item.primary_ic
    ? `<button class="meta-ic" type="button" data-filter-ic="${esc(item.primary_ic)}" title="Filter by ${esc(item.primary_ic)}">${esc(org)}</button>`
    : `<span>${esc(org)}</span>`;
  const dateHtml = showDate && item.release_date
    ? `<span class="meta-sep">·</span><span class="meta-date">${esc(fmtDate(item.release_date))}</span>`
    : "";
  return `<span>${esc(kind)}</span><span class="meta-sep">·</span>${icBtn}<span class="meta-sep">·</span><span class="meta-id">${esc(item.notice_id)}</span>${dateHtml}`;
}

function hasRichDetail(item) {
  return Boolean(
    item.dos?.length ||
    item.donts?.length ||
    item.key_dates?.length ||
    item.eligibility_tldr ||
    item.strategic_priorities?.length,
  );
}

function detailBlock(item) {
  if (!hasRichDetail(item)) return "";
  const list = (title, cls, entries) => entries?.length
    ? `<div class="${cls}"><h6>${title}</h6><ul>${entries.map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div>`
    : "";
  const elig = item.eligibility_tldr
    ? `<div class="detail-full"><h6>Eligibility</h6><p>${esc(item.eligibility_tldr)}</p></div>`
    : "";
  const dates = item.key_dates?.length
    ? `<div><h6>Key dates</h6><ul>${item.key_dates.map((k) =>
        `<li>${esc(k.label)}: ${esc(fmtDate(k.date))}</li>`).join("")}</ul></div>`
    : "";
  const priorities = item.strategic_priorities?.length
    ? `<div><h6>Strategic priorities</h6><ul>${item.strategic_priorities.map((p) =>
        `<li>${esc(p)}</li>`).join("")}</ul></div>`
    : "";
  return `<div class="detail">${elig}${list("Do", "do", item.dos)}${list("Don't", "dont", item.donts)}${dates}${priorities}</div>`;
}

export function renderCard(item, ctx) {
  const {
    profile, savedSet, todayIso, expanded, topicsExpanded,
    similarExpanded, byId, scoreInfo, showReleaseDate,
  } = ctx;
  const gold = isOpportunity(item) ? "" : " card--gold";
  const syn = item.synopsis_truncated && item.synopsis_truncated.trim().toLowerCase() !== "not available"
    ? item.synopsis_truncated : "";
  const body = item.purpose_tldr
    ? `<p class="tldr"><b>TL;DR</b>${esc(item.purpose_tldr)}</p>`
    : (syn ? `<p class="syn"><b>Synopsis</b>${esc(syn)}</p>` : "");
  const compact = !body ? " card--compact" : "";
  const reasons = matchReasons(item, profile);
  const foryou = reasons.length
    ? `<div class="foryou"><i></i>For you <em>· matches ${esc(reasons.join(" · "))}</em></div>` : "";

  let searchHint = "";
  if (scoreInfo) {
    const hints = [];
    if (scoreInfo.semanticOnly && scoreInfo.semanticScore > 0) {
      hints.push(`✦ Semantic match (${Math.round(scoreInfo.semanticScore * 100)}%)`);
    } else if (scoreInfo.semanticScore >= 0.55) {
      hints.push(`✦ ${Math.round(scoreInfo.semanticScore * 100)}% semantic`);
    }
    if (scoreInfo.synonyms?.length) hints.push(`via synonym: ${scoreInfo.synonyms.slice(0, 2).join(", ")}`);
    if (scoreInfo.fuzzy?.length) hints.push(`fuzzy: ${scoreInfo.fuzzy.slice(0, 2).join(", ")}`);
    if (hints.length) {
      searchHint = `<div class="search-hint">${esc(hints.join(" · "))}</div>`;
    }
  }

  const due = dueInfo(item, todayIso);
  const decisionHtml = (due || item.award_ceiling)
    ? `<div class="decision-badges">${duePill(due)}${ceilingBadge(item)}</div>`
    : "";

  const codes = codesOf(item);
  const codePills = codes.map((c) =>
    `<button class="pill pill--code" type="button" data-filter-code="${esc(c)}" title="Filter by ${esc(c)}">${esc(c)}</button>`).join("");

  const ctVal = item.clinical_trials && item.clinical_trials !== "N/A"
    ? String(item.clinical_trials).replace(/_/g, " ") : "";
  const ctPill = ctVal ? `<span class="pill pill--ct">CT: ${esc(ctVal)}</span>` : "";

  const allTopics = item.topics || [];
  const showAllTopics = topicsExpanded?.has(item.notice_id);
  const visibleTopics = showAllTopics ? allTopics : allTopics.slice(0, 3);
  const hiddenCount = allTopics.length - visibleTopics.length;
  const topicPills = visibleTopics.map((t) =>
    `<button class="pill pill--topic" type="button" data-filter-topic="${esc(t)}" title="Filter by ${esc(formatTopic(t))}">${esc(formatTopic(t))}</button>`).join("");
  const moreTopicsBtn = hiddenCount > 0
    ? `<button class="pill pill--more" type="button" data-show-topics="${esc(item.notice_id)}">+${hiddenCount}</button>`
    : "";

  const tagRow = (codePills || ctPill || topicPills)
    ? `<div class="tag-row">${codePills}${ctPill}${topicPills}${moreTopicsBtn}</div>`
    : "";

  const saved = savedSet.has(item.notice_id);
  const isOpen = expanded.has(item.notice_id);
  const hasDetail = hasRichDetail(item);
  const similarList = (item.similar || []).filter((s) => byId?.has(s.id));
  const isSimilarOpen = similarExpanded?.has(item.notice_id);
  const linkLabel = (item.url || "").includes("grants.nih.gov") ? "NIH ↗" : "Grants.gov ↗";

  const similarBlock = isSimilarOpen && similarList.length
    ? `<div class="similar-box">
        <h6>Semantically similar opportunities</h6>
        ${similarList.map((s) => {
          const other = byId.get(s.id);
          const oDue = dueInfo(other, todayIso);
          const oCode = codesOf(other)[0];
          const meta = [icOf(other), oCode, oDue ? `${oDue.label} ${fmtDate(oDue.date)}` : ""].filter(Boolean).join(" · ");
          return `<div class="similar-row">
            <span class="sim-score">${Math.round(s.score * 100)}%</span>
            <div class="sim-body">
              <a href="${esc(other.url)}" target="_blank" rel="noopener">${esc(other.title)}</a>
              <div class="sim-meta">${esc(other.notice_id)}${meta ? ` · ${esc(meta)}` : ""}</div>
            </div>
          </div>`;
        }).join("")}
      </div>`
    : "";

  const footer = `<div class="card-foot">
    <div class="foot-actions">
      <button class="act-btn${saved ? " saved" : ""}" type="button" data-save="${esc(item.notice_id)}"
        aria-pressed="${saved}" aria-label="${saved ? "Remove from saved" : "Save for later"}">${saved ? "♥ Saved" : "♡ Save"}</button>
      ${hasDetail ? `<button class="act-btn" type="button" data-expand="${esc(item.notice_id)}" aria-expanded="${isOpen}">${isOpen ? "Collapse ▴" : "Details ▾"}</button>` : ""}
      ${similarList.length ? `<button class="act-btn${isSimilarOpen ? " saved" : ""}" type="button" data-similar="${esc(item.notice_id)}" aria-expanded="${isSimilarOpen}">✦ Similar (${similarList.length}) ${isSimilarOpen ? "▴" : "▾"}</button>` : ""}
      <button class="act-btn" type="button" data-copy-id="${esc(item.notice_id)}" title="Copy notice ID">Copy ID</button>
      ${due ? `<button class="act-btn" type="button" data-ics="${esc(item.notice_id)}" title="Download calendar reminder (.ics)">+ .ics</button>` : ""}
    </div>
    <a class="ext-link" href="${esc(item.url)}" target="_blank" rel="noopener">${linkLabel}</a>
  </div>`;

  return `<article class="card${gold}${compact}" data-id="${esc(item.notice_id)}">
    <div class="card-head">
      <div class="meta">${metaLine(item, showReleaseDate)}</div>
      ${decisionHtml}
    </div>
    <h2 class="title"><a href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.title)}</a></h2>
    ${body}${foryou}${searchHint}${tagRow}${isOpen ? detailBlock(item) : ""}${similarBlock}${footer}
  </article>`;
}

export function soonRowInner(item, due) {
  const mid = due.days > 30 ? " days--mid" : "";
  const org = icOf(item);
  const code = codesOf(item)[0];
  const metaBits = [item.doctype || "Notice", org, code, `${due.label.toLowerCase()} ${fmtDate(due.date)}`].filter(Boolean);
  return `<div class="days${mid}">${due.days}<small>DAYS</small></div>
    <div class="soon-body"><div class="soon-title"><a href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.title)}</a></div>
    <div class="soon-meta">${esc(metaBits.join(" · "))}</div></div>`;
}

export function renderSoonRow(item, due) {
  return `<div class="soon-row">${soonRowInner(item, due)}</div>`;
}
