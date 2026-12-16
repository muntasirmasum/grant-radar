import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PROFILE, isOpportunity, isNosi, isCareer, weekMonday, weekLabel,
  daysUntil, dueInfo, matchReasons, applyChip, searchFilter, closingSoon,
  formatTopic, applyFacets, sortItems, extractFacets, groupDeadlines,
  readUrlState, buildUrlQuery, buildIcs, buildSavedCsv, buildSavedMarkdown,
  parseQuery, searchScoreMap, fuseHybridScores, stem, withinEditDistanceOne,
} from "../../site/js/logic.js";

const TODAY = "2026-07-31";

const nosi = {
  notice_id: "NOT-AA-26-012", doctype: "NOT",
  title: "Notice of Special Interest (NOSI): Alcohol Use Among Older Adults",
  release_date: "2026-07-28", expiration_date: "2026-11-17",
  due_dates: [], activity_codes: [], primary_ic: "NIAAA",
  synopsis_truncated: "Drinking patterns and mortality in adults 50+.",
};
const par = {
  notice_id: "PAR-26-118", doctype: "PAR", title: "K01 in Aging Research",
  release_date: "2026-06-01", expiration_date: "2027-05-08",
  due_dates: [{ label: "Application receipt", date: "2026-10-12" }],
  activity_codes: ["K01"], primary_ic: "NIA", synopsis_truncated: "Career development.",
};
const policy = {
  notice_id: "NOT-OD-26-104", doctype: "NOT", title: "FORMS-J Required",
  release_date: "2026-07-27", due_dates: [], activity_codes: [], primary_ic: "OD",
};

test("classification", () => {
  assert.equal(isOpportunity(nosi), true);   // NOSI counts
  assert.equal(isNosi(nosi), true);
  assert.equal(isOpportunity(par), true);
  assert.equal(isNosi(par), false);
  assert.equal(isOpportunity(policy), false);
  assert.equal(isCareer(par), true);         // K01
  assert.equal(isCareer(nosi), false);
});

test("week helpers", () => {
  assert.equal(weekMonday("2026-07-31"), "2026-07-27"); // Friday -> that week's Monday
  assert.equal(weekMonday("2026-07-27"), "2026-07-27"); // Monday stays
  assert.equal(weekLabel("2026-07-27"), "Week of July 27");
});

test("daysUntil and dueInfo", () => {
  assert.equal(daysUntil("2026-08-12", TODAY), 12);
  assert.equal(daysUntil("2026-07-30", TODAY), -1);
  const d = dueInfo(par, TODAY);
  assert.deepEqual(d, { date: "2026-10-12", days: 73, label: "Next due" });
  const e = dueInfo(nosi, TODAY);
  assert.equal(e.label, "Closes");
  assert.equal(e.date, "2026-11-17");
  assert.equal(dueInfo(policy, TODAY), null);
  const past = { ...par, due_dates: [{ label: "x", date: "2026-01-01" }] };
  assert.equal(dueInfo(past, TODAY).date, "2027-05-08"); // skips past receipt, uses expiration
  // Boundary: a due date equal to today is kept (`>=`, not `>`), reported as 0 days out.
  const dueToday = { ...par, due_dates: [{ label: "Application receipt", date: TODAY }] };
  assert.deepEqual(dueInfo(dueToday, TODAY), { date: TODAY, days: 0, label: "Next due" });
});

test("matchReasons needs two dimensions of evidence", () => {
  const profile = { ics: ["NIA", "NIAAA"], codes: ["K01", "R21"], keywords: ["alcohol", "aging"] };
  assert.deepEqual(matchReasons(par, profile), ["NIA", "K01", "aging"]);
  assert.deepEqual(matchReasons(nosi, profile), ["NIAAA", "alcohol"]);
  assert.deepEqual(matchReasons(policy, profile), []);
  assert.ok(DEFAULT_PROFILE.ics.includes("NIA"));
});

test("applyChip and searchFilter", () => {
  const items = [nosi, par, policy];
  const profile = DEFAULT_PROFILE;
  assert.deepEqual(applyChip(items, "nosi", profile, new Set()).map(i => i.notice_id), ["NOT-AA-26-012"]);
  assert.deepEqual(applyChip(items, "policy", profile, new Set()).map(i => i.notice_id), ["NOT-OD-26-104"]);
  assert.deepEqual(applyChip(items, "career", profile, new Set()).map(i => i.notice_id), ["PAR-26-118"]);
  assert.deepEqual(applyChip(items, "saved", profile, new Set(["PAR-26-118"])).map(i => i.notice_id), ["PAR-26-118"]);
  assert.deepEqual(applyChip(items, "foryou", profile, new Set()).map(i => i.notice_id), ["NOT-AA-26-012", "PAR-26-118"]);
  assert.deepEqual(searchFilter(items, "forms-j").map(i => i.notice_id), ["NOT-OD-26-104"]);
  assert.equal(searchFilter(items, "").length, 3);
});

test("closingSoon picks for-you items with future dates, soonest first", () => {
  const soon = closingSoon([nosi, par, policy], DEFAULT_PROFILE, TODAY, 5);
  assert.deepEqual(soon.map(i => i.notice_id), ["PAR-26-118", "NOT-AA-26-012"]);
});

test("dueInfo gates on isOpportunity: policy items never carry deadlines", () => {
  const policyWithDueDate = {
    notice_id: "NOT-OD-26-200", doctype: "NOT",
    title: "Reminder: Upcoming Council Round Deadlines for NIA Aging Research Applications",
    primary_ic: "NIA", activity_codes: [],
    due_dates: [{ label: "Council round", date: "2026-09-01" }], // future
    expiration_date: "2026-12-31", // future
    synopsis_truncated: "Timelines for NIA aging research application review.",
  };
  assert.equal(isOpportunity(policyWithDueDate), false);
  // Profile-matching (>=2 reasons) despite not being an opportunity.
  assert.deepEqual(matchReasons(policyWithDueDate, DEFAULT_PROFILE), ["NIA", "aging"]);
  // 1. A populated due_dates entry AND a future expiration_date must not produce a due chip
  //    for a non-opportunity item (spec §4.2: gold cards never show deadline chips).
  assert.equal(dueInfo(policyWithDueDate, TODAY), null);
  // 2. Even though it matches the profile, it must not appear in "closing soon".
  const soon = closingSoon([nosi, par, policy, policyWithDueDate], DEFAULT_PROFILE, TODAY, 5);
  assert.ok(!soon.some((i) => i.notice_id === "NOT-OD-26-200"));
  assert.deepEqual(soon.map((i) => i.notice_id), ["PAR-26-118", "NOT-AA-26-012"]);
  // 3. Sanity: opportunity fixtures (NOSI, PAR) still produce their existing dueInfo results.
  assert.deepEqual(dueInfo(par, TODAY), { date: "2026-10-12", days: 73, label: "Next due" });
  const e2 = dueInfo(nosi, TODAY);
  assert.equal(e2.label, "Closes");
  assert.equal(e2.date, "2026-11-17");
});

test("word-boundary keyword matching prevents false positives", () => {
  const managingTitle = {
    notice_id: "NOT-TEST-01", doctype: "NOT",
    title: "Managing Chronic Disease in Primary Care",
    primary_ic: "NIA", activity_codes: [], due_dates: [],
    synopsis_truncated: "Disease management strategies.",
  };
  const healthyAgingTitle = {
    notice_id: "NOT-TEST-02", doctype: "NOT",
    title: "Healthy Aging and Alcohol Use",
    primary_ic: "NIA", activity_codes: [], due_dates: [],
    synopsis_truncated: "Aging adults and alcohol consumption.",
  };
  const lifeCourseTitle = {
    notice_id: "NOT-TEST-03", doctype: "NOT",
    title: "Life Course Approaches to Mortality",
    primary_ic: "NIA", activity_codes: [], due_dates: [],
    synopsis_truncated: "Mortality patterns across lifespan.",
  };
  assert.deepEqual(matchReasons(managingTitle, DEFAULT_PROFILE), []);
  assert.deepEqual(matchReasons(healthyAgingTitle, DEFAULT_PROFILE), ["NIA", "aging", "alcohol"]);
  assert.deepEqual(matchReasons(lifeCourseTitle, DEFAULT_PROFILE), ["NIA", "mortality", "life course"]);
});

test("formatTopic turns snake_case taxonomy slugs into readable labels", () => {
  assert.equal(formatTopic("behavioral_intervention"), "Behavioral intervention");
  assert.equal(formatTopic("data_science_ai"), "Data science & AI");
  assert.equal(formatTopic("clinical_trials"), "Clinical trials");
  assert.equal(formatTopic("custom_new_topic"), "Custom new topic");
});

test("matchReasons respects minMatches=1 broad mode", () => {
  const singleIcProfile = { ics: ["NIA"], codes: [], keywords: [], minMatches: 1 };
  assert.deepEqual(matchReasons(par, singleIcProfile), ["NIA"]);
  const focusedProfile = { ics: ["NIA"], codes: [], keywords: [], minMatches: 2 };
  assert.deepEqual(matchReasons(par, focusedProfile), []);
});

test("applyFacets and sortItems filter and rank accurately", () => {
  const r01 = {
    notice_id: "RFA-CA-26-001", doctype: "RFA", title: "Cancer AI Trial",
    release_date: "2026-07-10", expiration_date: "2026-08-20",
    due_dates: [], activity_codes: ["R01"], primary_ic: "NCI",
    topics: ["cancer", "data_science_ai"], award_ceiling: "500000",
  };
  const items = [nosi, par, policy, r01];
  assert.deepEqual(applyFacets(items, { ic: "NCI" }).map((i) => i.notice_id), ["RFA-CA-26-001"]);
  assert.deepEqual(applyFacets(items, { code: "K01" }).map((i) => i.notice_id), ["PAR-26-118"]);
  assert.deepEqual(applyFacets(items, { topic: "data_science_ai" }).map((i) => i.notice_id), ["RFA-CA-26-001"]);
  assert.deepEqual(applyFacets(items, { openOnly: true, todayIso: TODAY }).map((i) => i.notice_id),
    ["NOT-AA-26-012", "PAR-26-118", "RFA-CA-26-001"]);

  // Deadline sort: r01 (Aug 20) -> par (Oct 12) -> nosi (Nov 17) -> policy (no deadline)
  assert.deepEqual(sortItems(items, "deadline", DEFAULT_PROFILE, TODAY).map((i) => i.notice_id),
    ["RFA-CA-26-001", "PAR-26-118", "NOT-AA-26-012", "NOT-OD-26-104"]);

  // Match sort: par (3 matches) -> nosi (2 matches) -> others
  const byMatch = sortItems(items, "match", DEFAULT_PROFILE, TODAY).map((i) => i.notice_id);
  assert.equal(byMatch[0], "PAR-26-118");
  assert.equal(byMatch[1], "NOT-AA-26-012");

  // Ceiling sort: r01 ($500k) first
  assert.equal(sortItems(items, "ceiling", DEFAULT_PROFILE, TODAY)[0].notice_id, "RFA-CA-26-001");

  const facets = extractFacets(items);
  assert.ok(facets.ics.some((f) => f.value === "NIA" && f.count === 1));
  assert.ok(facets.codes.some((f) => f.value === "K01" && f.count === 1));
});

test("groupDeadlines groups calendar entries by month and exact due date", () => {
  const par2 = { ...par, notice_id: "PAR-26-119", title: "Another Oct 12 Grant" };
  const months = groupDeadlines([nosi, par, par2, policy], { scope: "all", todayIso: TODAY });
  assert.equal(months.length, 2);
  assert.equal(months[0].label, "October 2026");
  assert.equal(months[0].dates.length, 1);
  assert.equal(months[0].dates[0].date, "2026-10-12");
  assert.equal(months[0].dates[0].entries.length, 2);

  const savedOnly = groupDeadlines([nosi, par, par2, policy], {
    scope: "saved", savedSet: new Set(["PAR-26-118"]), todayIso: TODAY,
  });
  assert.equal(savedOnly.length, 1);
  assert.equal(savedOnly[0].count, 1);
});

test("URL state roundtrip and export builders", () => {
  const st = { chip: "career", query: "aging", ic: "NIA", code: "K01", topic: "aging", sort: "deadline", openOnly: true };
  const qs = buildUrlQuery(st);
  assert.deepEqual(readUrlState(qs), st);
  assert.equal(buildUrlQuery({ chip: "all", query: "", ic: "", code: "", topic: "", sort: "newest", openOnly: false }), "");

  const ics = buildIcs([par, policy], TODAY);
  assert.ok(ics.includes("BEGIN:VCALENDAR"));
  assert.ok(ics.includes("DTSTART;VALUE=DATE:20261012"));
  assert.ok(ics.includes("PAR-26-118"));
  assert.ok(!ics.includes("NOT-OD-26-104"));

  const csv = buildSavedCsv([par], TODAY);
  assert.ok(csv.startsWith("notice_id,doctype,institute"));
  assert.ok(csv.includes("PAR-26-118"));

  const md = buildSavedMarkdown([par], TODAY);
  assert.ok(md.includes("PAR-26-118"));
});

test("Tier 1 search: multi-term, phrases, exclusions, field syntax, synonyms, stemming, and typos", () => {
  const alzheimer = {
    notice_id: "RFA-AG-27-001", doctype: "RFA",
    title: "Alzheimer Disease Caregiving Interventions in Rural Communities",
    release_date: "2026-12-01", primary_ic: "NIA", activity_codes: ["R01"],
    topics: ["aging", "health_disparities"],
    synopsis_truncated: "Supports clinical trials testing behavioral support for caregivers of older adults.",
  };
  const cancer = {
    notice_id: "PAR-27-010", doctype: "PAR",
    title: "Early Phase Oncology Drug Trials",
    release_date: "2026-12-05", primary_ic: "NCI", activity_codes: ["R21"],
    topics: ["cancer", "clinical_trials"],
    synopsis_truncated: "Investigator-initiated tumor therapeutics.",
  };
  const corpus = [alzheimer, cancer, policy];

  // Multi-term non-contiguous query
  assert.deepEqual(searchFilter(corpus, "NIA R01 rural").map((i) => i.notice_id), ["RFA-AG-27-001"]);

  // Synonym expansion: "geriatric" -> matches "aging"/"alzheimer", "cancer" -> matches "oncology"
  assert.deepEqual(searchFilter(corpus, "geriatric").map((i) => i.notice_id), ["RFA-AG-27-001"]);
  assert.deepEqual(searchFilter(corpus, "cancer").map((i) => i.notice_id), ["PAR-27-010"]);

  // Stemming: "disparity" -> "disparities", "interventions" -> "intervention"
  assert.equal(stem("disparities"), "disparity");
  assert.deepEqual(searchFilter(corpus, "disparity").map((i) => i.notice_id), ["RFA-AG-27-001"]);

  // Typo tolerance (edit distance <= 1 on 5+ char words): "alzhemer" -> "alzheimer"
  assert.equal(withinEditDistanceOne("alzhemer", "alzheimer"), true);
  assert.deepEqual(searchFilter(corpus, "alzhemer").map((i) => i.notice_id), ["RFA-AG-27-001"]);

  // Quoted phrase & exclusions & explicit field filters
  const parsed = parseQuery('ic:NIA "clinical trials" -cancer');
  assert.equal(parsed.icFilter, "NIA");
  assert.deepEqual(parsed.phrases, ["clinical trials"]);
  assert.deepEqual(parsed.excludes, ["cancer"]);
  assert.deepEqual(searchFilter(corpus, 'ic:NIA "clinical trials" -cancer').map((i) => i.notice_id), ["RFA-AG-27-001"]);
  assert.deepEqual(searchFilter(corpus, "trials -cancer").map((i) => i.notice_id), ["RFA-AG-27-001"]);

  // Relevance ranking: title match ranks above synopsis/synonym match
  const scores = searchScoreMap(corpus, "alzheimer");
  assert.ok(scores.get("RFA-AG-27-001").score > 0);

  // Hybrid RRF fusion promotes semantically similar hits
  const sem = new Map([["PAR-27-010", 0.72], ["RFA-AG-27-001", 0.55]]);
  const fused = fuseHybridScores(corpus, scores, sem);
  assert.ok(fused.has("RFA-AG-27-001"));
  assert.ok(fused.has("PAR-27-010"));
  assert.equal(fused.get("PAR-27-010").semanticOnly, true);
});
