#if MW3_MESHKIT
import CryptoKit
import Foundation
import MW3MeshKitClient

/// Only the quote, signed conversion and deliberate replay travel over MeshKit.
/// The local HTTP server supplies wallet-payload formatting and balance display.
@MainActor
final class MeshDemoTransport: DemoTransport {
    let meshKitEnabled = true
    private let client: MeshAgentClient?
    private let http = HTTPTransport()
    private var settledConversion: (id: String, json: String)?

    init(environment env: [String: String]) {
        if let endpoint = env["MW3_MESHKIT_URL"].flatMap(URL.init(string:)),
           let receiptKey = env["MW3_MESHKIT_RECEIPT_KEY"],
           let seed = env["MW3_MESHKIT_CALLER_SEED"].flatMap({ Data(base64Encoded: $0) }),
           let key = try? Curve25519.Signing.PrivateKey(rawRepresentation: seed) {
            client = try? MeshAgentClient(endpoint: endpoint, receiptPublicKey: receiptKey, privateKey: key)
        } else {
            client = nil
        }
    }

    func send(_ method: String, _ path: String, body: Data?) async throws -> Data {
        guard ["demo/request", "demo/submit", "demo/replay"].contains(path) else {
            return try await http.send(method, path, body: body)
        }
        // Never silently downgrade an enabled MeshKit session to plain HTTP.
        guard let client else {
            throw DemoError(name: "MeshKitConfiguration", message: "Configure the adapter URL, receipt key and caller seed.")
        }
        let input = try object(body)
        switch path {
        case "demo/request":
            settledConversion = nil
            guard let amount = input["amountIn"] as? String else { throw invalidResponse() }
            let receipt = try await client.quote(userID: "user-demo", direction: "outbound", amountIn: amount)
            try requireCompleted(receipt)
            guard let json = receipt.result["quote_json"], receipt.result["amount_in"] == amount else {
                throw invalidResponse()
            }
            let raw = try await post("demo/mesh/approval", ["quote": try object(Data(json.utf8))])
            let payload = try JSONDecoder().decode(WalletBinding.self, from: raw)
            guard let quoteHash = receipt.result["quote_hash"], payload.approval.message.quoteHash == quoteHash,
                  String(payload.approval.domain.chainId) == receipt.result["chain_id"],
                  payload.approval.domain.verifyingContract.lowercased() == receipt.result["verifying_contract"]?.lowercased() else {
                throw invalidResponse()
            }
            return raw

        case "demo/submit":
            guard let message = input["message"] as? [String: Any], let id = message["conversionId"] as? String else {
                throw invalidResponse()
            }
            let idBody = ["conversionId": id]
            var conversion = try object(await post("demo/mesh/template", idBody))
            conversion["approval"] = input
            let json = String(decoding: try JSONSerialization.data(withJSONObject: conversion, options: .sortedKeys), as: UTF8.self)
            let receipt = try await client.convert(conversionRequestJSON: json, idempotencyKey: id.lowercased())
            try requireCompleted(receipt)
            guard receipt.result["state"] == "SETTLED", receipt.result["partner_receipt_verified"] == "true",
                  receipt.result["conversion_id"]?.lowercased() == id.lowercased(), let hash = receipt.result["tx_hash"] else {
                throw invalidResponse()
            }
            let raw = try await post("demo/mesh/settlement", idBody)
            let outcome = try JSONDecoder().decode(Settlement.self, from: raw)
            guard outcome.txHash.lowercased() == hash.lowercased() else { throw invalidResponse() }
            settledConversion = (id, json)
            return raw

        default: // demo/replay
            guard let saved = settledConversion, input["conversionId"] as? String == saved.id else {
                throw DemoError(name: "NotSettled", message: "No verified settlement is available to replay.")
            }
            // A fresh MeshKit nonce delivers the SAME signed owner approval. The replay key
            // selects an actual contract replay, not a partner idempotency cache hit.
            let receipt = try await client.convert(conversionRequestJSON: saved.json, idempotencyKey: "replay-" + saved.id.lowercased())
            guard receipt.status == "refused", receipt.result["error_code"] == "MW3_NONCE_REPLAY",
                  receipt.result["error_detail"] == "NonceAlreadyUsed" else { throw invalidResponse() }
            let state = try JSONDecoder().decode(DemoState.self, from: await http.send("GET", "demo/state", body: nil))
            return try JSONSerialization.data(withJSONObject: [
                "status": "refused", "error": "NonceAlreadyUsed", "conversionId": saved.id,
                "pointsFormatted": state.pointsFormatted, "ownerOkrwFormatted": state.ownerOkrwFormatted,
            ])
        }
    }

    private struct WalletBinding: Decodable {
        struct Approval: Decodable {
            struct Domain: Decodable { let chainId: Int; let verifyingContract: String }
            struct Message: Decodable { let quoteHash: String }
            let domain: Domain
            let message: Message
        }
        let approval: Approval
    }

    private func requireCompleted(_ receipt: MeshReceipt) throws {
        guard receipt.status == "completed" else {
            throw DemoError(name: receipt.result["error_code"] ?? "MeshKit \(receipt.status)",
                            message: receipt.result["error_detail"] ?? "The adapter did not confirm success.")
        }
    }

    private func post(_ path: String, _ fields: [String: Any]) async throws -> Data {
        try await http.send("POST", path, body: JSONSerialization.data(withJSONObject: fields))
    }

    private func object(_ data: Data?) throws -> [String: Any] {
        guard let data, let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw invalidResponse()
        }
        return json
    }

    private func invalidResponse() -> DemoError {
        DemoError(name: "MeshKitResponse", message: "The adapter and local demo did not confirm the expected outcome.")
    }
}
#endif
