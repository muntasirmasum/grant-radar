import AppKit
import GrantRadarCore
import SwiftUI

enum RadarPalette {
    static let accent = Color(nsColor: NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(calibratedRed: 0.78, green: 0.65, blue: 0.92, alpha: 1.0)
            : NSColor(calibratedRed: 0.36, green: 0.14, blue: 0.56, alpha: 1.0)
    })
    static let accentSolid = Color(red: 0.275, green: 0.086, blue: 0.42)
    static let goldText = Color(nsColor: NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(calibratedRed: 0.95, green: 0.82, blue: 0.38, alpha: 1.0)
            : NSColor(calibratedRed: 0.44, green: 0.31, blue: 0.03, alpha: 1.0)
    })
    static let goldFill = Color(nsColor: NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(calibratedRed: 0.76, green: 0.635, blue: 0.227, alpha: 0.24)
            : NSColor(calibratedRed: 0.85, green: 0.69, blue: 0.18, alpha: 0.28)
    })
    static let goldStroke = Color(nsColor: NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            ? NSColor(calibratedRed: 0.90, green: 0.76, blue: 0.32, alpha: 0.35)
            : NSColor(calibratedRed: 0.58, green: 0.43, blue: 0.06, alpha: 0.32)
    })
}

enum RadarTab: String, CaseIterable, Identifiable {
    case forYou = "For You"
    case closingSoon = "Closing Soon"
    case saved = "Saved"

    var id: String { rawValue }
}

struct MenuBarView: View {
    @EnvironmentObject var store: RadarStore
    @State private var selectedTab: RadarTab = .forYou
    @State private var query = ""
    @State private var closingOnlyForYou = true
    @State private var showingProfile = false

    var body: some View {
        ZStack(alignment: .bottom) {
            if showingProfile {
                ProfileEditorView(onDone: { showingProfile = false })
            } else {
                mainContent
            }

            if let toast = store.statusToast {
                Text(toast)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(Color.black.opacity(0.82))
                    .clipShape(Capsule())
                    .padding(.bottom, 42)
                    .transition(.opacity)
            }
        }
        .frame(width: 430, height: 540)
        .onAppear { store.refreshIfStale() }
    }

    private var mainContent: some View {
        VStack(spacing: 0) {
            header
            Divider()
            controlsBar
            Divider()
            contentList
            Divider()
            footer
        }
    }

    private var header: some View {
        HStack(spacing: 10) {
            Image(systemName: "dot.radiowaves.left.and.right")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(RadarPalette.accent)

            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 6) {
                    Text("Grant Radar")
                        .font(.system(size: 14, weight: .semibold))
                    if !store.hasCustomProfile {
                        Text("Sample profile")
                            .font(.system(size: 9.5, weight: .semibold))
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(RadarPalette.goldFill)
                            .foregroundStyle(RadarPalette.goldText)
                            .overlay(Capsule().stroke(RadarPalette.goldStroke, lineWidth: 0.5))
                            .clipShape(Capsule())
                    }
                }
                Text(subtitleText)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
            }

            Spacer()

            if store.unreadMatchCount > 0 {
                Button("Mark read") { store.markAllRead() }
                    .buttonStyle(.borderless)
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(RadarPalette.accent)
            }

            Button {
                Task { await store.refresh() }
            } label: {
                if store.isRefreshing {
                    ProgressView().controlSize(.small)
                } else {
                    Image(systemName: "arrow.clockwise")
                }
            }
            .buttonStyle(.borderless)
            .help("Refresh notices.json")
            .disabled(store.isRefreshing)

            Button {
                showingProfile = true
            } label: {
                Image(systemName: "slider.horizontal.3")
            }
            .buttonStyle(.borderless)
            .help("Customize profile & alerts")
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }

    private var subtitleText: String {
        if store.isRefreshing { return "Refreshing NIH feed…" }
        if let err = store.errorMessage { return err }
        if let last = store.lastRefreshed {
            let rel = RelativeDateTimeFormatter()
            rel.unitsStyle = .abbreviated
            return "\(store.items.count) tracked · checked \(rel.localizedString(for: last, relativeTo: Date()))"
        }
        return "NIH funding radar"
    }

    private var controlsBar: some View {
        VStack(spacing: 8) {
            HStack(spacing: 6) {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                    TextField("Search (e.g. NIA R01 aging, -cancer)…", text: $query)
                        .textFieldStyle(.plain)
                        .font(.system(size: 12.5))
                        .onChange(of: query) { newVal in
                            store.updateSemanticSearch(query: newVal)
                        }
                    if !query.isEmpty {
                        Button {
                            query = ""
                            store.semanticScores = nil
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(.horizontal, 9)
                .padding(.vertical, 6)
                .background(Color.secondary.opacity(0.1))
                .clipShape(RoundedRectangle(cornerRadius: 8))

                Button {
                    store.semanticEnabled.toggle()
                    store.updateSemanticSearch(query: query)
                    store.showToast(store.semanticEnabled ? "Hybrid semantic search ON" : "Lexical BM25 search")
                } label: {
                    Image(systemName: "sparkles")
                        .font(.system(size: 11.5, weight: .semibold))
                        .padding(.horizontal, 8)
                        .padding(.vertical, 6)
                        .background(store.semanticEnabled ? RadarPalette.accentSolid : Color.secondary.opacity(0.1))
                        .foregroundStyle(store.semanticEnabled ? Color.white : Color.secondary)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)
                .help("Toggle on-device hybrid semantic search (BM25 + Apple NLEmbedding)")
            }

            HStack(spacing: 6) {
                tabButton(.forYou, count: store.forYouNotices.count)
                tabButton(.closingSoon, count: store.closingSoon(onlyForYou: closingOnlyForYou).count)
                tabButton(.saved, count: store.savedNotices.count)
                Spacer()
                if selectedTab == .closingSoon {
                    Button {
                        closingOnlyForYou.toggle()
                    } label: {
                        Text(closingOnlyForYou ? "For you" : "All open")
                            .font(.system(size: 10.5, weight: .semibold))
                            .padding(.horizontal, 8)
                            .padding(.vertical, 4)
                            .background(Color.secondary.opacity(0.12))
                            .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .help("Toggle between profile-matched and all open deadlines")
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
    }

    private func tabButton(_ tab: RadarTab, count: Int) -> some View {
        let active = selectedTab == tab
        return Button {
            selectedTab = tab
        } label: {
            HStack(spacing: 4) {
                Text(tab.rawValue)
                Text("\(count)")
                    .opacity(0.75)
            }
            .font(.system(size: 11.5, weight: active ? .semibold : .medium))
            .padding(.horizontal, 10)
            .padding(.vertical, 4)
            .background(active ? RadarPalette.accentSolid : Color.secondary.opacity(0.1))
            .foregroundStyle(active ? Color.white : Color.primary)
            .clipShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder
    private var contentList: some View {
        if let err = store.errorMessage, store.items.isEmpty {
            VStack(spacing: 10) {
                Image(systemName: "exclamationmark.triangle")
                    .font(.title2)
                    .foregroundStyle(.orange)
                Text(err)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                Button("Retry") { Task { await store.refresh() } }
                    .buttonStyle(.borderedProminent)
                    .tint(RadarPalette.accent)
                    .controlSize(.small)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding()
        } else {
            switch selectedTab {
            case .forYou:
                let sem = store.semanticEnabled ? store.semanticScores : nil
                let filtered = RadarLogic.search(store.forYouNotices, query: query, semanticScores: sem)
                noticeScroll(filtered, emptyText: "No notices match your profile. Click the sliders icon to broaden your institutes, codes, or keywords.")
            case .closingSoon:
                let pairs = store.closingSoon(onlyForYou: closingOnlyForYou)
                let sem = store.semanticEnabled ? store.semanticScores : nil
                let matchingIds = Set(RadarLogic.search(pairs.map(\.notice), query: query, semanticScores: sem).map(\.noticeId))
                let filtered = pairs.filter { matchingIds.contains($0.notice.noticeId) }
                closingScroll(filtered)
            case .saved:
                let sem = store.semanticEnabled ? store.semanticScores : nil
                let filtered = RadarLogic.search(store.savedNotices, query: query, semanticScores: sem)
                noticeScroll(filtered, emptyText: "No saved grants yet. Click the heart on any notice to build a shortlist.")
            }
        }
    }

    @ViewBuilder
    private func noticeScroll(_ notices: [Notice], emptyText: String) -> some View {
        if notices.isEmpty {
            VStack(spacing: 8) {
                Text(emptyText)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 24)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(notices.prefix(60)) { notice in
                        NoticeRowView(notice: notice, dueOverride: RadarLogic.dueInfo(notice, todayIso: store.todayIso))
                        Divider().padding(.leading, 14)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func closingScroll(_ entries: [(notice: Notice, due: DueInfo)]) -> some View {
        if entries.isEmpty {
            VStack {
                Text("No upcoming deadlines match this filter.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(entries, id: \.notice.id) { entry in
                        ClosingRowView(notice: entry.notice, due: entry.due)
                        Divider().padding(.leading, 14)
                    }
                }
            }
        }
    }

    private var footer: some View {
        HStack(spacing: 12) {
            Button {
                store.openURL(RadarStore.dashboardURL)
            } label: {
                Label("Open Dashboard", systemImage: "arrow.up.right.square")
                    .font(.caption.weight(.medium))
            }
            .buttonStyle(.borderless)
            .foregroundStyle(RadarPalette.accent)

            Button {
                store.openURL(RadarStore.calendarURL)
            } label: {
                Text("Calendar ↗")
                    .font(.caption.weight(.medium))
            }
            .buttonStyle(.borderless)
            .foregroundStyle(.secondary)

            Spacer()

            Button("Quit") {
                NSApplication.shared.terminate(nil)
            }
            .buttonStyle(.borderless)
            .font(.caption)
            .foregroundStyle(.secondary)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
    }
}

private struct NoticeRowView: View {
    @EnvironmentObject var store: RadarStore
    let notice: Notice
    let dueOverride: DueInfo?
    @State private var showSimilar = false

    var body: some View {
        let isOpp = RadarLogic.isOpportunity(notice)
        let isUnread = store.unreadNewIds.contains(notice.noticeId)
        let isSaved = store.savedIds.contains(notice.noticeId)
        let codes = RadarLogic.codesOf(notice)
        let synopsis = RadarLogic.cleanSynopsis(notice)
        let ceiling = RadarLogic.formatMoney(notice.awardCeiling?.value)
        let similarItems: [(Notice, Double)] = (notice.similar ?? []).compactMap { sim in
            guard let target = store.byId[sim.id] else { return nil }
            return (target, sim.score)
        }

        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 6) {
                if isUnread {
                    Circle()
                        .fill(RadarPalette.accent)
                        .frame(width: 6, height: 6)
                }
                Text("\(isOpp ? (notice.doctype ?? "OPP") : "POLICY") · \(RadarLogic.icOf(notice))")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundStyle(isOpp ? RadarPalette.accent : RadarPalette.goldText)
                Text(notice.noticeId)
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(.secondary)

                Spacer()

                if let due = dueOverride {
                    Text("\(due.days)d · \(RadarLogic.formatDateShort(due.date))")
                        .font(.system(size: 10, weight: .semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(due.days <= 30 ? RadarPalette.accentSolid : RadarPalette.goldFill)
                        .foregroundStyle(due.days <= 30 ? Color.white : RadarPalette.goldText)
                        .overlay(
                            RoundedRectangle(cornerRadius: 5)
                                .stroke(due.days <= 30 ? Color.clear : RadarPalette.goldStroke, lineWidth: 0.5)
                        )
                        .clipShape(RoundedRectangle(cornerRadius: 5))
                }
            }

            Button {
                store.markRead(notice.noticeId)
                store.openURL(notice.url)
            } label: {
                Text(notice.title)
                    .font(.system(size: 12.5, weight: .semibold))
                    .foregroundStyle(.primary)
                    .multilineTextAlignment(.leading)
                    .lineLimit(2)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.plain)

            if let synopsis {
                Text(synopsis)
                    .font(.system(size: 11))
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }

            HStack(spacing: 5) {
                ForEach(codes.prefix(3), id: \.self) { code in
                    Text(code)
                        .font(.system(size: 10, weight: .semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(RadarPalette.accent.opacity(0.14))
                        .foregroundStyle(RadarPalette.accent)
                        .clipShape(Capsule())
                }
                if let ceiling {
                    Text("≤ \(ceiling)")
                        .font(.system(size: 10, weight: .semibold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.secondary.opacity(0.12))
                        .clipShape(Capsule())
                }

                Spacer()

                if !similarItems.isEmpty {
                    Button {
                        showSimilar.toggle()
                    } label: {
                        HStack(spacing: 2) {
                            Image(systemName: "sparkles")
                            Text("\(similarItems.count)")
                        }
                        .font(.system(size: 10, weight: .semibold))
                        .foregroundStyle(showSimilar ? RadarPalette.accent : .secondary)
                    }
                    .buttonStyle(.plain)
                    .help("Show semantically similar grants")
                }

                Button {
                    store.copyNoticeId(notice.noticeId)
                } label: {
                    Image(systemName: "doc.on.doc")
                        .font(.system(size: 10.5))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
                .help("Copy notice ID")

                Button {
                    store.toggleSaved(notice)
                } label: {
                    Image(systemName: isSaved ? "heart.fill" : "heart")
                        .font(.system(size: 11.5))
                        .foregroundStyle(isSaved ? RadarPalette.accent : .secondary)
                }
                .buttonStyle(.plain)
                .help(isSaved ? "Remove from saved" : "Save grant")
            }
            .padding(.top, 2)

            if showSimilar && !similarItems.isEmpty {
                VStack(alignment: .leading, spacing: 5) {
                    Text("SIMILAR OPPORTUNITIES")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundStyle(.secondary)
                    ForEach(similarItems.prefix(3), id: \.0.id) { other, score in
                        Button {
                            store.openURL(other.url)
                        } label: {
                            HStack(alignment: .top, spacing: 6) {
                                Text("\(Int(round(score * 100)))%")
                                    .font(.system(size: 9.5, weight: .bold))
                                    .padding(.horizontal, 5)
                                    .padding(.vertical, 1)
                                    .background(RadarPalette.accent.opacity(0.14))
                                    .foregroundStyle(RadarPalette.accent)
                                    .clipShape(RoundedRectangle(cornerRadius: 4))
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(other.title)
                                        .font(.system(size: 11, weight: .medium))
                                        .foregroundStyle(.primary)
                                        .lineLimit(1)
                                    Text("\(other.noticeId) · \(RadarLogic.icOf(other))")
                                        .font(.system(size: 9.5))
                                        .foregroundStyle(.secondary)
                                }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(8)
                .background(Color.secondary.opacity(0.08))
                .clipShape(RoundedRectangle(cornerRadius: 8))
                .padding(.top, 4)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
    }
}

private struct ClosingRowView: View {
    @EnvironmentObject var store: RadarStore
    let notice: Notice
    let due: DueInfo

    var body: some View {
        let isSaved = store.savedIds.contains(notice.noticeId)
        let code = RadarLogic.codesOf(notice).first
        let ceiling = RadarLogic.formatMoney(notice.awardCeiling?.value)

        HStack(alignment: .top, spacing: 10) {
            VStack(spacing: 0) {
                Text(due.days == 0 ? "NOW" : "\(due.days)")
                    .font(.system(size: 13, weight: .bold))
                Text(due.days == 0 ? "DUE" : "DAYS")
                    .font(.system(size: 7.5, weight: .semibold))
                    .opacity(0.85)
            }
            .frame(width: 44, height: 36)
            .background(due.days <= 30 ? RadarPalette.accentSolid : RadarPalette.accent.opacity(0.14))
            .foregroundStyle(due.days <= 30 ? Color.white : RadarPalette.accent)
            .clipShape(RoundedRectangle(cornerRadius: 7))

            VStack(alignment: .leading, spacing: 3) {
                Button {
                    store.markRead(notice.noticeId)
                    store.openURL(notice.url)
                } label: {
                    Text(notice.title)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(.primary)
                        .multilineTextAlignment(.leading)
                        .lineLimit(2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(.plain)

                HStack(spacing: 5) {
                    Text([notice.doctype, RadarLogic.icOf(notice), code, "\(due.label.lowercased()) \(RadarLogic.formatDateShort(due.date))"].compactMap { $0 }.joined(separator: " · "))
                        .font(.system(size: 10.5))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                    if let ceiling {
                        Text("· ≤ \(ceiling)")
                            .font(.system(size: 10.5, weight: .semibold))
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Button {
                store.toggleSaved(notice)
            } label: {
                Image(systemName: isSaved ? "heart.fill" : "heart")
                    .font(.system(size: 12))
                    .foregroundStyle(isSaved ? RadarPalette.accent : .secondary)
            }
            .buttonStyle(.plain)
            .padding(.top, 2)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 9)
    }
}
