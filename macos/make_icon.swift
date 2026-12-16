import AppKit
import Foundation

let iconsetURL = URL(fileURLWithPath: "AppIcon.iconset")
try? FileManager.default.removeItem(at: iconsetURL)
try FileManager.default.createDirectory(at: iconsetURL, withIntermediateDirectories: true)

let specs: [(String, Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

func renderIcon(size px: Int) -> Data {
    let s = CGFloat(px)
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: px,
        pixelsHigh: px,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    )!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

    let rect = NSRect(x: 0, y: 0, width: s, height: s)
    let pad = s * 0.08
    let bgRect = rect.insetBy(dx: pad, dy: pad)
    let bgPath = NSBezierPath(roundedRect: bgRect, xRadius: s * 0.21, yRadius: s * 0.21)

    let topColor = NSColor(calibratedRed: 0.34, green: 0.13, blue: 0.51, alpha: 1.0)
    let bottomColor = NSColor(calibratedRed: 0.21, green: 0.06, blue: 0.33, alpha: 1.0)
    NSGradient(starting: topColor, ending: bottomColor)?.draw(in: bgPath, angle: -90)

    let center = NSPoint(x: s / 2, y: s / 2)
    let strokeW = max(1.5, s * 0.032)

    for (factor, alpha) in [(0.31, 0.32), (0.21, 0.62)] as [(CGFloat, CGFloat)] {
        let r = s * factor
        let ring = NSBezierPath(ovalIn: NSRect(x: center.x - r, y: center.y - r, width: r * 2, height: r * 2))
        ring.lineWidth = strokeW
        NSColor.white.withAlphaComponent(alpha).setStroke()
        ring.stroke()
    }

    // Gold sweep highlight dot on outer ring
    let dotR = s * 0.048
    let angle: CGFloat = .pi / 4
    let dotCenter = NSPoint(x: center.x + cos(angle) * s * 0.21, y: center.y + sin(angle) * s * 0.21)
    let goldDot = NSBezierPath(ovalIn: NSRect(x: dotCenter.x - dotR, y: dotCenter.y - dotR, width: dotR * 2, height: dotR * 2))
    NSColor(calibratedRed: 0.85, green: 0.72, blue: 0.30, alpha: 1.0).setFill()
    goldDot.fill()

    // Central white radar ping
    let coreR = s * 0.09
    let core = NSBezierPath(ovalIn: NSRect(x: center.x - coreR, y: center.y - coreR, width: coreR * 2, height: coreR * 2))
    NSColor.white.setFill()
    core.fill()

    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

for (name, px) in specs {
    let data = renderIcon(size: px)
    try data.write(to: iconsetURL.appendingPathComponent(name))
}
print("Generated AppIcon.iconset")
