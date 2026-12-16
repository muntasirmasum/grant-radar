import Foundation

public struct NoticesPayload: Codable, Sendable {
    public let generatedAt: String?
    public let items: [Notice]

    enum CodingKeys: String, CodingKey {
        case generatedAt = "generated_at"
        case items
    }
}

public struct DueDateEntry: Codable, Equatable, Sendable {
    public let label: String?
    public let date: String

    public init(label: String? = nil, date: String) {
        self.label = label
        self.date = date
    }
}

/// Handles JSON values that may arrive as either a String ("600000") or a Number (600000).
public struct FlexibleDouble: Codable, Equatable, Sendable {
    public let value: Double?

    public init(_ value: Double?) {
        self.value = value
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self.value = nil
        } else if let num = try? container.decode(Double.self) {
            self.value = num
        } else if let str = try? container.decode(String.self) {
            self.value = Double(str.trimmingCharacters(in: .whitespacesAndNewlines))
        } else {
            self.value = nil
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        if let value {
            try container.encode(value)
        } else {
            try container.encodeNil()
        }
    }
}

public struct SimilarNotice: Codable, Equatable, Sendable {
    public let id: String
    public let score: Double

    public init(id: String, score: Double) {
        self.id = id
        self.score = score
    }
}

public struct Notice: Codable, Identifiable, Equatable, Sendable {
    public var id: String { noticeId }

    public let noticeId: String
    public let doctype: String?
    public let title: String
    public let releaseDate: String?
    public let expirationDate: String?
    public let dueDates: [DueDateEntry]?
    public let activityCodes: [String]?
    public let mechanisms: [String]?
    public let primaryIC: String?
    public let parentIC: String?
    public let issuingOrgs: [String]?
    public let topics: [String]?
    public let awardCeiling: FlexibleDouble?
    public let clinicalTrials: String?
    public let purposeTLDR: String?
    public let synopsisTruncated: String?
    public let similar: [SimilarNotice]?
    public let url: String

    enum CodingKeys: String, CodingKey {
        case noticeId = "notice_id"
        case doctype
        case title
        case releaseDate = "release_date"
        case expirationDate = "expiration_date"
        case dueDates = "due_dates"
        case activityCodes = "activity_codes"
        case mechanisms
        case primaryIC = "primary_ic"
        case parentIC = "parent_ic"
        case issuingOrgs = "issuing_orgs"
        case topics
        case awardCeiling = "award_ceiling"
        case clinicalTrials = "clinical_trials"
        case purposeTLDR = "purpose_tldr"
        case synopsisTruncated = "synopsis_truncated"
        case similar
        case url
    }

    public init(
        noticeId: String,
        doctype: String? = nil,
        title: String,
        releaseDate: String? = nil,
        expirationDate: String? = nil,
        dueDates: [DueDateEntry]? = nil,
        activityCodes: [String]? = nil,
        mechanisms: [String]? = nil,
        primaryIC: String? = nil,
        parentIC: String? = nil,
        issuingOrgs: [String]? = nil,
        topics: [String]? = nil,
        awardCeiling: FlexibleDouble? = nil,
        clinicalTrials: String? = nil,
        purposeTLDR: String? = nil,
        synopsisTruncated: String? = nil,
        similar: [SimilarNotice]? = nil,
        url: String = "https://grants.nih.gov"
    ) {
        self.noticeId = noticeId
        self.doctype = doctype
        self.title = title
        self.releaseDate = releaseDate
        self.expirationDate = expirationDate
        self.dueDates = dueDates
        self.activityCodes = activityCodes
        self.mechanisms = mechanisms
        self.primaryIC = primaryIC
        self.parentIC = parentIC
        self.issuingOrgs = issuingOrgs
        self.topics = topics
        self.awardCeiling = awardCeiling
        self.clinicalTrials = clinicalTrials
        self.purposeTLDR = purposeTLDR
        self.synopsisTruncated = synopsisTruncated
        self.similar = similar
        self.url = url
    }
}

public struct DueInfo: Equatable, Sendable {
    public let date: String
    public let days: Int
    public let label: String

    public init(date: String, days: Int, label: String) {
        self.date = date
        self.days = days
        self.label = label
    }
}

public struct UserProfile: Codable, Equatable, Sendable {
    public var ics: [String]
    public var codes: [String]
    public var keywords: [String]
    public var minMatches: Int

    public init(ics: [String], codes: [String], keywords: [String], minMatches: Int = 2) {
        self.ics = ics
        self.codes = codes
        self.keywords = keywords
        self.minMatches = minMatches == 1 ? 1 : 2
    }

    public static let defaultProfile = UserProfile(
        ics: ["NIA", "NIAAA", "NICHD", "NIMHD"],
        codes: ["K01", "K99", "R03", "R21", "R01"],
        keywords: ["aging", "alcohol", "mortality", "demography", "life course", "disparities", "epidemiology"],
        minMatches: 2
    )
}
