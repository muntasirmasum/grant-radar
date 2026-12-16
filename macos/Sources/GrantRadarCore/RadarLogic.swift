import Foundation

public enum RadarLogic {
    private static let oppDoctypes: Set<String> = ["RFA", "PA", "PAR", "PAS"]

    private static let topicLabels: [String: String] = [
        "aging": "Aging",
        "behavioral_intervention": "Behavioral intervention",
        "cancer": "Cancer",
        "cardiovascular": "Cardiovascular",
        "clinical_trials": "Clinical trials",
        "data_science_ai": "Data science & AI",
        "epidemiology": "Epidemiology",
        "health_disparities": "Health disparities",
        "implementation_science": "Implementation science",
        "infectious_disease": "Infectious disease",
        "infrastructure": "Infrastructure",
        "maternal_child_health": "Maternal & child health",
        "mental_health": "Mental health",
        "methods_and_statistics": "Methods & statistics",
        "substance_use": "Substance use",
        "training_and_career": "Training & career",
    ]

    public static func formatTopic(_ slug: String) -> String {
        if let mapped = topicLabels[slug] { return mapped }
        let words = slug.replacingOccurrences(of: "_", with: " ")
            .split(whereSeparator: { $0.isWhitespace })
            .map(String.init)
        return words.enumerated().map { idx, word in
            idx == 0 ? word.prefix(1).uppercased() + word.dropFirst() : word
        }.joined(separator: " ")
    }

    public static func isNosi(_ item: Notice) -> Bool {
        item.title.hasPrefix("Notice of Special Interest")
    }

    public static func isOpportunity(_ item: Notice) -> Bool {
        if let doc = item.doctype, oppDoctypes.contains(doc) { return true }
        return isNosi(item)
    }

    public static func codesOf(_ item: Notice) -> [String] {
        if let ac = item.activityCodes, !ac.isEmpty { return ac }
        return item.mechanisms ?? []
    }

    public static func icOf(_ item: Notice) -> String {
        if let ic = item.primaryIC, !ic.isEmpty { return ic }
        if let first = item.issuingOrgs?.first, !first.isEmpty { return first }
        return "NIH"
    }

    public static func todayIso(from date: Date = Date()) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }

    public static func daysUntil(_ iso: String, todayIso: String) -> Int? {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = TimeZone(secondsFromGMT: 0)
        f.dateFormat = "yyyy-MM-dd"
        guard let target = f.date(from: iso), let today = f.date(from: todayIso) else { return nil }
        return Int(round(target.timeIntervalSince(today) / 86400.0))
    }

    public static func dueInfo(_ item: Notice, todayIso: String) -> DueInfo? {
        guard isOpportunity(item) else { return nil }
        for entry in item.dueDates ?? [] {
            if entry.date >= todayIso, let days = daysUntil(entry.date, todayIso: todayIso) {
                return DueInfo(date: entry.date, days: days, label: "Next due")
            }
        }
        if let exp = item.expirationDate, exp >= todayIso, let days = daysUntil(exp, todayIso: todayIso) {
            return DueInfo(date: exp, days: days, label: "Closes")
        }
        return nil
    }

    public static func matchReasons(_ item: Notice, profile: UserProfile) -> [String] {
        var reasons: [String] = []
        let itemICs = Set([item.primaryIC, item.parentIC].compactMap { $0?.uppercased() })
        for ic in profile.ics {
            if itemICs.contains(ic.uppercased()) {
                reasons.append(ic.uppercased())
            }
        }
        let itemCodes = Set(codesOf(item).map { $0.uppercased() })
        for code in profile.codes {
            if itemCodes.contains(code.uppercased()) {
                reasons.append(code.uppercased())
            }
        }
        let hay = [
            item.title,
            item.synopsisTruncated,
            item.purposeTLDR,
            (item.topics ?? []).joined(separator: " "),
        ].compactMap { $0 }.joined(separator: " ").lowercased()

        for kw in profile.keywords {
            let trimmed = kw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            guard !trimmed.isEmpty else { continue }
            let escaped = NSRegularExpression.escapedPattern(for: trimmed)
            let pattern = "\\b\(escaped)\\b"
            if hay.range(of: pattern, options: .regularExpression) != nil {
                reasons.append(kw)
            }
        }

        let threshold = profile.minMatches == 1 ? 1 : 2
        return reasons.count >= threshold ? reasons : []
    }

    public static func matchingItems(_ items: [Notice], profile: UserProfile) -> [Notice] {
        items
            .filter { !matchReasons($0, profile: profile).isEmpty }
            .sorted { ($0.releaseDate ?? "") > ($1.releaseDate ?? "") }
    }

    public static func closingSoon(
        _ items: [Notice],
        profile: UserProfile,
        todayIso: String,
        onlyProfileMatches: Bool = true,
        limit: Int = 25
    ) -> [(notice: Notice, due: DueInfo)] {
        let base = onlyProfileMatches ? items.filter { !matchReasons($0, profile: profile).isEmpty } : items
        return base
            .compactMap { notice -> (Notice, DueInfo)? in
                guard let due = dueInfo(notice, todayIso: todayIso) else { return nil }
                return (notice, due)
            }
            .sorted { lhs, rhs in
                if lhs.1.days != rhs.1.days { return lhs.1.days < rhs.1.days }
                return lhs.0.title < rhs.0.title
            }
            .prefix(limit)
            .map { $0 }
    }

    public static func search(_ items: [Notice], query: String) -> [Notice] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return items }
        return items.filter { item in
            let hay = [
                item.noticeId,
                item.title,
                item.primaryIC,
                item.purposeTLDR,
                item.synopsisTruncated,
                codesOf(item).joined(separator: " "),
                (item.topics ?? []).map(formatTopic).joined(separator: " "),
            ].compactMap { $0 }.joined(separator: " ").lowercased()
            return hay.contains(q)
        }
    }

    public static func cleanSynopsis(_ item: Notice) -> String? {
        if let tldr = item.purposeTLDR?.trimmingCharacters(in: .whitespacesAndNewlines), !tldr.isEmpty {
            return tldr
        }
        if let syn = item.synopsisTruncated?.trimmingCharacters(in: .whitespacesAndNewlines),
           !syn.isEmpty,
           syn.lowercased() != "not available" {
            return syn
        }
        return nil
    }

    public static func formatDateShort(_ iso: String) -> String {
        let parts = iso.split(separator: "-")
        guard parts.count == 3,
              let month = Int(parts[1]), (1...12).contains(month),
              let day = Int(parts[2]) else { return iso }
        let names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        return "\(names[month - 1]) \(day), \(parts[0])"
    }

    public static func formatMoney(_ amount: Double?) -> String? {
        guard let amount, amount > 0 else { return nil }
        if amount >= 1_000_000 {
            let m = amount / 1_000_000
            let formatted = m.truncatingRemainder(dividingBy: 1) == 0
                ? String(format: "%.0f", m)
                : String(format: "%.1f", m)
            return "$\(formatted)M"
        }
        if amount >= 10_000 {
            return "$\(Int(round(amount / 1000)))K"
        }
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.maximumFractionDigits = 0
        formatter.locale = Locale(identifier: "en_US")
        return formatter.string(from: NSNumber(value: amount))
    }
}
