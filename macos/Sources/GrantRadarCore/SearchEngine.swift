import Foundation

public struct ParsedQuery: Equatable, Sendable {
    public let terms: [String]
    public let phrases: [String]
    public let excludes: [String]
    public let icFilter: String?
    public let codeFilter: String?
}

public struct SearchHit: Equatable, Sendable {
    public let score: Double
    public let synonyms: [String]
    public let fuzzy: [String]
    public let semanticScore: Double
}

public enum SearchEngine {
    private static let stopWords: Set<String> = [
        "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in",
        "into", "is", "it", "of", "on", "or", "that", "the", "this", "to", "with",
    ]

    public static let synonymGroups: [[String]] = [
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
    ]

    private static let synonymMap: [String: [String]] = {
        var map: [String: Set<String>] = [:]
        for group in synonymGroups {
            for term in group {
                let key = term.contains(" ") ? term : stem(term)
                for peer in group where peer != term {
                    map[key, default: []].insert(peer)
                }
            }
        }
        return map.mapValues { Array($0).sorted() }
    }()

    public static func stem(_ word: String) -> String {
        var w = word.lowercased()
        if w.hasSuffix("'s") || w.hasSuffix("’s") { w = String(w.dropLast(2)) }
        if w.count <= 3 || w.rangeOfCharacter(from: .decimalDigits) != nil { return w }
        if w.hasSuffix("ies") && w.count > 4 { return String(w.dropLast(3)) + "y" }
        if w.hasSuffix("ing") && w.count > 5 { return String(w.dropLast(3)) }
        if w.hasSuffix("tion") && w.count > 6 { return String(w.dropLast(4)) + "t" }
        if w.hasSuffix("ational") && w.count > 8 { return String(w.dropLast(5)) }
        if w.hasSuffix("ical") && w.count > 6 { return String(w.dropLast(2)) }
        if w.hasSuffix("ally") && w.count > 6 { return String(w.dropLast(4)) }
        if w.hasSuffix("ed") && w.count > 4 { return String(w.dropLast(2)) }
        if w.hasSuffix("es") && w.count > 4 &&
            (w.hasSuffix("ses") || w.hasSuffix("xes") || w.hasSuffix("zes") || w.hasSuffix("ches") || w.hasSuffix("shes")) {
            return String(w.dropLast(2))
        }
        if w.hasSuffix("s") && !w.hasSuffix("ss") && !w.hasSuffix("us") && !w.hasSuffix("is") && w.count > 3 {
            return String(w.dropLast())
        }
        return w
    }

    public static func tokenize(_ text: String) -> [String] {
        let cleaned = text.lowercased().replacingOccurrences(of: "'", with: "").replacingOccurrences(of: "’", with: "")
        return cleaned.split { !($0.isLetter || $0.isNumber) }.map(String.init)
    }

    public static func synonyms(for term: String) -> [String] {
        let norm = term.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        let s = norm.contains(" ") ? norm : stem(norm)
        var res = Set<String>()
        for key in [norm, s] {
            if let list = synonymMap[key] { res.formUnion(list) }
        }
        return Array(res).sorted()
    }

    public static func withinEditDistanceOne(_ a: String, _ b: String) -> Bool {
        if a == b { return true }
        let ca = Array(a)
        let cb = Array(b)
        if abs(ca.count - cb.count) > 1 { return false }
        if ca.count == cb.count {
            var diff = 0
            var i = 0
            while i < ca.count {
                if ca[i] != cb[i] {
                    if i + 1 < ca.count && ca[i] == cb[i + 1] && ca[i + 1] == cb[i] {
                        i += 1
                    }
                    diff += 1
                    if diff > 1 { return false }
                }
                i += 1
            }
            return diff == 1
        }
        let (shorter, longer) = ca.count < cb.count ? (ca, cb) : (cb, ca)
        var i = 0
        var j = 0
        var skipped = false
        while i < shorter.count && j < longer.count {
            if shorter[i] == longer[j] {
                i += 1
                j += 1
            } else if !skipped {
                skipped = true
                j += 1
            } else {
                return false
            }
        }
        return true
    }

    public static func parseQuery(_ raw: String) -> ParsedQuery {
        let input = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if input.isEmpty {
            return ParsedQuery(terms: [], phrases: [], excludes: [], icFilter: nil, codeFilter: nil)
        }

        var terms: [String] = []
        var phrases: [String] = []
        var excludes: [String] = []
        var icFilter: String?
        var codeFilter: String?

        let pattern = #"(-?)"([^"]+)"|(\S+)"#
        let regex = try? NSRegularExpression(pattern: pattern)
        let ns = input as NSString
        let matches = regex?.matches(in: input, range: NSRange(location: 0, length: ns.length)) ?? []
        let rawWordCount = input.split(whereSeparator: \.isWhitespace).count

        for match in matches {
            if match.range(at: 2).location != NSNotFound {
                let neg = match.range(at: 1).length > 0 && ns.substring(with: match.range(at: 1)) == "-"
                let phrase = ns.substring(with: match.range(at: 2)).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                guard !phrase.isEmpty else { continue }
                if neg { excludes.append(phrase) } else { phrases.append(phrase) }
                continue
            }
            guard match.range(at: 3).location != NSNotFound else { continue }
            let rawTok = ns.substring(with: match.range(at: 3))
            let neg = rawTok.hasPrefix("-") && rawTok.count > 1
            let body = (neg ? String(rawTok.dropFirst()) : rawTok).lowercased()

            if !neg && body.hasPrefix("ic:") && body.count > 3 {
                icFilter = String(body.dropFirst(3)).uppercased()
                continue
            }
            if !neg && (body.hasPrefix("code:") || body.hasPrefix("ac:")) {
                let parts = body.split(separator: ":", maxSplits: 1)
                if parts.count == 2, !parts[1].isEmpty {
                    codeFilter = String(parts[1]).uppercased()
                    continue
                }
            }

            if neg {
                excludes.append(body)
            } else if !stopWords.contains(body) || rawWordCount == 1 {
                terms.append(body)
            }
        }

        return ParsedQuery(terms: terms, phrases: phrases, excludes: excludes, icFilter: icFilter, codeFilter: codeFilter)
    }

    private struct IndexedDoc {
        let notice: Notice
        let idLower: String
        let titleLower: String
        let fullText: String
        let fieldTokens: [String: Set<String>]
        let fieldStems: [String: Set<String>]
        let allStems: Set<String>
    }

    private static let fieldWeights: [(String, Double)] = [
        ("codes", 12.0),
        ("ic", 11.0),
        ("title", 10.0),
        ("topics", 6.5),
        ("tldr", 5.0),
        ("synopsis", 3.0),
    ]

    private static func index(_ notice: Notice) -> IndexedDoc {
        let codes = RadarLogic.codesOf(notice).joined(separator: " ").lowercased()
        let ic = ([notice.primaryIC, notice.parentIC].compactMap { $0 } + (notice.issuingOrgs ?? [])).joined(separator: " ").lowercased()
        let title = notice.title.lowercased()
        let topics = (notice.topics ?? []).map { $0.replacingOccurrences(of: "_", with: " ") }.joined(separator: " ").lowercased()
        let tldr = (notice.purposeTLDR ?? "").lowercased()
        let synopsis = (notice.synopsisTruncated ?? "").lowercased()
        let idLower = notice.noticeId.lowercased()

        let map: [String: String] = [
            "codes": codes,
            "ic": ic,
            "title": title,
            "topics": topics,
            "tldr": tldr,
            "synopsis": synopsis,
        ]

        var fToks: [String: Set<String>] = [:]
        var fStems: [String: Set<String>] = [:]
        var allStems = Set<String>()
        for (k, v) in map {
            let toks = tokenize(v)
            fToks[k] = Set(toks)
            let st = Set(toks.map(stem))
            fStems[k] = st
            allStems.formUnion(st)
        }
        let fullText = ([idLower] + map.values).filter { !$0.isEmpty }.joined(separator: " ")
        return IndexedDoc(notice: notice, idLower: idLower, titleLower: title, fullText: fullText, fieldTokens: fToks, fieldStems: fStems, allStems: allStems)
    }

    public static func search(_ items: [Notice], query: String, semanticScores: [String: Double]? = nil) -> [(notice: Notice, hit: SearchHit)] {
        let parsed = parseQuery(query)
        let hasAny = !parsed.terms.isEmpty || !parsed.phrases.isEmpty || !parsed.excludes.isEmpty ||
            parsed.icFilter != nil || parsed.codeFilter != nil
        guard hasAny else {
            return items.map { ($0, SearchHit(score: 0, synonyms: [], fuzzy: [], semanticScore: 0)) }
        }

        let docs = items.map(index)
        var df: [String: Int] = [:]
        for doc in docs {
            for s in doc.allStems { df[s, default: 0] += 1 }
        }
        let n = Double(max(docs.count, 1))
        let idf: (String) -> Double = { term in
            let freq = Double(df[stem(term)] ?? 0)
            return log(1.0 + (n - freq + 0.5) / (freq + 0.5))
        }

        var lexical: [String: SearchHit] = [:]

        for doc in docs {
            if let icF = parsed.icFilter {
                let p = doc.notice.primaryIC?.uppercased() ?? ""
                let par = doc.notice.parentIC?.uppercased() ?? ""
                if p != icF && par != icF { continue }
            }
            if let codeF = parsed.codeFilter {
                let codes = RadarLogic.codesOf(doc.notice).map { $0.uppercased() }
                if !codes.contains(codeF) { continue }
            }

            var excluded = false
            for ex in parsed.excludes {
                if ex.contains(" ") {
                    if doc.fullText.contains(ex) { excluded = true; break }
                } else if doc.allStems.contains(stem(ex)) || doc.idLower.contains(ex) {
                    excluded = true; break
                }
            }
            if excluded { continue }

            var score: Double = (parsed.icFilter != nil || parsed.codeFilter != nil) ? 5.0 : 0.0
            var failed = false
            var syns: [String] = []
            var fuzz: [String] = []

            for phrase in parsed.phrases {
                if doc.titleLower.contains(phrase) {
                    score += 16.0
                } else if doc.fullText.contains(phrase) {
                    score += 8.0
                } else {
                    failed = true; break
                }
            }
            if failed { continue }

            for term in parsed.terms {
                let tIdf = idf(term)
                let tStem = stem(term)
                var termScore = 0.0

                if doc.idLower.contains(term) {
                    termScore += doc.idLower == term ? 27.0 : 18.0
                } else if term.contains("-") {
                    if doc.titleLower.contains(term) {
                        termScore += 11.5 * tIdf
                    } else if doc.fullText.contains(term) {
                        termScore += 5.0 * tIdf
                    }
                }
                for (field, weight) in fieldWeights {
                    let toks = doc.fieldTokens[field] ?? []
                    let stems = doc.fieldStems[field] ?? []
                    if toks.contains(term) {
                        termScore += weight * tIdf
                    } else if stems.contains(tStem) {
                        termScore += weight * 0.88 * tIdf
                    } else if term.count >= 4, toks.contains(where: { $0.hasPrefix(term) }) {
                        termScore += weight * 0.72 * tIdf
                    }
                }

                if termScore == 0 {
                    for syn in synonyms(for: term) {
                        if syn.contains(" ") {
                            if doc.titleLower.contains(syn) {
                                termScore = 5.5 * tIdf; syns.append(syn); break
                            } else if doc.fullText.contains(syn) {
                                termScore = 2.0 * tIdf; syns.append(syn); break
                            }
                        } else {
                            let sStem = stem(syn)
                            if (doc.fieldTokens["ic"]?.contains(syn) ?? false) || (doc.fieldStems["title"]?.contains(sStem) ?? false) {
                                termScore = 5.0 * tIdf; syns.append(syn); break
                            } else if doc.allStems.contains(sStem) {
                                termScore = 2.5 * tIdf; syns.append(syn); break
                            }
                        }
                    }
                }

                if termScore == 0 && term.count >= 5 && term.rangeOfCharacter(from: .decimalDigits) == nil {
                    outer: for (field, weight) in [("title", 10.0), ("topics", 6.5), ("tldr", 5.0), ("synopsis", 3.0)] {
                        for tok in doc.fieldTokens[field] ?? [] where tok.count >= 4 {
                            if withinEditDistanceOne(term, tok) {
                                termScore = weight * 0.45 * tIdf
                                fuzz.append(tok)
                                break outer
                            }
                        }
                    }
                }

                if termScore <= 0 {
                    failed = true; break
                }
                score += termScore
            }
            if failed { continue }

            if parsed.terms.count > 1 && doc.titleLower.contains(parsed.terms.joined(separator: " ")) {
                score += 6.0
            }
            lexical[doc.notice.noticeId] = SearchHit(score: score, synonyms: syns, fuzzy: fuzz, semanticScore: semanticScores?[doc.notice.noticeId] ?? 0)
        }

        // Optional Tier 2 hybrid fusion (Reciprocal Rank Fusion) when semanticScores are provided
        if let semanticScores, !semanticScores.isEmpty {
            let lexRanked = lexical.sorted { $0.value.score > $1.value.score }.enumerated().reduce(into: [String: Int]()) { $0[$1.element.key] = $1.offset + 1 }
            let semRanked = semanticScores.filter { $0.value >= 0.40 }.sorted { $0.value > $1.value }.enumerated().reduce(into: [String: Int]()) { $0[$1.element.key] = $1.offset + 1 }
            let k = 40.0
            var fused: [(Notice, SearchHit)] = []
            for item in items {
                let id = item.noticeId
                let lr = lexRanked[id]
                let sr = semRanked[id]
                let sv = semanticScores[id] ?? 0
                if lr == nil && (sr == nil || sv < 0.50) { continue }
                let rrf = (lr.map { 0.62 / (k + Double($0)) } ?? 0) + (sr.map { 0.38 / (k + Double($0)) } ?? 0)
                let base = lexical[id]
                fused.append((item, SearchHit(score: rrf, synonyms: base?.synonyms ?? [], fuzzy: base?.fuzzy ?? [], semanticScore: sv)))
            }
            return fused.sorted { $0.1.score > $1.1.score }
        }

        return items
            .compactMap { item -> (Notice, SearchHit)? in
                guard let hit = lexical[item.noticeId] else { return nil }
                return (item, hit)
            }
            .sorted { $0.1.score > $1.1.score }
    }
}
