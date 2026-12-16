import XCTest
@testable import GrantRadarCore

final class RadarLogicTests: XCTestCase {
    private let today = "2026-12-16"

    func testDecodeRealPayloadShape() throws {
        let json = """
        {
          "generated_at": "2026-12-14T10:30:06Z",
          "items": [
            {
              "notice_id": "RFA-MD-26-001",
              "doctype": "RFA",
              "title": "Research Centers in Minority Institutions (U24)",
              "release_date": "2026-12-10",
              "expiration_date": "2027-02-01",
              "due_dates": [{"label": "Application receipt", "date": "2027-01-07"}],
              "activity_codes": ["U24"],
              "primary_ic": "NIMHD",
              "award_ceiling": "3500000",
              "topics": ["health_disparities", "data_science_ai"],
              "synopsis_truncated": "Supports minority health research.",
              "url": "https://www.grants.gov/search-results-detail/358857"
            },
            {
              "notice_id": "NOT-OD-26-100",
              "doctype": "NOT",
              "title": "FORMS-J Policy Update",
              "release_date": "2026-12-11",
              "award_ceiling": 500000,
              "url": "https://grants.nih.gov/grants/guide/notice-files/NOT-OD-26-100.html"
            }
          ]
        }
        """
        let payload = try JSONDecoder().decode(NoticesPayload.self, from: Data(json.utf8))
        XCTAssertEqual(payload.items.count, 2)
        XCTAssertEqual(payload.items[0].awardCeiling?.value, 3_500_000)
        XCTAssertEqual(payload.items[1].awardCeiling?.value, 500_000)
        XCTAssertEqual(RadarLogic.formatMoney(payload.items[0].awardCeiling?.value), "$3.5M")
        XCTAssertEqual(RadarLogic.formatMoney(payload.items[1].awardCeiling?.value), "$500K")
    }

    func testDueInfoAndPolicyExclusion() {
        let par = Notice(
            noticeId: "PAR-26-118",
            doctype: "PAR",
            title: "K01 in Aging Research",
            releaseDate: "2026-12-01",
            expirationDate: "2027-05-08",
            dueDates: [DueDateEntry(date: "2027-01-07")],
            activityCodes: ["K01"],
            primaryIC: "NIA"
        )
        let due = RadarLogic.dueInfo(par, todayIso: today)
        XCTAssertEqual(due, DueInfo(date: "2027-01-07", days: 22, label: "Next due"))

        let policy = Notice(
            noticeId: "NOT-OD-26-200",
            doctype: "NOT",
            title: "Reminder: Council Deadlines for NIA Aging Research",
            expirationDate: "2027-12-31",
            dueDates: [DueDateEntry(date: "2027-01-07")],
            primaryIC: "NIA"
        )
        XCTAssertFalse(RadarLogic.isOpportunity(policy))
        XCTAssertNil(RadarLogic.dueInfo(policy, todayIso: today))
    }

    func testWordBoundaryAndStrictnessModes() {
        let falsePositive = Notice(
            noticeId: "NOT-TEST-01",
            doctype: "PAR",
            title: "Managing Chronic Disease in Primary Care",
            primaryIC: "NIA",
            synopsisTruncated: "Disease management strategies."
        )
        XCTAssertEqual(RadarLogic.matchReasons(falsePositive, profile: .defaultProfile), [])

        var broad = UserProfile.defaultProfile
        broad.minMatches = 1
        XCTAssertEqual(RadarLogic.matchReasons(falsePositive, profile: broad), ["NIA"])

        let trueMatch = Notice(
            noticeId: "PAR-TEST-02",
            doctype: "PAR",
            title: "Healthy Aging and Alcohol Use",
            activityCodes: ["R01"],
            primaryIC: "NIA"
        )
        XCTAssertEqual(
            RadarLogic.matchReasons(trueMatch, profile: .defaultProfile),
            ["NIA", "R01", "aging", "alcohol"]
        )
    }

    func testTopicFormattingAndSynopsisCleanup() {
        XCTAssertEqual(RadarLogic.formatTopic("data_science_ai"), "Data science & AI")
        XCTAssertEqual(RadarLogic.formatTopic("behavioral_intervention"), "Behavioral intervention")

        let noSyn = Notice(noticeId: "X1", title: "Test", synopsisTruncated: "Not available")
        XCTAssertNil(RadarLogic.cleanSynopsis(noSyn))
    }

    func testTier1SearchMultiTermSynonymsTyposAndExclusions() {
        let alzheimer = Notice(
            noticeId: "RFA-AG-27-001",
            doctype: "RFA",
            title: "Alzheimer Disease Caregiving Interventions in Rural Communities",
            activityCodes: ["R01"],
            primaryIC: "NIA",
            topics: ["aging", "health_disparities"],
            synopsisTruncated: "Supports clinical trials testing behavioral support for caregivers."
        )
        let cancer = Notice(
            noticeId: "PAR-27-010",
            doctype: "PAR",
            title: "Early Phase Oncology Drug Trials",
            activityCodes: ["R21"],
            primaryIC: "NCI",
            topics: ["cancer", "clinical_trials"],
            synopsisTruncated: "Investigator-initiated tumor therapeutics."
        )
        let corpus = [alzheimer, cancer]

        XCTAssertEqual(RadarLogic.search(corpus, query: "NIA R01 rural").map(\.noticeId), ["RFA-AG-27-001"])
        XCTAssertEqual(RadarLogic.search(corpus, query: "geriatric").map(\.noticeId), ["RFA-AG-27-001"])
        XCTAssertEqual(RadarLogic.search(corpus, query: "alzhemer").map(\.noticeId), ["RFA-AG-27-001"])
        XCTAssertEqual(RadarLogic.search(corpus, query: "trials -cancer").map(\.noticeId), ["RFA-AG-27-001"])
        XCTAssertEqual(RadarLogic.search(corpus, query: "ic:NCI code:R21").map(\.noticeId), ["PAR-27-010"])
    }
}
