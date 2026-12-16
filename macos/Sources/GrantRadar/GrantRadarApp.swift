import AppKit
import Combine
import SwiftUI

@main
struct GrantRadarApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @StateObject private var store = RadarStore.shared

    var body: some Scene {
        Settings {
            ProfileEditorView()
                .environmentObject(store)
                .frame(width: 460, height: 500)
        }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private var popover: NSPopover!
    private var fallbackWindow: NSWindow?
    private var cancellables: Set<AnyCancellable> = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        setupStatusItem()
        setupPopover()
        observeUnreadCount()
        RadarStore.shared.start()
    }

    private func setupStatusItem() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.isVisible = true
        guard let button = statusItem.button else { return }

        let symbolNames = [
            "dot.radiowaves.left.and.right",
            "antenna.radiowaves.left.and.right",
            "scope",
            "newspaper",
        ]
        var chosenImage: NSImage?
        for name in symbolNames {
            if let img = NSImage(systemSymbolName: name, accessibilityDescription: "Grant Radar") {
                img.isTemplate = true
                chosenImage = img
                break
            }
        }

        if let img = chosenImage {
            button.image = img
            button.imagePosition = .imageLeading
        } else {
            button.title = "GR"
        }

        button.toolTip = "Grant Radar — NIH Funding"
        button.action = #selector(togglePopover(_:))
        button.target = self
        button.sendAction(on: [.leftMouseUp, .rightMouseUp])
    }

    private func setupPopover() {
        popover = NSPopover()
        popover.contentSize = NSSize(width: 430, height: 540)
        popover.behavior = .transient
        popover.animates = true
        let root = MenuBarView().environmentObject(RadarStore.shared)
        popover.contentViewController = NSHostingController(rootView: root)
    }

    private func observeUnreadCount() {
        RadarStore.shared.$unreadNewIds
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                self?.updateBadge()
            }
            .store(in: &cancellables)
    }

    private func updateBadge() {
        guard let button = statusItem?.button else { return }
        let unread = RadarStore.shared.unreadMatchCount
        button.title = unread > 0 ? " \(unread)" : ""
    }

    @objc private func togglePopover(_ sender: AnyObject?) {
        guard let button = statusItem.button else { return }

        if let event = NSApp.currentEvent, event.type == .rightMouseUp {
            showContextMenu(from: button)
            return
        }

        if popover.isShown {
            popover.performClose(sender)
            return
        }

        RadarStore.shared.refreshIfStale()
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        popover.contentViewController?.view.window?.makeKey()
        NSApp.activate(ignoringOtherApps: true)
    }

    private func showContextMenu(from button: NSStatusBarButton) {
        let menu = NSMenu()
        menu.addItem(withTitle: "Open Grant Radar", action: #selector(openFromMenu), keyEquivalent: "")
        menu.addItem(withTitle: "Open Web Dashboard", action: #selector(openDashboard), keyEquivalent: "")
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Grant Radar", action: #selector(quitApp), keyEquivalent: "q")
        for item in menu.items { item.target = self }
        statusItem.menu = menu
        button.performClick(nil)
        statusItem.menu = nil
    }

    @objc private func openFromMenu() {
        guard let button = statusItem.button else { return }
        RadarStore.shared.refreshIfStale()
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc private func openDashboard() {
        RadarStore.shared.openURL(RadarStore.dashboardURL)
    }

    @objc private func quitApp() {
        NSApplication.shared.terminate(nil)
    }

    /// Re-opening GrantRadar.app from Finder/Spotlight opens a standalone window if the menu bar
    /// icon is hidden by a menu bar manager or MacBook notch.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            openFallbackWindow()
        }
        return true
    }

    private func openFallbackWindow() {
        if fallbackWindow == nil {
            let root = MenuBarView().environmentObject(RadarStore.shared)
            let controller = NSHostingController(rootView: root)
            let window = NSWindow(contentViewController: controller)
            window.title = "Grant Radar"
            window.styleMask = [.titled, .closable, .miniaturizable]
            window.setContentSize(NSSize(width: 430, height: 540))
            window.center()
            fallbackWindow = window
        }
        fallbackWindow?.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }
}
