// swift-tools-version: 5.9
import PackageDescription

// Run fetch-meshkit.sh first: it creates .meshkit-src.
let package = Package(
    name: "MW3MeshKitClient",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [
        .library(name: "MW3MeshKitClient", targets: ["MW3MeshKitClient"]),
        .executable(name: "mw3-meshkit-agent", targets: ["mw3-meshkit-agent"]),
    ],
    dependencies: [
        .package(path: ".meshkit-src/meshkit-ios"),
    ],
    targets: [
        .target(
            name: "MW3MeshKitClient",
            dependencies: [.product(name: "MeshKit", package: "meshkit-ios")]
        ),
        .executableTarget(name: "mw3-meshkit-agent", dependencies: ["MW3MeshKitClient"]),
        .testTarget(
            name: "MW3MeshKitClientTests",
            dependencies: ["MW3MeshKitClient"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
