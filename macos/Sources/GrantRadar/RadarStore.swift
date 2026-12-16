import AppKit
import Foundation
import GrantRadarCore
import UserNotifications

enum NotificationMode: String, CaseIterable, Identifiable {
    case matchesOnly = "matches_only"
    case allOpportunities = "all_opps"
    case off = "off"

    var id: String { rawValue }

    var label: String {
        switch self {
        case .matchesOnly: return "Profile matches only"
        case .allOpportunities: return "All new opportunities"
        case .off: return "Off"
        }
    }
}

@MainActor
final class RadarStore: NSObject, ObservableObject, @preconcurrency UNUserNotificationCenterDelegate {
    static let shared = RadarStore()

    static let defaultFeedURL = "https://muntasirmasum.github.io/grant-radar/notices.json"
    static let dashboardURL = "https://muntasirmasum.github.io/grant-radar/"
    static let calendarURL = "https://muntasirmasum.github.io/grant-radar/calendar.html"

    @Published var items: [Notice] = []
    @Published var byId: [String: Notice] = [:]
    @Published var generatedAt: String?
    @Published var isRefreshing = false
    @Published var lastRefreshed: Date?
    @Published var errorMessage: String?
    @Published var statusToast: String?
    @Published var semanticEnabled = false
    @Published var semanticScores: [String: Double]?

    private let semanticScorer = OnDeviceSemanticScorer()
    private var semanticTask: Task<Void, Never>?

    @Published var profile: UserProfile {
        didSet { persistProfile() }
    }
    @Published var hasCustomProfile: Bool
    @Published var savedIds: Set<String> {
        didSet { UserDefaults.standard.set(Array(savedIds), forKey: Keys.savedIds) }
    }
    @Published var unreadNewIds: Set<String> {
        didSet { UserDefaults.standard.set(Array(unreadNewIds), forKey: Keys.unreadNewIds) }
    }
    @Published var feedURL: String {
        didSet { UserDefaults.standard.set(feedURL, forKey: Keys.feedURL) }
    }
    @Published var notificationMode: NotificationMode {
        didSet { UserDefaults.standard.set(notificationMode.rawValue, forKey: Keys.notificationMode) }
    }

    private var seenIds: Set<String> = []
    private var timer: Timer?
    private var toastTask: Task<Void, Never>?

    private enum Keys {
        static let profile = "grantRadar.profile.v1"
        static let hasCustomProfile = "grantRadar.hasCustomProfile.v1"
        static let savedIds = "grantRadar.savedIds.v1"
        static let seenIds = "grantRadar.seenIds.v1"
        static let unreadNewIds = "grantRadar.unreadNewIds.v1"
        static let feedURL = "grantRadar.feedURL.v1"
        static let notificationMode = "grantRadar.notificationMode.v1"
    }

    private override init() {
        if let data = UserDefaults.standard.data(forKey: Keys.profile),
           let decoded = try? JSONDecoder().decode(UserProfile.self, from: data) {
            self.profile = decoded
        } else {
            self.profile = .defaultProfile
        }
        self.hasCustomProfile = UserDefaults.standard.bool(forKey: Keys.hasCustomProfile)
        self.savedIds = Set(UserDefaults.standard.stringArray(forKey: Keys.savedIds) ?? [])
        self.seenIds = Set(UserDefaults.standard.stringArray(forKey: Keys.seenIds) ?? [])
        self.unreadNewIds = Set(UserDefaults.standard.stringArray(forKey: Keys.unreadNewIds) ?? [])
        self.feedURL = UserDefaults.standard.string(forKey: Keys.feedURL) ?? Self.defaultFeedURL
        let rawMode = UserDefaults.standard.string(forKey: Keys.notificationMode) ?? NotificationMode.matchesOnly.rawValue
        self.notificationMode = NotificationMode(rawValue: rawMode) ?? .matchesOnly
        super.init()
    }

    func start() {
        setupNotificationsIfBundled()
        Task { await refresh() }
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 60 * 60, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.refresh() }
        }
    }

    func refreshIfStale() {
        let staleCutoff = Date().addingTimeInterval(-15 * 60)
        if lastRefreshed == nil || (lastRefreshed ?? .distantPast) < staleCutoff {
            Task { await refresh() }
        }
    }

    func refresh() async {
        guard !isRefreshing else { return }
        guard let url = URL(string: feedURL.trimmingCharacters(in: .whitespacesAndNewlines)),
              url.scheme == "https" || url.scheme == "http" else {
            errorMessage = "Invalid notices.json URL in settings."
            return
        }

        isRefreshing = true
        errorMessage = nil
        defer { isRefreshing = false }

        do {
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
            request.setValue("GrantRadar-macOS/1.0", forHTTPHeaderField: "User-Agent")
            let (data, response) = try await URLSession.shared.data(for: request)
            if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                throw URLError(.badServerResponse)
            }
            let payload = try JSONDecoder().decode(NoticesPayload.self, from: data)
            applyPayload(payload)
            lastRefreshed = Date()
        } catch {
            errorMessage = "Could not load notices.json (\(error.localizedDescription))."
        }
    }

    private func applyPayload(_ payload: NoticesPayload) {
        let isFirstBaseline = seenIds.isEmpty
        items = payload.items
        byId = Dictionary(uniqueKeysWithValues: payload.items.map { ($0.noticeId, $0) })
        generatedAt = payload.generatedAt

        let newItems = payload.items.filter { !seenIds.contains($0.noticeId) }
        for item in payload.items {
            seenIds.insert(item.noticeId)
        }
        UserDefaults.standard.set(Array(seenIds), forKey: Keys.seenIds)

        guard !isFirstBaseline, !newItems.isEmpty else { return }

        let relevantNew: [Notice]
        switch notificationMode {
        case .matchesOnly:
            relevantNew = newItems.filter { RadarLogic.isOpportunity($0) && !RadarLogic.matchReasons($0, profile: profile).isEmpty }
        case .allOpportunities:
            relevantNew = newItems.filter { RadarLogic.isOpportunity($0) }
        case .off:
            relevantNew = []
        }

        let matchedNew = newItems.filter { !RadarLogic.matchReasons($0, profile: profile).isEmpty }
        for m in matchedNew {
            unreadNewIds.insert(m.noticeId)
        }

        if !relevantNew.isEmpty {
            sendNotification(for: relevantNew)
        }
    }

    // MARK: - Derived Collections

    var todayIso: String { RadarLogic.todayIso() }

    var forYouNotices: [Notice] {
        RadarLogic.matchingItems(items, profile: profile)
    }

    func closingSoon(onlyForYou: Bool) -> [(notice: Notice, due: DueInfo)] {
        RadarLogic.closingSoon(items, profile: profile, todayIso: todayIso, onlyProfileMatches: onlyForYou, limit: 40)
    }

    var savedNotices: [Notice] {
        items
            .filter { savedIds.contains($0.noticeId) }
            .sorted { ($0.releaseDate ?? "") > ($1.releaseDate ?? "") }
    }

    var unreadMatchCount: Int {
        let validIds = Set(forYouNotices.map(\.noticeId))
        return unreadNewIds.intersection(validIds).count
    }

    var availableICs: [String] {
        var counts: [String: Int] = [:]
        for item in items {
            if let ic = item.primaryIC, !ic.isEmpty {
                counts[ic, default: 0] += 1
            }
        }
        return counts.sorted { $0.value > $1.value || ($0.value == $1.value && $0.key < $1.key) }.map(\.key)
    }

    var availableCodes: [String] {
        var counts: [String: Int] = [:]
        for item in items {
            for code in RadarLogic.codesOf(item) {
                counts[code, default: 0] += 1
            }
        }
        return counts.sorted { $0.value > $1.value || ($0.value == $1.value && $0.key < $1.key) }.map(\.key)
    }

    // MARK: - User Actions

    func saveProfile(_ updated: UserProfile) {
        profile = updated
        hasCustomProfile = true
        UserDefaults.standard.set(true, forKey: Keys.hasCustomProfile)
        showToast("Profile updated")
    }

    func resetProfile() {
        profile = .defaultProfile
        hasCustomProfile = false
        UserDefaults.standard.set(false, forKey: Keys.hasCustomProfile)
        showToast("Reset to default profile")
    }

    func toggleSaved(_ notice: Notice) {
        if savedIds.contains(notice.noticeId) {
            savedIds.remove(notice.noticeId)
            showToast("Removed \(notice.noticeId)")
        } else {
            savedIds.insert(notice.noticeId)
            showToast("Saved \(notice.noticeId)")
        }
    }

    func markRead(_ noticeId: String) {
        unreadNewIds.remove(noticeId)
    }

    func markAllRead() {
        unreadNewIds.removeAll()
    }

    func copyNoticeId(_ noticeId: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(noticeId, forType: .string)
        showToast("Copied \(noticeId)")
    }

    func openURL(_ urlString: String) {
        guard let url = URL(string: urlString),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else { return }
        NSWorkspace.shared.open(url)
    }

    func updateSemanticSearch(query: String) {
        semanticTask?.cancel()
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard semanticEnabled, !trimmed.isEmpty else {
            semanticScores = nil
            return
        }
        let snapshot = items
        semanticTask = Task {
            let scores = await semanticScorer.score(query: trimmed, items: snapshot)
            if !Task.isCancelled {
                self.semanticScores = scores
            }
        }
    }

    func showToast(_ message: String) {
        statusToast = message
        toastTask?.cancel()
        toastTask = Task {
            try? await Task.sleep(nanoseconds: 2_000_000_000)
            if !Task.isCancelled {
                statusToast = nil
            }
        }
    }

    private func persistProfile() {
        if let data = try? JSONEncoder().encode(profile) {
            UserDefaults.standard.set(data, forKey: Keys.profile)
        }
    }

    // MARK: - Notifications

    private func setupNotificationsIfBundled() {
        guard Bundle.main.bundlePath.hasSuffix(".app") else { return }
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    private func sendNotification(for notices: [Notice]) {
        guard Bundle.main.bundlePath.hasSuffix(".app") else { return }
        let content = UNMutableNotificationContent()
        if notices.count == 1, let first = notices.first {
            let ic = RadarLogic.icOf(first)
            content.title = "New NIH match · \(ic) (\(first.noticeId))"
            content.body = first.title
            content.userInfo = ["url": first.url, "id": first.noticeId]
        } else {
            content.title = "Grant Radar"
            content.body = "\(notices.count) new matching NIH funding opportunities"
            content.userInfo = ["url": Self.dashboardURL]
        }
        content.sound = .default
        let req = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        if let id = info["id"] as? String {
            markRead(id)
        }
        if let urlStr = info["url"] as? String {
            openURL(urlStr)
        }
        completionHandler()
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound])
    }
}
