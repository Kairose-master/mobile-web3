import SwiftUI

@MainActor
final class WalletModel: ObservableObject {
    enum Status: String {
        case ready = "Wallet ready"
        case pending = "Approval requested"
        case approved = "Approved and signed"
        case rejected = "Rejected"
        case error = "Error"
    }

    struct Request {
        let approval: Approval
        let partnerName: String
        let digest: String
    }

    enum Registration { case working, done, failed }

    @Published private(set) var address: String?
    @Published private(set) var status = Status.ready
    @Published private(set) var detail: String?
    @Published private(set) var request: Request?
    @Published private(set) var registration = Registration.working

    private static let server = URL(string: "http://127.0.0.1:8788")!
    private var signer: Signer?
    private var privateKey: String?
    /// Kept so that "Return to Partner" can deliver a decision again if opening App A failed.
    private var callback: URL?

    init() {
        do {
            guard let script = Bundle.main.url(forResource: "signer", withExtension: "js") else {
                throw WalletError("signer.js is missing from the app.")
            }
            let signer = try Signer(script: script)
            let key = try KeyStore.loadOrCreate()
            address = try signer.address(for: key)
            self.signer = signer
            privateKey = key
        } catch {
            fail(error)
        }
    }

    func handle(_ url: URL) {
        guard url.scheme?.lowercased() == "mw3-wallet" else { return }
        Task { await register() }
        guard url.host() == "approve" else { return }
        request = nil
        callback = nil
        do {
            guard let address, let signer else { throw WalletError("The demo wallet is not available.") }
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            guard let payload = items.first(where: { $0.name == "payload" })?.value else {
                throw WalletError("The request has no payload.")
            }
            let quote = try PayloadCodec.decode(QuoteView.self, from: payload)
            try quote.validate(wallet: address)
            request = Request(approval: quote.approval, partnerName: quote.partnerName,
                              digest: try signer.digest(of: quote.approval))
            status = .pending
            detail = nil
        } catch {
            fail(error)
        }
    }

    /// Called only by the owner's tap on "Approve and sign".
    func approve() {
        guard let request, let signer, let privateKey else { return }
        do {
            guard request.approval.message.expiry > Date() else {
                throw WalletError("This quote has expired. Request a new one.")
            }
            let result = try signer.sign(request.approval, privateKey: privateKey)
            guard result.digest == request.digest else { throw WalletError("The signed digest changed.") }
            var approval = request.approval
            approval.signature = result.signature
            try finish(.approved, "Signature created on this device.",
                       Callback(decision: "approved", conversionId: approval.message.conversionId, approval: approval))
        } catch {
            fail(error)
        }
    }

    func reject() {
        guard let request else { return }
        do {
            try finish(.rejected, "Nothing was signed.",
                       Callback(decision: "rejected", conversionId: request.approval.message.conversionId))
        } catch {
            fail(error)
        }
    }

    func returnToPartner() { open(callback ?? URL(string: "mw3-partner://home")!) }

    func register() async {
        guard let address else { return }
        if registration != .done { registration = .working }
        var call = URLRequest(url: Self.server.appending(path: "demo/register"), timeoutInterval: 5)
        call.httpMethod = "POST"
        call.setValue("application/json", forHTTPHeaderField: "Content-Type")
        do {
            call.httpBody = try JSONEncoder().encode(["owner": address])
            let (data, response) = try await URLSession.shared.data(for: call)
            let owner = try JSONDecoder().decode([String: String].self, from: data)["owner"]
            guard (response as? HTTPURLResponse)?.statusCode == 200, let owner, sameHex(owner, address) else {
                throw WalletError("Registration was refused.")
            }
            registration = .done
        } catch {
            registration = .failed
        }
    }

    private func finish(_ status: Status, _ detail: String, _ result: Callback) throws {
        let url = URL(string: "mw3-partner://callback?payload=\(try PayloadCodec.encode(result))")!
        request = nil
        callback = url
        self.status = status
        self.detail = detail
        open(url)
    }

    private func open(_ url: URL) {
        UIApplication.shared.open(url) { [weak self] opened in
            Task { @MainActor in
                guard let self else { return }
                if !opened {
                    self.detail = "MW3 Partner could not be opened. Is it installed?"
                } else if url == self.callback {
                    self.callback = nil
                }
            }
        }
    }

    private func fail(_ error: Error) {
        request = nil
        status = .error
        detail = error.localizedDescription
    }
}
