import GrantRadarCore
import SwiftUI

struct ProfileEditorView: View {
    @EnvironmentObject var store: RadarStore
    @Environment(\.dismiss) private var dismiss
    var onDone: (() -> Void)? = nil

    @State private var icsText = ""
    @State private var codesText = ""
    @State private var keywordsText = ""
    @State private var minMatches = 2
    @State private var feedURL = ""
    @State private var feedbackText: String?

    private var draftProfile: UserProfile {
        UserProfile(
            ics: parseCSV(icsText).map { $0.uppercased() },
            codes: parseCSV(codesText).map { $0.uppercased() },
            keywords: parseCSV(keywordsText).map { $0.lowercased() },
            minMatches: minMatches
        )
    }

    private var liveMatchCount: Int {
        RadarLogic.matchingItems(store.items, profile: draftProfile).count
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Profile & Alerts")
                        .font(.headline)
                    Text("Controls your For You tab and macOS notifications.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                if let onDone {
                    Button("Done") { onDone() }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                }
            }
            .padding(14)

            Divider()

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Match strictness")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        Picker("Match strictness", selection: $minMatches) {
                            Text("Focused (2+ criteria)").tag(2)
                            Text("Broad (any 1)").tag(1)
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("Notifications")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        Picker("Notifications", selection: $store.notificationMode) {
                            ForEach(NotificationMode.allCases) { mode in
                                Text(mode.label).tag(mode)
                            }
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                    }

                    fieldGroup(
                        title: "NIH Institutes (comma-separated)",
                        placeholder: "NIA, NIAAA, NICHD, NIMHD",
                        text: $icsText,
                        quickSuggestions: Array(store.availableICs.prefix(10)),
                        uppercase: true
                    )

                    fieldGroup(
                        title: "Activity Codes (comma-separated)",
                        placeholder: "K01, K99, R03, R21, R01",
                        text: $codesText,
                        quickSuggestions: ["R01", "R21", "R03", "K01", "K99", "F31", "F32", "U01", "T32"],
                        uppercase: true
                    )

                    fieldGroup(
                        title: "Keywords (whole-word match)",
                        placeholder: "aging, alcohol, mortality, demography",
                        text: $keywordsText,
                        quickSuggestions: ["aging", "alcohol", "cancer", "disparities", "epidemiology", "implementation"],
                        uppercase: false
                    )

                    VStack(alignment: .leading, spacing: 5) {
                        Text("Data Source (notices.json)")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                        TextField("https://muntasirmasum.github.io/grant-radar/notices.json", text: $feedURL)
                            .textFieldStyle(.roundedBorder)
                            .font(.caption)
                    }
                }
                .padding(14)
            }

            Divider()

            HStack(spacing: 8) {
                if let feedbackText {
                    Label(feedbackText, systemImage: "checkmark.circle.fill")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.green)
                } else {
                    Text("Matches \(liveMatchCount) notices")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(RadarPalette.accent)
                }
                Spacer()
                Button("Reset") {
                    store.resetProfile()
                    syncFromStore()
                    showLocalFeedback("Reset to default")
                }
                .buttonStyle(.bordered)
                .controlSize(.small)

                Button("Save Profile") {
                    store.saveProfile(draftProfile)
                    let trimmedFeed = feedURL.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmedFeed.isEmpty && trimmedFeed != store.feedURL {
                        store.feedURL = trimmedFeed
                        Task { await store.refresh() }
                    }
                    if let onDone {
                        onDone()
                    } else {
                        feedbackText = "Saved"
                        Task {
                            try? await Task.sleep(nanoseconds: 450_000_000)
                            dismiss()
                        }
                    }
                }
                .buttonStyle(.borderedProminent)
                .tint(RadarPalette.accentSolid)
                .controlSize(.small)
            }
            .padding(12)
        }
        .onAppear { syncFromStore() }
    }

    @ViewBuilder
    private func fieldGroup(
        title: String,
        placeholder: String,
        text: Binding<String>,
        quickSuggestions: [String],
        uppercase: Bool
    ) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            TextField(placeholder, text: text)
                .textFieldStyle(.roundedBorder)
                .font(.system(size: 12.5))

            if !quickSuggestions.isEmpty {
                let active = Set(parseCSV(text.wrappedValue).map { uppercase ? $0.uppercased() : $0.lowercased() })
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 5) {
                        ForEach(quickSuggestions, id: \.self) { chip in
                            let key = uppercase ? chip.uppercased() : chip.lowercased()
                            let isOn = active.contains(key)
                            Button {
                                toggleChip(chip, in: text, uppercase: uppercase)
                            } label: {
                                Text(isOn ? "✓ \(chip)" : "+ \(chip)")
                                    .font(.system(size: 10.5, weight: .medium))
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 3)
                                    .background(isOn ? RadarPalette.accent.opacity(0.18) : Color.secondary.opacity(0.1))
                                    .foregroundStyle(isOn ? RadarPalette.accent : .secondary)
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
    }

    private func toggleChip(_ value: String, in binding: Binding<String>, uppercase: Bool) {
        var list = parseCSV(binding.wrappedValue)
        let norm = uppercase ? value.uppercased() : value.lowercased()
        if let idx = list.firstIndex(where: { (uppercase ? $0.uppercased() : $0.lowercased()) == norm }) {
            list.remove(at: idx)
        } else {
            list.append(norm)
        }
        binding.wrappedValue = list.joined(separator: ", ")
    }

    private func parseCSV(_ str: String) -> [String] {
        str.split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }

    private func syncFromStore() {
        icsText = store.profile.ics.joined(separator: ", ")
        codesText = store.profile.codes.joined(separator: ", ")
        keywordsText = store.profile.keywords.joined(separator: ", ")
        minMatches = store.profile.minMatches
        feedURL = store.feedURL
    }

    private func showLocalFeedback(_ message: String) {
        feedbackText = message
        Task {
            try? await Task.sleep(nanoseconds: 1_500_000_000)
            if feedbackText == message {
                feedbackText = nil
            }
        }
    }
}
