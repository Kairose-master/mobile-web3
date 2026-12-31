import Combine
import Foundation

enum Status: String {
    case ready = "Ready"
    case quoted = "Quote received"
    case settled = "Settled on-chain"
    case rejected = "Rejected by owner"
    case refused = "Replay refused"
    case error = "Error"
}

@MainActor
final class PartnerModel: ObservableObject {
    @Published private(set) var status = Status.ready
    @Published private(set) var points: String?
    @Published private(set) var okrw: String?
    @Published private(set) var owner: String?
    @Published private(set) var chainId: Int?
    @Published private(set) var stateLoaded = false
    @Published private(set) var quote: QuoteView?
    @Published private(set) var awaitingOwner = false
    @Published private(set) var settlement: Settlement?
    @Published private(set) var refusal: Refusal?
    @Published private(set) var balancesUnchanged = false
    @Published private(set) var activity: String?
    @Published private(set) var errorDetail: String?
    @Published private(set) var retryDecision: OwnerDecision?

    private let transport: DemoTransport
    private let store: UserDefaults
    private let open: (URL) async -> Bool
    private var generation = 0
    private var refreshFailed = false

    // The pending quote survives termination while the wallet is in front.
    private static let pendingKey = "pendingQuote"
    private static let handledKey = "handledConversionIds"

    init(transport: DemoTransport, store: UserDefaults, open: @escaping (URL) async -> Bool) {
        self.transport = transport
        self.store = store
        self.open = open
    }

    var busy: Bool { activity != nil }
    var meshKitEnabled: Bool { transport.meshKitEnabled }

    func refresh() async {
        guard !busy else { return }
        let started = generation
        do {
            let s: DemoState = try decode(await transport.send("GET", "demo/state", body: nil))
            guard started == generation else { return } // A newer action owns the balances.
            (points, okrw, owner, chainId) = (s.pointsFormatted, s.ownerOkrwFormatted, s.owner, s.chainId)
            stateLoaded = true
            if refreshFailed {
                refreshFailed = false
                status = .ready
                errorDetail = nil
            }
        } catch {
            guard started == generation else { return }
            if status == .ready || refreshFailed {
                refreshFailed = true
                fail(error)
            }
        }
    }

    func requestConversion() async {
        guard begin("Agent is requesting a quote…") else { return }
        defer { activity = nil }
        store.removeObject(forKey: Self.pendingKey)
        (quote, settlement, refusal, awaitingOwner) = (nil, nil, nil, false)
        do {
            let raw = try await transport.send("POST", "demo/request", body: Data(#"{"amountIn":"20000"}"#.utf8))
            let view: QuoteView = try decode(raw)
            guard RawJSON.member("approval", in: raw) != nil else {
                throw DemoError(name: "InvalidQuote", message: "The quote has no approval.")
            }
            store.set(raw, forKey: Self.pendingKey)
            quote = view
            awaitingOwner = true
            status = .quoted
        } catch { fail(error) }
    }

    func sendToWallet() async {
        guard !busy, awaitingOwner, let raw = store.data(forKey: Self.pendingKey) else { return }
        await openWallet("mw3-wallet://approve?payload=" + Base64URL.encode(raw))
    }

    func setUpWallet() async { await openWallet("mw3-wallet://setup") }

    func handle(url: URL) async {
        guard url.scheme?.lowercased() == "mw3-partner" else { return }
        guard url.host?.lowercased() == "callback" else {
            await refresh()
            return
        }
        do {
            let decision = try OwnerDecision.parse(url: url)
            var handled = store.stringArray(forKey: Self.handledKey) ?? []
            if handled.contains(decision.conversionId) { return }

            guard let raw = store.data(forKey: Self.pendingKey),
                  let view = try? JSONDecoder().decode(QuoteView.self, from: raw),
                  view.conversionId == decision.conversionId
            else {
                throw DemoError(name: "UnknownConversion", message: "This callback does not match the pending quote.")
            }
            if case .approved(_, let signed) = decision {
                try OwnerDecision.check(signedApproval: signed, against: raw)
            }

            // Marked before the first suspension point, so a duplicate cannot submit twice.
            handled.append(decision.conversionId)
            store.set(Array(handled.suffix(100)), forKey: Self.handledKey)
            store.removeObject(forKey: Self.pendingKey)
            quote = view
            awaitingOwner = false
            await deliver(decision)
        } catch {
            if busy { return } // Never let a stray callback disturb an action in progress.
            generation += 1
            refreshFailed = false
            fail(error)
        }
    }

    func retry() async {
        if let decision = retryDecision { await deliver(decision) }
    }

    func replay() async {
        guard let settled = settlement, begin("Resubmitting the same signed approval…") else { return }
        defer { activity = nil }
        do {
            let r: Refusal = try decode(await transport.send(
                "POST", "demo/replay", body: idBody(settled.conversionId)))
            guard r.status == "refused", !r.error.isEmpty, same(r.conversionId, settled.conversionId) else {
                throw DemoError(name: "UnexpectedResponse", message: "The server did not confirm a refusal.")
            }
            updateBalances(r.pointsFormatted, r.ownerOkrwFormatted)
            refusal = r
            status = .refused
        } catch { fail(error) }
    }

    private func deliver(_ decision: OwnerDecision) async {
        let approved: Bool
        if case .approved = decision { approved = true } else { approved = false }
        guard begin(approved ? "Submitting owner signature…" : "Cancelling request…") else { return }
        defer { activity = nil }
        do {
            switch decision {
            case .approved(let id, let signed):
                let s: Settlement = try decode(await transport.send("POST", "demo/submit", body: signed))
                guard s.status == "settled", same(s.conversionId, id),
                      s.txHash.range(of: "^0x[0-9a-fA-F]{64}$", options: .regularExpression) != nil
                else { throw DemoError(name: "UnexpectedResponse", message: "The server did not confirm settlement.") }
                updateBalances(s.pointsFormatted, s.ownerOkrwFormatted)
                settlement = s
                status = .settled
            case .rejected(let id):
                let r: Rejection = try decode(await transport.send("POST", "demo/reject", body: idBody(id)))
                guard r.status == "rejected", same(r.conversionId, id) else {
                    throw DemoError(name: "UnexpectedResponse", message: "The server did not confirm the rejection.")
                }
                updateBalances(r.pointsFormatted, r.ownerOkrwFormatted)
                status = .rejected
            }
        } catch {
            retryDecision = decision
            fail(error)
        }
    }

    private func begin(_ text: String) -> Bool {
        guard !busy else { return false }
        generation += 1
        refreshFailed = false
        activity = text
        errorDetail = nil
        retryDecision = nil
        return true
    }

    private func openWallet(_ text: String) async {
        guard let url = URL(string: text) else { return }
        if await !open(url) {
            fail(DemoError(name: "WalletUnavailable", message: "MW3 Wallet could not be opened. Is it installed?"))
        }
    }

    private func updateBalances(_ newPoints: String, _ newOkrw: String) {
        balancesUnchanged = points == newPoints && okrw == newOkrw
        (points, okrw) = (newPoints, newOkrw)
    }

    private func fail(_ error: Error) {
        status = .error
        errorDetail = error is DecodingError
            ? "InvalidResponse: The demo server returned an unexpected response."
            : error.localizedDescription
    }

    private func same(_ a: String, _ b: String) -> Bool { a.lowercased() == b.lowercased() }
    private func idBody(_ id: String) throws -> Data {
        try JSONSerialization.data(withJSONObject: ["conversionId": id])
    }
    private func decode<T: Decodable>(_ data: Data) throws -> T {
        try JSONDecoder().decode(T.self, from: data)
    }
}
