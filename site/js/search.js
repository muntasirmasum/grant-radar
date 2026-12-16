// Tier 1 Search Engine: multi-term query parser, light stemming, NIH/biomedical
// synonym expansion, typo tolerance (edit distance <= 1), and field-weighted BM25 scoring.
// Pure ES module (no DOM) so it runs identically in browser and Node tests.

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in",
  "into", "is", "it", "of", "on", "or", "that", "the", "this", "to", "with",
]);

// Biomedical & NIH funding synonym clusters (aligned with data/taxonomy.json).
export const SYNONYM_GROUPS = [
  ["aging", "ageing", "geriatric", "geriatrics", "gerontology", "elderly", "older adult", "older adults", "alzheimer", "alzheimers", "dementia", "adrd", "lifespan", "longevity", "senescence"],
  ["alcohol", "ethanol", "drinking", "aud", "niaaa", "fasd", "fetal alcohol", "binge"],
  ["substance", "addiction", "opioid", "opioids", "overdose", "drug", "tobacco", "nicotine", "vaping", "cannabis", "stimulant", "nida"],
  ["cancer", "oncology", "tumor", "tumour", "neoplasm", "carcinoma", "malignancy", "nci"],
  ["cardiovascular", "heart", "stroke", "hypertension", "vascular", "atherosclerosis", "nhlbi"],
  ["disparity", "disparities", "equity", "inequity", "underserved", "minority", "rural", "social determinants", "sdoh", "structural racism", "nimhd"],
  ["mental", "psychiatric", "psychiatry", "depression", "anxiety", "suicide", "schizophrenia", "bipolar", "nimh"],
  ["clinical trial", "rct", "randomized", "randomised", "interventional"],
  ["ai", "artificial intelligence", "machine learning", "deep learning", "llm", "data science", "computational", "bioinformatics"],
  ["epidemiology", "epidemiologic", "cohort", "longitudinal", "observational", "population", "demography", "demographic", "mortality", "morbidity"],
  ["implementation", "dissemination", "pragmatic", "health services", "t4"],
  ["maternal", "pediatric", "paediatric", "child", "children", "prenatal", "perinatal", "adolescent", "youth", "nichd"],
  ["infectious", "hiv", "aids", "tuberculosis", "vaccine", "vaccines", "viral", "virus", "bacterial", "pathogen", "niaid"],
  ["training", "career", "mentored", "fellowship", "postdoc", "postdoctoral", "predoctoral", "trainee", "workforce"],
  ["neurology", "neurological", "brain", "neuroscience", "parkinson", "epilepsy", "ninds"],
  ["diabetes", "obesity", "metabolic", "kidney", "renal", "liver", "digestive", "cirrhosis", "niddk"],
  ["genomics", "genetics", "genetic", "genome", "sequencing", "epigenetics", "nhgri"],
  ["behavioral", "behavioural", "psychosocial", "lifestyle", "prevention"],
];

// Lightweight deterministic suffix stemmer for English/biomedical words.
// Keeps short words and NIH codes (r01, k99, nia, hiv) untouched.
export function stem(word) {
  const w = word.toLowerCase().replace(/['’]s$/g, "");
  if (w.length <= 3 || /\d/.test(w)) return w;
  if (w.endsWith("ies") && w.length > 4) return w.slice(0, -3) + "y";
  if (w.endsWith("ing") && w.length > 5) return w.slice(0, -3);
  if (w.endsWith("tion") && w.length > 6) return w.slice(0, -4) + "t";
  if (w.endsWith("ational") && w.length > 8) return w.slice(0, -5);
  if (w.endsWith("ical") && w.length > 6) return w.slice(0, -2);
  if (w.endsWith("ally") && w.length > 6) return w.slice(0, -4);
  if (w.endsWith("ed") && w.length > 4) return w.slice(0, -2);
  if (w.endsWith("es") && w.length > 4 && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is") && w.length > 3) {
    return w.slice(0, -1);
  }
  return w;
}

export function tokenize(text) {
  if (!text) return [];
  return String(text)
    .toLowerCase()
    .replace(/['’]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// Precompute stem -> synonym terms lookup table.
const SYNONYM_MAP = new Map();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    const key = term.includes(" ") ? term : stem(term);
    if (!SYNONYM_MAP.has(key)) SYNONYM_MAP.set(key, new Set());
    const set = SYNONYM_MAP.get(key);
    for (const peer of group) {
      if (peer !== term) set.add(peer);
    }
  }
}

export function synonymsFor(term) {
  const norm = term.toLowerCase().trim();
  const s = norm.includes(" ") ? norm : stem(norm);
  const res = new Set();
  for (const cand of [norm, s]) {
    const found = SYNONYM_MAP.get(cand);
    if (found) for (const peer of found) res.add(peer);
  }
  return [...res];
}

// Fast bounded Damerau-Levenshtein check (returns true iff edit distance <= 1).
export function withinEditDistanceOne(a, b) {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let diff = 0;
    for (let i = 0; i < la; i++) {
      if (a[i] !== b[i]) {
        // Check adjacent transposition
        if (i + 1 < la && a[i] === b[i + 1] && a[i + 1] === b[i]) {
          i++;
          diff++;
        } else {
          diff++;
        }
        if (diff > 1) return false;
      }
    }
    return diff === 1;
  }
  // Length differs by 1: single insertion/deletion
  const [shorter, longer] = la < lb ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
    } else if (!skipped) {
      skipped = true;
      j++;
    } else {
      return false;
    }
  }
  return true;
}

/**
 * Parse search query into structured terms, quoted phrases, exclusions, and field filters.
 * Supports:
 *   nia r01 aging          -> positive terms ["nia", "r01", "aging"]
 *   "clinical trial"       -> exact phrase
 *   -cancer -"phase 1"     -> exclusions
 *   ic:nia code:r01        -> explicit field filters
 */
export function parseQuery(raw) {
  const input = (raw || "").trim();
  if (!input) return { terms: [], phrases: [], excludes: [], icFilter: "", codeFilter: "" };

  const terms = [];
  const phrases = [];
  const excludes = [];
  let icFilter = "";
  let codeFilter = "";

  const tokenRe = /(-?)"([^"]+)"|(\S+)/g;
  let m;
  while ((m = tokenRe.exec(input)) !== null) {
    if (m[2] !== undefined) {
      const phrase = m[2].trim().toLowerCase();
      if (!phrase) continue;
      if (m[1] === "-") excludes.push(phrase);
      else phrases.push(phrase);
      continue;
    }
    const rawTok = m[3];
    if (!rawTok) continue;
    const neg = rawTok.startsWith("-") && rawTok.length > 1;
    const body = (neg ? rawTok.slice(1) : rawTok).toLowerCase();

    if (!neg && body.startsWith("ic:") && body.length > 3) {
      icFilter = body.slice(3).toUpperCase();
      continue;
    }
    if (!neg && (body.startsWith("code:") || body.startsWith("ac:"))) {
      const val = body.split(":")[1];
      if (val) codeFilter = val.toUpperCase();
      continue;
    }

    if (neg) {
      excludes.push(body);
    } else if (!STOP_WORDS.has(body) || input.split(/\s+/).length === 1) {
      terms.push(body);
    }
  }
  return { terms, phrases, excludes, icFilter, codeFilter };
}

function buildDoc(item) {
  const codes = item.activity_codes?.length ? item.activity_codes : (item.mechanisms || []);
  const topics = (item.topics || []).map((t) => t.replace(/_/g, " "));
  const fields = {
    id: (item.notice_id || "").toLowerCase(),
    ic: [item.primary_ic, item.parent_ic, ...(item.issuing_orgs || [])].filter(Boolean).join(" ").toLowerCase(),
    codes: codes.join(" ").toLowerCase(),
    title: (item.title || "").toLowerCase(),
    topics: topics.join(" ").toLowerCase(),
    tldr: (item.purpose_tldr || "").toLowerCase(),
    synopsis: [item.synopsis_truncated, item.eligibility_tldr].filter(Boolean).join(" ").toLowerCase(),
  };

  const fullText = Object.values(fields).filter(Boolean).join(" ");
  const fieldTokens = {};
  const fieldStems = {};
  const allStems = new Set();

  for (const [k, text] of Object.entries(fields)) {
    const toks = tokenize(text);
    fieldTokens[k] = new Set(toks);
    const st = new Set(toks.map(stem));
    fieldStems[k] = st;
    for (const s of st) allStems.add(s);
  }

  return { item, fields, fullText, fieldTokens, fieldStems, allStems };
}

const FIELD_WEIGHTS = {
  id: 18,
  codes: 12,
  ic: 11,
  title: 10,
  topics: 6.5,
  tldr: 5,
  synopsis: 3,
};

function matchTermOnDoc(doc, term, idf) {
  const tStem = stem(term);
  let score = 0;
  let matchKind = null;
  let matchedVia = null;

  // 1. Direct Notice ID or hyphenated token match (e.g. "rfa-ai-28-007", "forms-j", "covid-19")
  if (doc.fields.id.includes(term)) {
    score += FIELD_WEIGHTS.id * (doc.fields.id === term ? 1.5 : 1.0);
    matchKind = "exact";
  } else if (term.includes("-")) {
    if (doc.fields.title.includes(term)) {
      score += FIELD_WEIGHTS.title * 1.15 * idf;
      matchKind = "exact";
    } else if (doc.fullText.includes(term)) {
      score += FIELD_WEIGHTS.tldr * idf;
      matchKind = "exact";
    }
  }

  // 2. Exact / stem / prefix match across weighted fields
  for (const [field, weight] of Object.entries(FIELD_WEIGHTS)) {
    if (field === "id") continue;
    if (doc.fieldTokens[field].has(term)) {
      score += weight * idf;
      matchKind = "exact";
    } else if (doc.fieldStems[field].has(tStem)) {
      score += weight * 0.88 * idf;
      if (!matchKind) matchKind = "stem";
    } else if (term.length >= 4) {
      // Prefix check on tokens (e.g. "epidem" -> "epidemiology")
      for (const tok of doc.fieldTokens[field]) {
        if (tok.startsWith(term)) {
          score += weight * 0.72 * idf;
          if (!matchKind) matchKind = "prefix";
          break;
        }
      }
    }
  }

  if (score > 0) return { score, matchKind, matchedVia };

  // 3. Synonym expansion match (e.g., "geriatric" matches "aging" / "alzheimer")
  const syns = synonymsFor(term);
  for (const syn of syns) {
    if (syn.includes(" ")) {
      if (doc.fields.title.includes(syn)) {
        return { score: FIELD_WEIGHTS.title * 0.55 * idf, matchKind: "synonym", matchedVia: syn };
      }
      if (doc.fullText.includes(syn)) {
        return { score: FIELD_WEIGHTS.synopsis * 0.65 * idf, matchKind: "synonym", matchedVia: syn };
      }
    } else {
      const sStem = stem(syn);
      if (doc.fieldTokens.ic.has(syn) || doc.fieldStems.title.has(sStem)) {
        return { score: FIELD_WEIGHTS.title * 0.5 * idf, matchKind: "synonym", matchedVia: syn };
      }
      if (doc.allStems.has(sStem)) {
        return { score: FIELD_WEIGHTS.tldr * 0.5 * idf, matchKind: "synonym", matchedVia: syn };
      }
    }
  }

  // 4. Fuzzy typo tolerance (edit distance <= 1 for words >= 5 chars, non-numeric)
  if (term.length >= 5 && !/\d/.test(term)) {
    for (const field of ["title", "topics", "tldr", "synopsis"]) {
      for (const tok of doc.fieldTokens[field]) {
        if (tok.length >= 4 && withinEditDistanceOne(term, tok)) {
          return { score: FIELD_WEIGHTS[field] * 0.45 * idf, matchKind: "fuzzy", matchedVia: tok };
        }
      }
    }
  }

  return { score: 0, matchKind: null, matchedVia: null };
}

/**
 * Build a reusable in-memory index over `items` (cached by array reference).
 */
let cachedItemsRef = null;
let cachedIndex = null;

function getIndex(items) {
  if (cachedItemsRef === items && cachedIndex) return cachedIndex;
  const docs = items.map(buildDoc);
  const df = new Map();
  for (const doc of docs) {
    for (const s of doc.allStems) {
      df.set(s, (df.get(s) || 0) + 1);
    }
  }
  cachedItemsRef = items;
  cachedIndex = { docs, df, n: Math.max(docs.length, 1) };
  return cachedIndex;
}

/**
 * Search and score notices with Tier 1 BM25 + synonyms + stemming + fuzzy matching.
 * Returns Map<notice_id, { score: number, synonyms: string[], fuzzy: string[] }>.
 */
export function searchScoreMap(items, query) {
  const parsed = parseQuery(query);
  const hasAny = parsed.terms.length || parsed.phrases.length || parsed.excludes.length ||
    parsed.icFilter || parsed.codeFilter;
  if (!hasAny) return null;

  const { docs, df, n } = getIndex(items);
  const idfFor = (term) => {
    const freq = df.get(stem(term)) || 0;
    return Math.log(1 + (n - freq + 0.5) / (freq + 0.5));
  };

  const results = new Map();

  for (const doc of docs) {
    // Explicit field filters
    if (parsed.icFilter) {
      const pIc = (doc.item.primary_ic || "").toUpperCase();
      const parIc = (doc.item.parent_ic || "").toUpperCase();
      if (pIc !== parsed.icFilter && parIc !== parsed.icFilter) continue;
    }
    if (parsed.codeFilter) {
      const codes = (doc.item.activity_codes?.length ? doc.item.activity_codes : (doc.item.mechanisms || []))
        .map((c) => c.toUpperCase());
      if (!codes.includes(parsed.codeFilter)) continue;
    }

    // Exclusions: reject if any excluded phrase or term stem is present
    let excluded = false;
    for (const ex of parsed.excludes) {
      if (ex.includes(" ")) {
        if (doc.fullText.includes(ex)) { excluded = true; break; }
      } else if (doc.allStems.has(stem(ex)) || doc.fields.id.includes(ex)) {
        excluded = true;
        break;
      }
    }
    if (excluded) continue;

    let totalScore = (parsed.icFilter || parsed.codeFilter) ? 5 : 0;
    let failed = false;
    const synonyms = [];
    const fuzzy = [];

    // Required quoted phrases
    for (const phrase of parsed.phrases) {
      if (doc.fields.title.includes(phrase)) {
        totalScore += 16;
      } else if (doc.fullText.includes(phrase)) {
        totalScore += 8;
      } else {
        failed = true;
        break;
      }
    }
    if (failed) continue;

    // Required positive terms (AND across terms)
    for (const term of parsed.terms) {
      const hit = matchTermOnDoc(doc, term, idfFor(term));
      if (hit.score <= 0) {
        failed = true;
        break;
      }
      totalScore += hit.score;
      if (hit.matchKind === "synonym" && hit.matchedVia) synonyms.push(hit.matchedVia);
      if (hit.matchKind === "fuzzy" && hit.matchedVia) fuzzy.push(hit.matchedVia);
    }
    if (failed) continue;

    // Small bonus when full multi-word query appears verbatim in title
    if (parsed.terms.length > 1) {
      const joined = parsed.terms.join(" ");
      if (doc.fields.title.includes(joined)) totalScore += 6;
    }

    results.set(doc.item.notice_id, { score: totalScore, synonyms, fuzzy });
  }

  return results;
}

/**
 * Reciprocal Rank Fusion (RRF) combining Tier 1 lexical scores and Tier 2 semantic scores.
 * lexicalScores: Map<id, {score, ...}> | null
 * semanticScores: Map<id, number> | null (cosine similarity)
 */
export function fuseHybridScores(items, lexicalScores, semanticScores, { k = 40, minSemantic = 0.34 } = {}) {
  const lexRanked = lexicalScores
    ? [...lexicalScores.entries()].sort((a, b) => b[1].score - a[1].score)
    : [];
  const semRanked = semanticScores
    ? [...semanticScores.entries()].filter(([, s]) => s >= minSemantic).sort((a, b) => b[1] - a[1])
    : [];

  const lexRank = new Map(lexRanked.map(([id], idx) => [id, idx + 1]));
  const semRank = new Map(semRanked.map(([id], idx) => [id, idx + 1]));

  const out = new Map();
  for (const item of items) {
    const id = item.notice_id;
    const lr = lexRank.get(id);
    const sr = semRank.get(id);
    if (!lr && !sr) continue;
    const semVal = semanticScores?.get(id) ?? 0;
    // Keep pure semantic hits only when meaningfully similar (>= minSemantic + 0.08)
    if (!lr && semVal < minSemantic + 0.08) continue;
    const rrf = (lr ? 0.62 / (k + lr) : 0) + (sr ? 0.38 / (k + sr) : 0);
    const lexMeta = lexicalScores?.get(id);
    out.set(id, {
      score: rrf,
      lexicalScore: lexMeta?.score || 0,
      semanticScore: semVal,
      synonyms: lexMeta?.synonyms || [],
      fuzzy: lexMeta?.fuzzy || [],
      semanticOnly: !lr && Boolean(sr),
    });
  }
  return out;
}
