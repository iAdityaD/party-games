// swift-tools-version: 5.9
import PackageDescription

// Google Nearby Connections for iOS talks to the Android version, so iPhones
// and Android phones can play together with no internet.
let package = Package(
    name: "PgNearby",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "PgNearby", targets: ["PgNearbyPlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../ios/App/CapApp-SPM/symlinks/capacitor-ios"),
        .package(url: "https://github.com/google/nearby.git", revision: "a4007885792c7aeb3253fe138927d8a7f0e0e9a1")
    ],
    targets: [
        .target(
            name: "PgNearbyPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios"),
                .product(name: "NearbyConnections", package: "nearby")
            ],
            path: "ios/Sources/PgNearbyPlugin")
    ]
)
