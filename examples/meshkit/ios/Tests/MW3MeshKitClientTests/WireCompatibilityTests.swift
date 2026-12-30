import CryptoKit
import MeshKit
import XCTest
@testable import MW3MeshKitClient

/// Checks this client against envelopes signed by MeshKit's Python SDK (`make_fixture.py`).
/// CryptoKit's Ed25519 signatures are randomized, so signatures are verified, not compared.
final class WireCompatibilityTests: XCTestCase {
    private struct Fixture: Decodable {
        let callerPublicKey, receiptPublicKey, canonicalPayload: String
        let payload: [String: String]
        let requestEnvelope, requestSigningInput, receiptEnvelope, receiptSigningInput: String
    }

    // Public test seed, the same as in make_fixture.py.
    private let callerKey = try! Curve25519.Signing.PrivateKey(rawRepresentation: Data(repeating: 1, count: 32))
    private var fixture: Fixture!
    private var client: MeshAgentClient!

    override func setUpWithError() throws {
        let url = try XCTUnwrap(
            Bundle.module.url(forResource: "python-wire", withExtension: "json", subdirectory: "Fixtures")
        )
        fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: url))
        client = try makeClient(receiptPublicKey: fixture.receiptPublicKey)
    }

    private func makeClient(receiptPublicKey: String) throws -> MeshAgentClient {
        try MeshAgentClient(
            endpoint: URL(string: "http://127.0.0.1:1")!, receiptPublicKey: receiptPublicKey, privateKey: callerKey
        )
    }

    private func senderTrust() -> MeshSenderTrust {
        MeshSenderTrust(
            callerAppId: MeshIDs.callerAppID, callerBundleId: MeshIDs.callerBundleID, teamId: "",
            requestSigningAlgorithm: "Ed25519", requestSigningKeyId: MeshIDs.callerKeyID,
            publicKey: fixture.callerPublicKey
        )
    }

    private func json(_ envelope: String) throws -> NSDictionary {
        let data = try XCTUnwrap(Data(base64Encoded: envelope))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? NSDictionary)
    }

    // MARK: Requests

    func testIDsMatchThePythonSide() throws {
        let python = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().appendingPathComponent("../../../mesh_ids.py").standardized
        let source = try String(contentsOf: python, encoding: .utf8)
        for (name, value) in [
            "TARGET_APP_ID": MeshIDs.targetAppID, "TARGET_BUNDLE_ID": MeshIDs.targetBundleID,
            "RECEIPT_KEY_ID": MeshIDs.receiptKeyID, "CALLER_APP_ID": MeshIDs.callerAppID,
            "CALLER_BUNDLE_ID": MeshIDs.callerBundleID, "CALLER_KEY_ID": MeshIDs.callerKeyID,
            "QUOTE": MeshIDs.quote, "CONVERT": MeshIDs.convert, "STATUS": MeshIDs.status,
        ] {
            XCTAssertTrue(source.contains("\n\(name) = \"\(value)\""), name)
        }
    }

    func testSameSeedGivesTheSamePublicKey() {
        XCTAssertEqual(callerKey.publicKey.rawRepresentation.base64EncodedString(), fixture.callerPublicKey)
    }

    func testPythonRequestIsReadIdentically() throws {
        let request = try MeshRequest.decodedFromURLScheme(fixture.requestEnvelope)
        XCTAssertEqual(request.payload, fixture.payload)
        XCTAssertEqual(request.payloadHash, MeshRequestPayloadHasher.hash(for: request))
        XCTAssertEqual(
            String(decoding: MeshRequestPayloadHasher.canonicalData(for: request.payload, nonce: request.nonce), as: UTF8.self),
            fixture.canonicalPayload
        )
        XCTAssertEqual(String(decoding: request.signingInputData(), as: UTF8.self), fixture.requestSigningInput)
        try MeshSignedRequestCrypto.verifySignature(for: request, trust: senderTrust())
    }

    /// The bytes can differ (Swift escapes "/"), but the JSON values must be the same.
    func testSwiftEnvelopeHasTheSameJSONAsPython() throws {
        let encoded = try MeshRequest.decodedFromURLScheme(fixture.requestEnvelope).encodedForURLScheme()
        XCTAssertEqual(try json(encoded), try json(fixture.requestEnvelope))
    }

    func testToolCallCarriesASignedRequest() throws {
        let request = try client.sign(MeshIDs.convert, fixture.payload)
        try MeshSignedRequestCrypto.verifySignature(for: request, trust: senderTrust())
        XCTAssertNotEqual(request.nonce, try client.sign(MeshIDs.convert, fixture.payload).nonce)

        let body = try ToolCall.body(for: request, arguments: request.payload, id: "1")
        XCTAssertEqual(body["method"] as? String, "tools/call")
        let params = try XCTUnwrap(body["params"] as? [String: Any])
        XCTAssertEqual(params["name"] as? String, MeshIDs.convert)
        XCTAssertEqual(params["arguments"] as? [String: String], fixture.payload)
        let meta = try XCTUnwrap(params["_meta"] as? [String: Any])
        let trust = try XCTUnwrap(meta["ai.meshkit/trust"] as? [String: String])
        XCTAssertEqual(try MeshRequest.decodedFromURLScheme(XCTUnwrap(trust["mesh_request"])), request)
        XCTAssertEqual(
            ToolCall.headers(method: "tools/call", tool: MeshIDs.convert),
            [
                "Content-Type": "application/json", "MCP-Protocol-Version": "2026-07-28",
                "Mcp-Method": "tools/call", "Mcp-Name": MeshIDs.convert,
            ]
        )
    }

    // MARK: Receipts

    private func verify(
        _ envelope: String, for request: MeshRequest? = nil, with client: MeshAgentClient? = nil,
        maxAgeSeconds: TimeInterval = .infinity  // The fixture has a fixed date.
    ) throws -> MeshReceipt {
        try (client ?? self.client).verify(
            .decodedFromURLScheme(envelope),
            for: request ?? .decodedFromURLScheme(fixture.requestEnvelope),
            maxAgeSeconds: maxAgeSeconds
        )
    }

    /// The fixture's receipt with one field changed and the signature left alone.
    private func receipt(changing keyPath: String, to value: String) throws -> String {
        let object = try XCTUnwrap(json(fixture.receiptEnvelope).mutableCopy() as? NSMutableDictionary)
        let keys = keyPath.split(separator: ".").map(String.init)
        if keys.count == 2 {
            let nested = try XCTUnwrap((object[keys[0]] as? NSDictionary)?.mutableCopy() as? NSMutableDictionary)
            XCTAssertNotNil(nested[keys[1]])
            nested[keys[1]] = value
            object[keys[0]] = nested
        } else {
            XCTAssertNotNil(object[keyPath])
            object[keyPath] = value
        }
        return try JSONSerialization.data(withJSONObject: object).base64EncodedString()
    }

    private func assertFails(
        _ expected: MeshKitValidationError, line: UInt = #line, _ body: () throws -> MeshReceipt
    ) {
        XCTAssertThrowsError(try body(), line: line) {
            XCTAssertEqual($0 as? MeshKitValidationError, expected, line: line)
        }
    }

    func testPythonReceiptVerifies() throws {
        let receipt = try verify(fixture.receiptEnvelope)
        XCTAssertEqual(receipt.result["state"], "SETTLED")
        XCTAssertEqual(String(decoding: receipt.signingInputData(), as: UTF8.self), fixture.receiptSigningInput)
    }

    func testTamperedReceiptIsRejected() throws {
        let invalid = MeshKitValidationError.signatureMismatch("invalid receipt signature")
        for (field, value) in [
            ("status", "refused"), ("result.state", "FAILED"), ("receiptId", "rcpt-other"),
            ("nonce", "nonce-other"), ("timestamp", "2026-01-02T03:04:07Z"),
        ] {
            let tampered = try receipt(changing: field, to: value)
            assertFails(invalid) { try verify(tampered) }
        }
    }

    func testReceiptForAnotherRequestIsRejected() throws {
        let other = try client.sign(MeshIDs.convert, fixture.payload)
        assertFails(.receiptCorrelationMismatch) { try verify(fixture.receiptEnvelope, for: other) }
        for (field, value) in [
            ("requestId", "req-other"), ("capabilityId", MeshIDs.status),
            ("requestPayloadHash.value", String(repeating: "0", count: 64)),
        ] {
            let tampered = try receipt(changing: field, to: value)
            assertFails(.receiptCorrelationMismatch) { try verify(tampered) }
        }
    }

    func testReceiptFromAnotherSignerIsRejected() throws {
        let wrongKey = try makeClient(receiptPublicKey: fixture.callerPublicKey)
        assertFails(.signatureMismatch("invalid receipt signature")) {
            try verify(fixture.receiptEnvelope, with: wrongKey)
        }
        let otherTarget = try receipt(changing: "targetAppId", to: "app.other")
        assertFails(.targetIdentityMismatch) { try verify(otherTarget) }
    }

    func testOldReceiptIsRejected() {
        assertFails(.staleTimestamp) { try verify(fixture.receiptEnvelope, maxAgeSeconds: 300) }
    }

    // MARK: Responses and configuration

    func testAdapterErrorIsReportedAsRejection() {
        let response = #"{"jsonrpc":"2.0","id":"1","error":{"code":-32602,"message":"m","data":{"meshkit":{"code":"replay_detected"}}}}"#
        XCTAssertThrowsError(try ToolCall.result(from: Data(response.utf8), id: "1")) {
            XCTAssertEqual($0 as? MeshClientError, .rejected(code: "replay_detected", message: "m"))
        }
    }

    func testResultWithoutAReceiptIsRejected() {
        XCTAssertThrowsError(try ToolCall.receipt(from: ["structuredContent": ["state": "SETTLED"]])) {
            XCTAssertEqual($0 as? MeshClientError, .invalidResponse("no MeshKit receipt"))
        }
    }

    func testPlainHTTPIsOnlyAllowedOnLoopback() {
        XCTAssertThrowsError(try MeshAgentClient(
            endpoint: URL(string: "http://example.com")!, receiptPublicKey: fixture.receiptPublicKey, privateKey: callerKey
        ))
    }
}
