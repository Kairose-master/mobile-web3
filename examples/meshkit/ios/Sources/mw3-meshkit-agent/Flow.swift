import Foundation
import MW3MeshKitClient

/// The same steps as `run_flow` in `examples/meshkit/agent_caller.py`, including the calls
/// that must be refused. Throws if any step does not go as expected.
func runFlow(_ client: MeshAgentClient) async throws {
    print("0. Discover the adapter's tools")
    let tools = try await client.listTools()
    try expect(Set(tools) == [MeshIDs.quote, MeshIDs.convert, MeshIDs.status], "unexpected tools: \(tools)")
    print("   \(tools.joined(separator: ", "))")

    print("a. Request a quote")
    let quote = try await client.quote(userID: "user-demo", direction: "outbound", amountIn: "1000")
    try expect(quote.status == "completed", "quote failed: \(quote.result)")
    let quoteJSON = try field("quote_json", of: quote)
    print("   verified receipt \(quote.receiptId)")
    print("   \(try field("quote_id", of: quote)): \(try field("amount_in", of: quote))"
        + " -> \(try field("amount_out", of: quote)) minor units")

    print("b. Submit the conversion without the owner's approval")
    let unapproved = try await client.convert(
        conversionRequestJSON: requestWithoutApproval(quoteJSON: quoteJSON), idempotencyKey: UUID().uuidString
    )
    try expectRefusal(unapproved, "MW3_INVALID_SCHEMA")
    try expect(
        try field("error_detail", of: unapproved).contains("approval"), "refusal is not about the missing approval"
    )

    print("c. Ask the owner's wallet to approve, then submit again")
    let approved = try askOwner(quoteJSON: quoteJSON)
    let settledRequest = try client.sign(
        MeshIDs.convert, ["conversion_request_json": approved, "idempotency_key": UUID().uuidString]
    )
    let settled = try await client.send(settledRequest)
    try expect(
        settled.status == "completed" && settled.result["state"] == "SETTLED",
        "conversion did not settle: \(settled.status) \(settled.result)"
    )
    let conversionID = try field("conversion_id", of: settled)
    print("   verified receipt \(settled.receiptId): \(settled.status)")
    print("   conversion \(conversionID): SETTLED")
    print("   partner receipt \(try field("receipt_id", of: settled))")
    print("   transaction: \(settled.result["tx_hash"] ?? "none (the reference partner simulates settlement)")")

    print("d. Replay the same MeshKit request")
    try await expectRejection("replay_detected") { try await client.send(settledRequest) }

    print("e. Reuse the owner's approval in a new MeshKit request")
    try expectRefusal(
        await client.convert(conversionRequestJSON: approved, idempotencyKey: UUID().uuidString), "MW3_NONCE_REPLAY"
    )

    print("f. Change the arguments after signing")
    let request = try client.sign(
        MeshIDs.quote, ["user_id": "user-demo", "direction": "outbound", "amount_in": "1000"]
    )
    let tampered = request.payload.merging(["amount_in": "999999"]) { $1 }
    try await expectRejection("payload_hash_mismatch") { try await client.send(request, arguments: tampered) }

    print("g. Look up the conversion")
    let status = try await client.status(conversionID: conversionID)
    try expect(
        status.status == "completed" && status.result["state"] == "SETTLED", "unexpected: \(status.result)"
    )
    print("   SETTLED")
}

struct FlowError: Error, CustomStringConvertible {
    let description: String
}

private func expect(_ condition: Bool, _ message: String) throws {
    if !condition { throw FlowError(description: message) }
}

private func field(_ name: String, of receipt: MeshReceipt) throws -> String {
    guard let value = receipt.result[name] else { throw FlowError(description: "receipt has no \(name)") }
    return value
}

private func expectRefusal(_ receipt: MeshReceipt, _ code: String) throws {
    let actual = receipt.result["error_code"] ?? "no error code"
    try expect(receipt.status == "refused" && actual == code, "expected \(code), got \(receipt.status) \(actual)")
    print("   refused by the partner: \(actual) (\(receipt.result["error_detail"] ?? ""))")
}

private func expectRejection(_ expected: String, _ send: () async throws -> MeshReceipt) async throws {
    let receipt: MeshReceipt
    do {
        receipt = try await send()
    } catch MeshClientError.rejected(let code, let message) {
        try expect(code == expected, "expected \(expected), got \(code): \(message)")
        print("   rejected by MeshKit: \(code) (\(message))")
        return
    }
    throw FlowError(description: "expected MeshKit to reject the call, got a \(receipt.status) receipt")
}

/// The most an agent can build alone: every ConversionRequest field except the approval.
private func requestWithoutApproval(quoteJSON: String) throws -> String {
    guard let quote = try JSONSerialization.jsonObject(with: Data(quoteJSON.utf8)) as? [String: Any] else {
        throw FlowError(description: "quote_json is not an object")
    }
    let copied = [
        "protocolVersion", "partnerId", "quoteId", "quoteHash", "direction", "userId", "amountIn", "amountOut",
    ]
    var request = quote.filter { copied.contains($0.key) }
    request["conversionId"] = "0x" + (0..<32).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
    request["agentId"] = "agent.conformance"
    request["recipient"] = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"  // The demo owner's public address.
    request["requestedAt"] = Int(Date().timeIntervalSince1970)
    return String(decoding: try JSONSerialization.data(withJSONObject: request), as: UTF8.self)
}

/// Hands the quote to the owner's wallet, a separate process, and returns the signed request.
private func askOwner(quoteJSON: String) throws -> String {
    #if os(macOS)
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    process.arguments = ["node", "--import", "tsx", "examples/meshkit/owner_sign.ts"]
    // The wallet has no use for the agent's key, so do not pass it on.
    process.environment = ProcessInfo.processInfo.environment.filter { !$0.key.hasPrefix("MESHKIT_") }
    let input = Pipe(), output = Pipe()
    process.standardInput = input
    process.standardOutput = output
    try process.run()
    let timeout = DispatchWorkItem { process.terminate() }
    DispatchQueue.global().asyncAfter(deadline: .now() + 60, execute: timeout)
    defer { timeout.cancel() }
    try input.fileHandleForWriting.write(contentsOf: Data(quoteJSON.utf8))
    try input.fileHandleForWriting.close()
    let data = output.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    guard process.terminationStatus == 0 else {
        throw FlowError(description: "owner_sign.ts failed; run this from the repository root")
    }
    return String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
    #else
    throw FlowError(description: "the demo wallet runs only on macOS")
    #endif
}
