/// Identities agreed with the adapter out of band. Must match `examples/meshkit/mesh_ids.py`;
/// a test compares them. Contains no keys.
public enum MeshIDs {
    public static let targetAppID = "app.mobile-web3.partner-adapter"
    public static let targetBundleID = "dev.mobile-web3.example.partner-adapter"
    public static let receiptKeyID = "partner-adapter-receipt-ed25519"

    public static let callerAppID = "app.mobile-web3.agent"
    public static let callerBundleID = "dev.mobile-web3.example.agent"
    public static let callerKeyID = "agent-request-ed25519"

    public static let quote = "mobileweb3.quote"
    public static let convert = "mobileweb3.convert"
    public static let status = "mobileweb3.status"
}
