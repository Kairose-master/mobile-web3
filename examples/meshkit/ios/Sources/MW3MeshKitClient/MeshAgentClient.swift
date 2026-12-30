import CryptoKit
import Foundation
@_exported import MeshKit

public enum MeshClientError: Error, Equatable, CustomStringConvertible {
    /// The adapter's trust layer rejected the call. This answer is not signed.
    case rejected(code: String, message: String)
    case invalidResponse(String)
    case invalidConfiguration(String)

    public var description: String {
        switch self {
        case .rejected(let code, let message): return "rejected by the adapter: \(code) (\(message))"
        case .invalidResponse(let reason): return "invalid response: \(reason)"
        case .invalidConfiguration(let reason): return "invalid configuration: \(reason)"
        }
    }
}

/// Calls the MeshKit adapter in `examples/meshkit` as the agent app.
///
/// A call returns only after its receipt has been verified: the adapter's pinned key signed
/// it, and it answers this exact request. The status can still be `refused`, `failed`,
/// `pending` or `unknown`, so callers must check it.
///
/// The key here identifies the agent's app. It cannot approve a conversion; only the
/// owner's EIP-712 signature inside `conversion_request_json` can.
///
/// If `convert` throws after sending, the conversion may still have settled. Check `status`,
/// or retry with the same JSON and idempotency key.
public final class MeshAgentClient: Sendable {
    private let endpoint: URL
    private let caller: MeshIdentity
    private let signer: MeshRequestSigner
    private let receiptTrust: MeshReceiptTrust
    private let session: URLSession

    /// - Parameters:
    ///   - endpoint: HTTPS, or plain HTTP on loopback only.
    ///   - receiptPublicKey: the adapter's Ed25519 receipt key (raw, base64), pinned by the app.
    ///   - installID: a stable ID for this installation. Defaults to a new one.
    public init(
        endpoint: URL,
        receiptPublicKey: String,
        privateKey: Curve25519.Signing.PrivateKey,
        installID: String = "install-\(UUID().uuidString.lowercased())"
    ) throws {
        let loopback = ["127.0.0.1", "localhost", "::1", "[::1]"].contains(endpoint.host ?? "")
        guard endpoint.scheme == "https" || (endpoint.scheme == "http" && loopback) else {
            throw MeshClientError.invalidConfiguration("the adapter URL must use HTTPS, or HTTP on loopback")
        }
        guard Data(base64Encoded: receiptPublicKey)?.count == 32 else {
            throw MeshClientError.invalidConfiguration("the receipt public key must be 32 bytes in base64")
        }
        self.endpoint = endpoint
        caller = MeshIdentity(
            appId: MeshIDs.callerAppID,
            installId: installID,
            bundleId: MeshIDs.callerBundleID,
            publicKeyId: MeshIDs.callerKeyID
        )
        signer = .ed25519(keyId: MeshIDs.callerKeyID, privateKey: privateKey)
        receiptTrust = MeshReceiptTrust(
            targetAppId: MeshIDs.targetAppID,
            targetBundleId: MeshIDs.targetBundleID,
            receiptSigningAlgorithm: "Ed25519",
            receiptSigningKeyId: MeshIDs.receiptKeyID,
            publicKey: receiptPublicKey
        )
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 60
        configuration.connectionProxyDictionary = [:]  // Signed requests go only to the endpoint.
        session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }

    deinit { session.finishTasksAndInvalidate() }

    // MARK: Capabilities

    /// Tool names from `tools/list`. This list is not signed.
    public func listTools() async throws -> [String] {
        let id = UUID().uuidString
        let result = try await post(
            ["jsonrpc": "2.0", "id": id, "method": "tools/list"],
            headers: ToolCall.headers(method: "tools/list"),
            id: id
        )
        guard let tools = result["tools"] as? [[String: Any]] else {
            throw MeshClientError.invalidResponse("no tool list")
        }
        return tools.compactMap { $0["name"] as? String }
    }

    public func quote(userID: String, direction: String, amountIn: String) async throws -> MeshReceipt {
        try await call(MeshIDs.quote, ["user_id": userID, "direction": direction, "amount_in": amountIn])
    }

    /// Reuse `idempotencyKey` only to retry the same `conversionRequestJSON`.
    public func convert(conversionRequestJSON: String, idempotencyKey: String) async throws -> MeshReceipt {
        try await call(
            MeshIDs.convert,
            ["conversion_request_json": conversionRequestJSON, "idempotency_key": idempotencyKey]
        )
    }

    /// `completed` means that the lookup worked. The outcome is in `result["state"]`.
    public func status(conversionID: String) async throws -> MeshReceipt {
        try await call(MeshIDs.status, ["conversion_id": conversionID])
    }

    // MARK: Signing and sending

    public func call(_ capability: String, _ payload: [String: String]) async throws -> MeshReceipt {
        try await send(sign(capability, payload))
    }

    /// A signed request with a new request ID, nonce and timestamp. It can be sent once.
    public func sign(_ capability: String, _ payload: [String: String]) throws -> MeshRequest {
        let unsigned = MeshRequest(
            requestId: "req-\(UUID().uuidString.lowercased())",
            caller: caller,
            target: MeshCapability(
                targetBundleId: MeshIDs.targetBundleID, capabilityId: capability, version: "1.0"
            ),
            payload: payload,
            nonce: UUID().uuidString.lowercased(),
            timestamp: ISO8601DateFormatter().string(from: Date()),
            signature: MeshSignature(algorithm: signer.algorithm, keyId: signer.keyId, value: "")
        )
        return try MeshSignedRequestCrypto.sign(unsigned, signer: signer)
    }

    /// Sends a signed request and returns its verified receipt.
    /// - Parameter arguments: replaces the signed arguments, to show that tampering is rejected.
    public func send(_ request: MeshRequest, arguments: [String: String]? = nil) async throws -> MeshReceipt {
        let id = UUID().uuidString
        let result = try await post(
            ToolCall.body(for: request, arguments: arguments ?? request.payload, id: id),
            headers: ToolCall.headers(method: "tools/call", tool: request.target.capabilityId),
            id: id
        )
        return try verify(ToolCall.receipt(from: result), for: request)
    }

    /// Checks the receipt with MeshKit: request ID, capability and payload hash must match the
    /// request, and the target's identity, key, signature and timestamp must be valid.
    func verify(
        _ receipt: MeshReceipt, for request: MeshRequest, maxAgeSeconds: TimeInterval = 300
    ) throws -> MeshReceipt {
        let pending = MeshPendingReceiptStore()
        let token = pending.register(request: request)
        return try pending.consumeVerified(
            receipt, expectedToken: token, trust: receiptTrust, maxAgeSeconds: maxAgeSeconds
        )
    }

    private func post(_ body: [String: Any], headers: [String: String], id: String) async throws -> [String: Any] {
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        let (data, _) = try await session.data(for: request)
        return try ToolCall.result(from: data, id: id)
    }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(
        _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
    ) {
        completionHandler(nil)
    }
}
