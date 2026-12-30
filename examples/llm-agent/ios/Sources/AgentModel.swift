import Foundation
import SwiftUI
import UIKit

struct DemoState: Decodable {
    let points: String
    let pointsFormatted: String
    let ownerOkrwFormatted: String
    let owner: String?
    let chainId: Int
    let contract: String
}

struct AgentInfo: Decodable {
    let model: String
    let baseUrl: String
    let maxSingleConversionPoints: Int
    let network: String
    let networkLabel: String
    let chainId: Int
    let contract: String
    let explorerBaseUrl: String?
    let testnetOnly: Bool
    let unaudited: Bool
    let state: DemoState
}

struct AnyCodableValue: Decodable {
    let text: String
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let s = try? c.decode(String.self) { text = s }
        else if let i = try? c.decode(Int.self) { text = String(i) }
        else if let d = try? c.decode(Double.self) { text = String(d) }
        else if let b = try? c.decode(Bool.self) { text = b ? "true" : "false" }
        else { text = "{…}" }
    }
}

struct ToolCallItem: Decodable, Identifiable {
    let id: String
    let name: String
    let arguments: [String: AnyCodableValue]
    let ok: Bool
    let errorCode: String?
    let durationMs: Int

    var compactArgs: String {
        if arguments.isEmpty { return "{}" }
        return arguments.keys.sorted().map { "\($0): \(arguments[$0]?.text ?? "")" }.joined(separator: ", ")
    }
}

struct PendingApproval: Decodable {
    let conversionId: String
    let partnerName: String
    let amountIn: String
    let amountInFormatted: String
    let amountOutFormatted: String
    let rate: String
    let recipient: String
    let deadline: Int
    let walletUrl: String
}

struct SettlementReceipt: Decodable {
    let conversionId: String
    let txHash: String
    let blockNumber: String
    let explorerUrl: String?
    let pointsFormatted: String
    let ownerOkrwFormatted: String
}

struct ChatResponse: Decodable {
    let reply: String
    let model: String
    let toolCalls: [ToolCallItem]
    let pendingApproval: PendingApproval?
    let receipt: SettlementReceipt?
    let state: DemoState
}

struct WalletCallbackPayload: Decodable {
    let decision: String
    let conversionId: String
    let approval: JSONValue?
}

enum JSONValue: Codable {
    case string(String), number(Double), int(Int), bool(Bool), object([String: JSONValue]), array([JSONValue]), null

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let b = try? c.decode(Bool.self) { self = .bool(b) }
        else if let i = try? c.decode(Int.self) { self = .int(i) }
        else if let d = try? c.decode(Double.self) { self = .number(d) }
        else if let s = try? c.decode(String.self) { self = .string(s) }
        else if let a = try? c.decode([JSONValue].self) { self = .array(a) }
        else if let o = try? c.decode([String: JSONValue].self) { self = .object(o) }
        else { throw DecodingError.dataCorruptedError(in: c, debugDescription: "Unsupported JSON") }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let v): try c.encode(v)
        case .int(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        }
    }
}

struct ChatEntry: Identifiable {
    enum Kind {
        case user(String)
        case assistant(text: String, model: String, tools: [ToolCallItem])
        case quoteReady(PendingApproval)
        case settled(SettlementReceipt)
        case systemNote(String, isError: Bool)
    }
    let id = UUID()
    let kind: Kind
}

@MainActor
final class AgentModel: ObservableObject {
    @Published var lang: String
    @Published var inputText: String = ""
    @Published var entries: [ChatEntry] = []
    @Published var busy: Bool = false
    @Published var activity: String?
    @Published var points: String = "200,000"
    @Published var okrw: String = "0"
    @Published var owner: String?
    @Published var modelName: String = "qwen2.5:3b"
    @Published var networkLabel: String = "Maroo Testnet · chain 4100101"
    @Published var contract: String = "0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF"
    @Published var maxPoints: Int = 5000
    @Published var pendingApproval: PendingApproval?

    private let server = URL(string: "http://127.0.0.1:8788")!

    init() {
        let args = ProcessInfo.processInfo.arguments
        if let idx = args.firstIndex(of: "-MW3Lang"), idx + 1 < args.count {
            lang = args[idx + 1] == "ko" ? "ko" : "en"
        } else {
            lang = "en"
        }
    }

    var isKo: Bool { lang == "ko" }

    func refresh() async {
        do {
            let (data, _) = try await URLSession.shared.data(from: server.appending(path: "agent/info"))
            let info = try JSONDecoder().decode(AgentInfo.self, from: data)
            modelName = info.model
            networkLabel = info.networkLabel
            contract = info.contract
            maxPoints = info.maxSingleConversionPoints
            applyState(info.state)
        } catch {
            // ignore transient startup errors
        }
    }

    func sendCurrentInput() async {
        let text = inputText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !busy else { return }
        inputText = ""
        await sendPrompt(text)
    }

    func sendPrompt(_ text: String) async {
        guard !busy else { return }
        entries.append(ChatEntry(kind: .user(text)))
        busy = true
        activity = isKo ? "LLM(\(modelName)) 추론 및 도구 호출 중…" : "LLM (\(modelName)) thinking & calling tools…"
        defer { busy = false; activity = nil }

        do {
            var req = URLRequest(url: server.appending(path: "agent/chat"), timeoutInterval: 90)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONEncoder().encode(["message": text, "lang": lang])
            let (data, response) = try await URLSession.shared.data(for: req)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else {
                let raw = String(data: data, encoding: .utf8) ?? "HTTP error"
                entries.append(ChatEntry(kind: .systemNote(raw, isError: true)))
                return
            }
            let turn = try JSONDecoder().decode(ChatResponse.self, from: data)
            modelName = turn.model
            applyState(turn.state)
            entries.append(ChatEntry(kind: .assistant(text: turn.reply, model: turn.model, tools: turn.toolCalls)))
            if let pending = turn.pendingApproval {
                pendingApproval = pending
                entries.append(ChatEntry(kind: .quoteReady(pending)))
            }
        } catch {
            entries.append(ChatEntry(kind: .systemNote(error.localizedDescription, isError: true)))
        }
    }

    func openWalletForSetup() {
        guard let url = URL(string: "mw3-wallet://setup") else { return }
        UIApplication.shared.open(url)
    }

    func openWalletForPendingApproval() {
        guard let pending = pendingApproval, let url = URL(string: pending.walletUrl) else { return }
        UIApplication.shared.open(url)
    }

    func handle(url: URL) async {
        guard url.scheme?.lowercased() == "mw3-partner" else { return }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []

        if url.host() == "reset" {
            if let l = items.first(where: { $0.name == "lang" })?.value {
                lang = l == "ko" ? "ko" : "en"
            }
            entries = []
            pendingApproval = nil
            var req = URLRequest(url: server.appending(path: "agent/reset"), timeoutInterval: 10)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONEncoder().encode(["lang": lang])
            _ = try? await URLSession.shared.data(for: req)
            await refresh()
            return
        }

        if url.host() == "prompt" {
            if let l = items.first(where: { $0.name == "lang" })?.value {
                lang = l == "ko" ? "ko" : "en"
            }
            if let text = items.first(where: { $0.name == "text" })?.value, !text.isEmpty {
                await sendPrompt(text)
            }
            return
        }

        if url.host() == "approve-pending" {
            openWalletForPendingApproval()
            return
        }

        if url.host() == "callback", let payload = items.first(where: { $0.name == "payload" })?.value {
            await handleWalletCallback(payload)
        }
    }

    private func handleWalletCallback(_ payload: String) async {
        guard let data = decodeBase64Url(payload),
              let cb = try? JSONDecoder().decode(WalletCallbackPayload.self, from: data) else {
            entries.append(ChatEntry(kind: .systemNote("Invalid wallet callback payload", isError: true)))
            return
        }

        if cb.decision == "rejected" {
            pendingApproval = nil
            var req = URLRequest(url: server.appending(path: "demo/reject"), timeoutInterval: 15)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONEncoder().encode(["conversionId": cb.conversionId])
            _ = try? await URLSession.shared.data(for: req)
            entries.append(ChatEntry(kind: .systemNote(
                isKo ? "소유자가 MW3 Wallet에서 서명을 거절했습니다." : "Owner rejected the signature in MW3 Wallet.",
                isError: true
            )))
            await refresh()
            return
        }

        guard cb.decision == "approved", let approval = cb.approval else { return }
        busy = true
        activity = isKo ? "Maroo 테스트넷 온체인 정산 중…" : "Settling on Maroo Testnet…"
        defer { busy = false; activity = nil }

        do {
            var submitReq = URLRequest(url: server.appending(path: "demo/submit"), timeoutInterval: 120)
            submitReq.httpMethod = "POST"
            submitReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
            submitReq.httpBody = try JSONEncoder().encode(approval)
            let (submitData, submitResp) = try await URLSession.shared.data(for: submitReq)
            guard (submitResp as? HTTPURLResponse)?.statusCode == 200 else {
                let raw = String(data: submitData, encoding: .utf8) ?? "Settlement failed"
                entries.append(ChatEntry(kind: .systemNote(raw, isError: true)))
                return
            }
            pendingApproval = nil
            activity = isKo ? "LLM(\(modelName)) 영수증 요약 중…" : "LLM (\(modelName)) summarizing receipt…"

            var notifyReq = URLRequest(url: server.appending(path: "agent/settled"), timeoutInterval: 90)
            notifyReq.httpMethod = "POST"
            notifyReq.setValue("application/json", forHTTPHeaderField: "Content-Type")
            notifyReq.httpBody = try JSONEncoder().encode(["conversionId": cb.conversionId, "lang": lang])
            let (notifyData, _) = try await URLSession.shared.data(for: notifyReq)
            let turn = try JSONDecoder().decode(ChatResponse.self, from: notifyData)
            applyState(turn.state)
            if let receipt = turn.receipt {
                entries.append(ChatEntry(kind: .settled(receipt)))
            }
            entries.append(ChatEntry(kind: .assistant(text: turn.reply, model: turn.model, tools: turn.toolCalls)))
        } catch {
            entries.append(ChatEntry(kind: .systemNote(error.localizedDescription, isError: true)))
        }
    }

    private func applyState(_ s: DemoState) {
        points = s.pointsFormatted
        okrw = s.ownerOkrwFormatted
        owner = s.owner
    }

    private func decodeBase64Url(_ s: String) -> Data? {
        var b64 = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let rem = b64.count % 4
        if rem > 0 { b64 += String(repeating: "=", count: 4 - rem) }
        return Data(base64Encoded: b64)
    }
}
