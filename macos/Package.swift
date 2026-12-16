// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "GrantRadar",
    platforms: [.macOS(.v13)],
    products: [
        .library(name: "GrantRadarCore", targets: ["GrantRadarCore"]),
        .executable(name: "GrantRadar", targets: ["GrantRadar"]),
    ],
    targets: [
        .target(
            name: "GrantRadarCore",
            path: "Sources/GrantRadarCore"
        ),
        .executableTarget(
            name: "GrantRadar",
            dependencies: ["GrantRadarCore"],
            path: "Sources/GrantRadar"
        ),
        .testTarget(
            name: "GrantRadarTests",
            dependencies: ["GrantRadarCore"],
            path: "Tests/GrantRadarTests"
        ),
    ]
)
