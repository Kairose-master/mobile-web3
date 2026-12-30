import Foundation

// Test-only stub. It is never compiled into the app.
final class Stub: DemoTransport {
    var calls: [(path: String, body: Data?)] = []
    var replies: [String: Data] = [:]
    var failure: Error?
    func send(_ method: String, _ path: String, body: Data?) async throws -> Data {
        calls.append((path, body))
        await Task.yield()
        if let failure { throw failure }
        return replies[path]!
    }
    func count(_ path: String) -> Int { calls.filter { $0.path == path }.count }
}

var failures = 0
func expect(_ ok: Bool, _ name: String) {
    print((ok ? "ok   " : "FAIL ") + name)
    if !ok { failures += 1 }
}

let id = "0x" + String(repeating: "ab", count: 32)
let sig = "0x" + String(repeating: "1", count: 130)
// Unusual order, spacing and escapes prove the bytes are not re-encoded.
let fields = #""scheme" : "eip712", "domain":{"name":"a\/b, \"}{","chainId":31337},"message":{"nonce":"7","conversionId":"\#(id)"}"#
let quote = Data("""
{"conversionId":"\(id)","partnerName":"Example Partner","amountInFormatted":"20,000","amountOutFormatted":"1,000",\
"rate":"20 points = 1 OKRW","recipient":"0x01","deadline":1800000000, "approval": {\(fields)} }
""".utf8)
let signed = "{\(fields), \"signature\":\"\(sig)\"}"
func callback(_ json: String) -> URL {
    URL(string: "mw3-partner://callback?payload=" + Base64URL.encode(Data(json.utf8)))!
}
let approve = callback("{\"decision\":\"approved\",\"conversionId\":\"\(id)\",\"approval\": \(signed) }")
let reject = callback("{\"decision\":\"rejected\",\"conversionId\":\"\(id)\"}")
let tail = "\"conversionId\":\"\(id)\",\"pointsFormatted\":\"180,000\",\"ownerOkrwFormatted\":\"1,000\"}"

@MainActor func setup() -> (Stub, UserDefaults, () -> PartnerModel, () -> URL?) {
    let suite = "mw3-tests-\(UUID().uuidString)"
    let store = UserDefaults(suiteName: suite)!
    let stub = Stub()
    stub.replies = [
        "demo/request": quote,
        "demo/submit": Data(("{\"status\":\"settled\",\"blockNumber\":\"3\",\"txHash\":\"0x" + String(repeating: "c", count: 64) + "\"," + tail).utf8),
        "demo/reject": Data(("{\"status\":\"rejected\"," + tail).utf8),
        "demo/replay": Data(("{\"status\":\"refused\",\"error\":\"NonceAlreadyUsed\"," + tail).utf8),
    ]
    var opened: URL?
    return (stub, store, { PartnerModel(transport: stub, store: store) { opened = $0; return true } }, { opened })
}

for n in 0..<5 {
    let d = Data(repeating: 0xFB, count: n + 1)
    expect(Base64URL.decode(Base64URL.encode(d)) == d, "base64url round trip \(n + 1)")
}
expect(RawJSON.member("a", in: Data(#"{"a":1,"a":2}"#.utf8)) == nil, "duplicate key refused")

do { // Warm start, simultaneous duplicate, then replay
    let (stub, _, make, opened) = setup()
    let m = make()
    await m.requestConversion()
    expect(m.status == .quoted, "quote received")
    await m.sendToWallet()
    let sent = opened()!.absoluteString.replacingOccurrences(of: "mw3-wallet://approve?payload=", with: "")
    expect(Base64URL.decode(sent) == quote, "exact quote bytes sent to wallet")
    async let first: Void = m.handle(url: approve)
    async let second: Void = m.handle(url: approve)
    _ = await (first, second)
    expect(stub.count("demo/submit") == 1, "simultaneous duplicate submits once")
    expect(stub.calls.last?.body == Data(signed.utf8), "exact signed approval bytes submitted")
    expect(m.status == .settled, "settled")
    await m.handle(url: reject)
    expect(m.status == .settled && stub.count("demo/reject") == 0, "late contradictory callback ignored")
    await m.replay()
    expect(m.status == .refused && m.refusal?.error == "NonceAlreadyUsed" && m.balancesUnchanged, "replay refused")
}
do { // Cold start, and duplicate after another relaunch
    let (stub, _, make, _) = setup()
    await make().requestConversion()
    let cold = make()
    await cold.handle(url: approve)
    expect(cold.status == .settled, "cold start settles")
    let again = make()
    await again.handle(url: approve)
    expect(stub.count("demo/submit") == 1 && again.status == .ready, "duplicate ignored after relaunch")
}
do {
    let (stub, _, make, _) = setup()
    let m = make()
    await m.requestConversion()
    let changed = signed.replacingOccurrences(of: "\"nonce\":\"7\"", with: "\"nonce\":\"8\"")
    await m.handle(url: callback("{\"decision\":\"approved\",\"conversionId\":\"\(id)\",\"approval\":\(changed)}"))
    expect(m.status == .error && stub.count("demo/submit") == 0, "altered approval refused")
    await m.handle(url: reject)
    expect(m.status == .rejected && stub.count("demo/reject") == 1, "rejection reported")
}
do {
    let (stub, _, make, _) = setup()
    let m = make()
    await m.handle(url: approve)
    expect(m.status == .error && stub.calls.isEmpty, "unsolicited callback refused")
    await m.requestConversion()
    stub.failure = DemoError(name: "Down", message: "x")
    await m.handle(url: approve)
    expect(m.status == .error && m.settlement == nil && m.retryDecision != nil, "failed submit is an error")
    stub.failure = nil
    await m.retry()
    expect(m.status == .settled, "retry settles")
}
print(failures == 0 ? "All tests passed" : "\(failures) failed")
exit(failures == 0 ? 0 : 1)
