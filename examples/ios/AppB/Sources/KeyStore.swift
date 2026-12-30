import Foundation
import Security

/// Keeps the demo private key in App B's Keychain. It is never logged, displayed or sent.
enum KeyStore {
    private static let item: [CFString: Any] = [
        kSecClass: kSecClassGenericPassword,
        kSecAttrService: "com.kairose.mobileweb3.demo.wallet",
        kSecAttrAccount: "demo-owner-key",
    ]

    static func loadOrCreate() throws -> String {
        var found: CFTypeRef?
        let query = item.merging([kSecReturnData: true]) { $1 }
        switch SecItemCopyMatching(query as CFDictionary, &found) {
        case errSecSuccess:
            guard let data = found as? Data, data.count == 32 else { throw WalletError("The stored demo key is damaged.") }
            return hex(data)
        case errSecItemNotFound:
            return try create()
        case let status:
            throw WalletError("Keychain read failed (\(status)).")
        }
    }

    private static func create() throws -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
            throw WalletError("Could not generate a demo key.")
        }
        let key = Data(bytes)
        let attributes = item.merging([
            kSecValueData: key,
            kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        ]) { $1 }
        let status = SecItemAdd(attributes as CFDictionary, nil)
        guard status == errSecSuccess else { throw WalletError("Keychain write failed (\(status)).") }
        return hex(key)
    }

    private static func hex(_ data: Data) -> String { "0x" + data.map { String(format: "%02x", $0) }.joined() }
}
