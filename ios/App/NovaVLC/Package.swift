// swift-tools-version: 5.9
import PackageDescription

// VLC pour iPad (MobileVLCKit de VideoLAN). Le dossier MobileVLCKit.xcframework n'est pas dans le dépôt :
// il est téléchargé, vérifié et allégé par la fabrication GitHub (.github/workflows/ipad.yml).
let package = Package(
    name: "NovaVLC",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "NovaVLC", targets: ["MobileVLCKit"])
    ],
    targets: [
        .binaryTarget(name: "MobileVLCKit", path: "MobileVLCKit.xcframework")
    ]
)
