// Pure data logic. No DOM access: everything here is node-testable.
import { searchScoreMap, fuseHybridScores } from "./search.js";

export { parseQuery, searchScoreMap, fuseHybridScores, stem, synonymsFor, withinEditDistanceOne } from "./search.js";

export const DEFAULT_PROFILE = {
  ics: ["NIA", "NIAAA", "NICHD", "NIMHD"],
  codes: ["K01", "K99", "R03", "R21", "R01"],
  keywords: ["aging", "alcohol", "mortality", "demography", "life course",
    "disparities", "epidemiology"],
  minMatches: 2,
};

export const INSTITUTE_NAMES = {
  CSR: "Center for Scientific Review",
  FIC: "Fogarty International Center",
  NCATS: "Translational Sciences",
  NCCIH: "Complementary & Integrative Health",
  NCI: "National Cancer Institute",
  NEI: "National Eye Institute",
  NHGRI: "Human Genome Research",
  NHLBI: "Heart, Lung, and Blood",
  NIA: "National Institute on Aging",
  NIAAA: "Alcohol Abuse & Alcoholism",
  NIAID: "Allergy & Infectious Diseases",
  NIAMS: "Arthritis, Musculoskeletal & Skin",
  NIBIB: "Biomedical Imaging & Bioengineering",
  NICHD: "Child Health & Human Development",
  NIDA: "National Institute on Drug Abuse",
  NIDCD: "Deafness & Communication Disorders",
  NIDCR: "Dental & Craniofacial Research",
  NIDDK: "Diabetes, Digestive & Kidney",
  NIEHS: "Environmental Health Sciences",
  NIGMS: "General Medical Sciences",
  NIH: "National Institutes of Health",
  NIMH: "National Institute of Mental Health",
  NIMHD: "Minority Health & Health Disparities",
  NINDS: "Neurological Disorders & Stroke",
  NINR: "National Institute of Nursing Research",
  NLM: "National Library of Medicine",
  OD: "Office of the Director",
};

const TOPIC_LABELS = {
  aging: "Aging",
  behavioral_intervention: "Behavioral intervention",
  cancer: "Cancer",
  cardiovascular: "Cardiovascular",
  clinical_trials: "Clinical trials",
  data_science_ai: "Data science & AI",
  epidemiology: "Epidemiology",
  health_disparities: "Health disparities",
  implementation_science: "Implementation science",
  infectious_disease: "Infectious disease",
  infrastructure: "Infrastructure",
  maternal_child_health: "Maternal & child health",
  mental_health: "Mental health",
  methods_and_statistics: "Methods & statistics",
  substance_use: "Substance use",
  training_and_career: "Training & career",
};

const OPP_DOCTYPES = new Set(["RFA", "PA", "PAR", "PAS"]);

export function formatTopic(slug) {
  if (!slug) return "";
  if (TOPIC_LABELS[slug]) return TOPIC_LABELS[slug];
  const words = String(slug).replace(/_/g, " ").trim().split(/\s+/);
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

export function isNosi(item) {
  return (item.title || "").startsWith("Notice of Special Interest");
}

export function isOpportunity(item) {
  return OPP_DOCTYPES.has(item.doctype) || isNosi(item);
}

export function codesOf(item) {
  const codes = item.activity_codes?.length ? item.activity_codes : (item.mechanisms || []);
  return codes || [];
}

export function icOf(item) {
  return item.primary_ic || (item.issuing_orgs || [])[0] || "NIH";
}

export function isCareer(item) {
  return codesOf(item).some((c) => /^[KF]/.test(c));
}

const DAY = 86400000;

export function weekMonday(iso) {
  const d = new Date(iso + "T00:00:00Z");
  const shift = (d.getUTCDay() + 6) % 7; // Mon=0 ... Sun=6
  return new Date(d.getTime() - shift * DAY).toISOString().slice(0, 10);
}

const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

export function weekLabel(mondayIso) {
  const [, m, d] = mondayIso.split("-").map(Number);
  return `Week of ${MONTHS[m - 1]} ${d}`;
}

export function daysUntil(iso, todayIso) {
  return Math.round((Date.parse(iso + "T00:00:00Z") - Date.parse(todayIso + "T00:00:00Z")) / DAY);
}

export function dueInfo(item, todayIso) {
  if (!isOpportunity(item)) return null;
  for (const d of item.due_dates || []) {
    if (d.date >= todayIso) {
      return { date: d.date, days: daysUntil(d.date, todayIso), label: "Next due" };
    }
  }
  const exp = item.expiration_date;
  if (exp && exp >= todayIso) {
    return { date: exp, days: daysUntil(exp, todayIso), label: "Closes" };
  }
  return null;
}

function haystack(item) {
  return [
    item.title,
    item.synopsis_truncated,
    item.purpose_tldr,
    item.eligibility_tldr,
    (item.topics || []).join(" "),
    (item.topics || []).map(formatTopic).join(" "),
    item.primary_ic,
    (item.issuing_orgs || []).join(" "),
    codesOf(item).join(" "),
  ].filter(Boolean).join(" ").toLowerCase();
}

export function matchReasons(item, profile) {
  if (!profile) return [];
  const reasons = [];
  const ics = new Set([item.primary_ic, item.parent_ic].filter(Boolean));
  for (const ic of profile.ics || []) if (ics.has(ic)) reasons.push(ic);
  const codes = new Set(codesOf(item));
  for (const c of profile.codes || []) if (codes.has(c)) reasons.push(c);
  const hay = [
    item.title,
    item.synopsis_truncated,
    item.purpose_tldr,
    (item.topics || []).join(" "),
  ].filter(Boolean).join(" ").toLowerCase();
  const kwPattern = (kw) => new RegExp("\\b" + kw.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b");
  for (const kw of profile.keywords || []) if (kwPattern(kw).test(hay)) reasons.push(kw);
  const threshold = profile.minMatches === 1 ? 1 : 2;
  return reasons.length >= threshold ? reasons : [];
}

export function applyChip(items, chip, profile, savedSet) {
  switch (chip) {
    case "foryou": return items.filter((i) => matchReasons(i, profile).length > 0);
    case "opps": return items.filter((i) => isOpportunity(i) && !isNosi(i));
    case "nosi": return items.filter(isNosi);
    case "career": return items.filter(isCareer);
    case "policy": return items.filter((i) => !isOpportunity(i));
    case "saved": return items.filter((i) => savedSet.has(i.notice_id));
    default: return items;
  }
}

export function chipCounts(items, profile, savedSet) {
  const chips = ["all", "foryou", "opps", "nosi", "career", "policy", "saved"];
  return Object.fromEntries(chips.map((c) => [c, applyChip(items, c, profile, savedSet).length]));
}

export function searchFilter(items, query, semanticScores = null) {
  const q = (query || "").trim();
  if (!q) return items;
  const lex = searchScoreMap(items, q);
  if (semanticScores && semanticScores.size > 0) {
    const fused = fuseHybridScores(items, lex, semanticScores);
    return items.filter((i) => fused.has(i.notice_id));
  }
  if (!lex) return items;
  return items.filter((i) => lex.has(i.notice_id));
}

export function applyFacets(items, { query = "", ic = "", code = "", topic = "", openOnly = false, todayIso = "", semanticScores = null } = {}) {
  let out = searchFilter(items, query, semanticScores);
  if (ic) {
    const target = ic.toUpperCase();
    out = out.filter((i) => (i.primary_ic || "").toUpperCase() === target || (i.parent_ic || "").toUpperCase() === target);
  }
  if (code) {
    const target = code.toUpperCase();
    out = out.filter((i) => codesOf(i).some((c) => c.toUpperCase() === target));
  }
  if (topic) {
    out = out.filter((i) => (i.topics || []).includes(topic));
  }
  if (openOnly && todayIso) {
    out = out.filter((i) => dueInfo(i, todayIso) !== null);
  }
  return out;
}

export function sortItems(items, sortBy, profile, todayIso, scoreMap = null) {
  const copy = [...items];
  if (sortBy === "relevance" && scoreMap) {
    return copy.sort((a, b) => {
      const sa = scoreMap.get(a.notice_id)?.score || 0;
      const sb = scoreMap.get(b.notice_id)?.score || 0;
      if (sb !== sa) return sb - sa;
      return (b.release_date || "").localeCompare(a.release_date || "");
    });
  }
  if (sortBy === "deadline") {
    return copy.sort((a, b) => {
      const da = dueInfo(a, todayIso);
      const db = dueInfo(b, todayIso);
      if (da && db) return da.days - db.days || (b.release_date || "").localeCompare(a.release_date || "");
      if (da) return -1;
      if (db) return 1;
      return (b.release_date || "").localeCompare(a.release_date || "");
    });
  }
  if (sortBy === "match") {
    return copy.sort((a, b) => {
      const ma = matchReasons(a, profile).length;
      const mb = matchReasons(b, profile).length;
      if (mb !== ma) return mb - ma;
      const da = dueInfo(a, todayIso);
      const db = dueInfo(b, todayIso);
      if (da && db) return da.days - db.days;
      if (da) return -1;
      if (db) return 1;
      return (b.release_date || "").localeCompare(a.release_date || "");
    });
  }
  if (sortBy === "ceiling") {
    return copy.sort((a, b) => {
      const ca = Number(a.award_ceiling) || 0;
      const cb = Number(b.award_ceiling) || 0;
      if (cb !== ca) return cb - ca;
      return (b.release_date || "").localeCompare(a.release_date || "");
    });
  }
  return copy.sort((a, b) => (b.release_date || "").localeCompare(a.release_date || ""));
}

export function extractFacets(items) {
  const icCounts = new Map();
  const codeCounts = new Map();
  const topicCounts = new Map();
  for (const item of items) {
    if (item.primary_ic) icCounts.set(item.primary_ic, (icCounts.get(item.primary_ic) || 0) + 1);
    for (const c of codesOf(item)) codeCounts.set(c, (codeCounts.get(c) || 0) + 1);
    for (const t of item.topics || []) topicCounts.set(t, (topicCounts.get(t) || 0) + 1);
  }
  const sortEntries = (map) => [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value, count]) => ({ value, count }));
  return {
    ics: sortEntries(icCounts),
    codes: sortEntries(codeCounts),
    topics: sortEntries(topicCounts),
  };
}

export function closingSoon(items, profile, todayIso, n = 5) {
  return items
    .filter((i) => matchReasons(i, profile).length > 0)
    .map((i) => ({ item: i, due: dueInfo(i, todayIso) }))
    .filter((x) => x.due)
    .sort((a, b) => a.due.days - b.due.days)
    .slice(0, n)
    .map((x) => x.item);
}

export function groupDeadlines(items, { scope = "all", query = "", ic = "", profile = DEFAULT_PROFILE, savedSet = new Set(), todayIso = "" } = {}) {
  let base = items;
  if (scope === "foryou") base = base.filter((i) => matchReasons(i, profile).length > 0);
  if (scope === "saved") base = base.filter((i) => savedSet.has(i.notice_id));
  base = applyFacets(base, { query, ic });

  const withDue = base
    .map((item) => ({ item, due: dueInfo(item, todayIso) }))
    .filter((x) => x.due)
    .sort((a, b) => a.due.date.localeCompare(b.due.date) || (a.item.title || "").localeCompare(b.item.title || ""));

  const byMonth = new Map();
  for (const entry of withDue) {
    const ym = entry.due.date.slice(0, 7);
    if (!byMonth.has(ym)) byMonth.set(ym, new Map());
    const dateMap = byMonth.get(ym);
    if (!dateMap.has(entry.due.date)) {
      dateMap.set(entry.due.date, { date: entry.due.date, days: entry.due.days, entries: [] });
    }
    dateMap.get(entry.due.date).entries.push(entry);
  }

  return [...byMonth.entries()].map(([ym, dateMap]) => {
    const [y, m] = ym.split("-").map(Number);
    const dates = [...dateMap.values()];
    const count = dates.reduce((acc, d) => acc + d.entries.length, 0);
    return { ym, label: `${MONTHS[m - 1]} ${y}`, count, dates };
  });
}

export function readUrlState(searchStr) {
  const params = new URLSearchParams(searchStr || "");
  const validChips = new Set(["all", "foryou", "opps", "nosi", "career", "policy", "saved"]);
  const validSorts = new Set(["newest", "relevance", "deadline", "match", "ceiling"]);
  const chip = validChips.has(params.get("chip")) ? params.get("chip") : "all";
  const sort = validSorts.has(params.get("sort")) ? params.get("sort") : "newest";
  return {
    chip,
    query: params.get("q") || "",
    ic: params.get("ic") || "",
    code: params.get("code") || "",
    topic: params.get("topic") || "",
    sort,
    openOnly: params.get("open") === "1",
  };
}

export function buildUrlQuery(st) {
  const params = new URLSearchParams();
  if (st.chip && st.chip !== "all") params.set("chip", st.chip);
  if (st.query && st.query.trim()) params.set("q", st.query.trim());
  if (st.ic) params.set("ic", st.ic);
  if (st.code) params.set("code", st.code);
  if (st.topic) params.set("topic", st.topic);
  if (st.sort && st.sort !== "newest") params.set("sort", st.sort);
  if (st.openOnly) params.set("open", "1");
  const str = params.toString();
  return str ? `?${str}` : "";
}

function icsEscape(str) {
  return String(str ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function addOneDay(iso) {
  return new Date(Date.parse(iso + "T00:00:00Z") + DAY).toISOString().slice(0, 10);
}

export function buildIcs(items, todayIso) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Grant Radar//NIH Funding Deadlines//EN",
    "CALSCALE:GREGORIAN",
  ];
  for (const item of items) {
    const due = dueInfo(item, todayIso);
    if (!due) continue;
    const dtStart = due.date.replace(/-/g, "");
    const dtEnd = addOneDay(due.date).replace(/-/g, "");
    const codes = codesOf(item).join(", ");
    const descParts = [
      `Notice: ${item.notice_id}`,
      `Institute: ${icOf(item)}`,
      codes ? `Activity codes: ${codes}` : "",
      `Type: ${due.label} (${due.date})`,
      item.url ? `Link: ${item.url}` : "",
    ].filter(Boolean);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${item.notice_id}-${dtStart}@grant-radar`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${dtEnd}`,
      `SUMMARY:${icsEscape(`[NIH ${due.label}] ${item.notice_id}: ${item.title}`)}`,
      `DESCRIPTION:${icsEscape(descParts.join("\n"))}`,
      item.url ? `URL:${item.url}` : "",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.filter(Boolean).join("\r\n") + "\r\n";
}

export function buildSavedCsv(items, todayIso) {
  const csvEsc = (v) => {
    const s = String(v ?? "");
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ["notice_id", "doctype", "institute", "activity_codes", "title", "due_date", "due_type", "award_ceiling", "url"];
  const rows = items.map((i) => {
    const due = dueInfo(i, todayIso);
    return [
      i.notice_id,
      i.doctype || "",
      icOf(i),
      codesOf(i).join("; "),
      i.title || "",
      due ? due.date : "",
      due ? due.label : "",
      i.award_ceiling || "",
      i.url || "",
    ].map(csvEsc).join(",");
  });
  return [header.join(","), ...rows].join("\n") + "\n";
}

export function buildSavedMarkdown(items, todayIso) {
  return items.map((i) => {
    const due = dueInfo(i, todayIso);
    const bits = [
      icOf(i),
      codesOf(i).join("/"),
      due ? `${due.label} ${due.date}` : "",
      i.award_ceiling ? `≤ $${Number(i.award_ceiling).toLocaleString("en-US")}` : "",
    ].filter(Boolean);
    return `- **[${i.notice_id}](${i.url})** — ${i.title}${bits.length ? ` (${bits.join(" · ")})` : ""}`;
  }).join("\n");
}
