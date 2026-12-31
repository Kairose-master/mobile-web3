import Foundation

struct DemoError: LocalizedError, Equatable {
    let name: String
    let message: String
    var errorDescription: String? { "\(name): \(message)" }
}

struct DemoState: Decodable {
    let points: String
    let pointsFormatted: String
    let owner: String?
    let ownerOkrwFormatted: String
    let chainId: Int
    let contract: String
}

/// Display fields only. The approval is never re-encoded from a Swift type.
struct QuoteView: Decodable {
    let conversionId: String
    let partnerName: String
    let amountInFormatted: String
    let amountOutFormatted: String
    let rate: String
    let recipient: String
    let deadline: Int
}

struct Settlement: Decodable {
    let status: String
    let conversionId: String
    let txHash: String
    let blockNumber: String
    let pointsFormatted: String
    let ownerOkrwFormatted: String
}

struct Rejection: Decodable {
    let status: String
    let conversionId: String
    let pointsFormatted: String
    let ownerOkrwFormatted: String
}

struct Refusal: Decodable {
    let status: String
    let conversionId: String
    let error: String
    let pointsFormatted: String
    let ownerOkrwFormatted: String
}

struct ErrorBody: Decodable {
    let error: String
    let message: String
}

enum Base64URL {
    static func encode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func decode(_ text: String) -> Data? {
        guard text.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil else { return nil }
        var s = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        s += String(repeating: "=", count: (4 - s.count % 4) % 4)
        return Data(base64Encoded: s)
    }
}

enum RawJSON {
    /// Returns the untouched bytes of one top-level member, so the approval can be
    /// forwarded without changing key order, number formatting, or whitespace.
    static func member(_ key: String, in data: Data) -> Data? {
        guard (try? JSONSerialization.jsonObject(with: data)) is [String: Any] else { return nil }
        let b = [UInt8](data)
        var depth = 0
        var i = 0
        var expectingKey = false
        var valueStart: Int?
        var currentKey: String?
        var matches: [Data] = []

        func finishValue(at end: Int) {
            if currentKey == key, let start = valueStart {
                var lo = start, hi = end
                let space: Set<UInt8> = [0x20, 0x09, 0x0A, 0x0D]
                while lo < hi, space.contains(b[lo]) { lo += 1 }
                while hi > lo, space.contains(b[hi - 1]) { hi -= 1 }
                matches.append(Data(b[lo..<hi]))
            }
            valueStart = nil
            currentKey = nil
        }

        while i < b.count {
            switch b[i] {
            case UInt8(ascii: "\""):
                let start = i
                i += 1
                while i < b.count, b[i] != UInt8(ascii: "\"") {
                    i += b[i] == UInt8(ascii: "\\") ? 2 : 1
                }
                guard i < b.count else { return nil }
                if depth == 1, expectingKey {
                    currentKey = (try? JSONSerialization.jsonObject(
                        with: Data(b[start...i]), options: .fragmentsAllowed)) as? String
                    expectingKey = false
                }
            case UInt8(ascii: "{"), UInt8(ascii: "["):
                depth += 1
                if depth == 1 { expectingKey = true }
            case UInt8(ascii: "}"), UInt8(ascii: "]"):
                if depth == 1 { finishValue(at: i) }
                depth -= 1
            case UInt8(ascii: ":"):
                if depth == 1, valueStart == nil { valueStart = i + 1 }
            case UInt8(ascii: ","):
                if depth == 1 {
                    finishValue(at: i)
                    expectingKey = true
                }
            default:
                break
            }
            i += 1
        }
        return matches.count == 1 ? matches[0] : nil // Ambiguous duplicate keys are refused.
    }
}

enum OwnerDecision {
    case approved(conversionId: String, signedApproval: Data)
    case rejected(conversionId: String)

    var conversionId: String {
        switch self {
        case .approved(let id, _), .rejected(let id): return id
        }
    }

    static func parse(url: URL) throws -> OwnerDecision {
        func bad(_ m: String) -> DemoError { DemoError(name: "InvalidCallback", message: m) }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let payloads = items.filter { $0.name == "payload" }
        guard payloads.count == 1, let text = payloads[0].value, text.utf8.count <= 65_536,
              let data = Base64URL.decode(text),
              let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let id = object["conversionId"] as? String
        else { throw bad("The wallet returned an unreadable payload.") }

        switch object["decision"] as? String {
        case "rejected":
            return .rejected(conversionId: id)
        case "approved":
            guard let raw = RawJSON.member("approval", in: data) else {
                throw bad("The wallet returned no approval.")
            }
            return .approved(conversionId: id, signedApproval: raw)
        default:
            throw bad("The wallet returned an unknown decision.")
        }
    }

    /// The returned approval must equal the quoted approval, plus only a signature.
    static func check(signedApproval: Data, against quote: Data) throws {
        guard let original = RawJSON.member("approval", in: quote),
              let expected = (try? JSONSerialization.jsonObject(with: original)) as? NSDictionary,
              var returned = (try? JSONSerialization.jsonObject(with: signedApproval)) as? [String: Any],
              let signature = returned.removeValue(forKey: "signature") as? String,
              signature.range(of: "^0x[0-9a-fA-F]{130}$", options: .regularExpression) != nil
        else { throw DemoError(name: "InvalidCallback", message: "The approval has no valid 65-byte signature.") }
        guard expected.isEqual(to: returned) else {
            throw DemoError(name: "ApprovalMismatch", message: "The signed approval differs from the quote.")
        }
    }
}

protocol DemoTransport {
    var meshKitEnabled: Bool { get }
    /// Returns the raw 2xx body or throws the server's readable error.
    func send(_ method: String, _ path: String, body: Data?) async throws -> Data
}

extension DemoTransport {
    var meshKitEnabled: Bool { false }
}

struct HTTPTransport: DemoTransport {
    static let base = URL(string: "http://127.0.0.1:8788")!

    func send(_ method: String, _ path: String, body: Data?) async throws -> Data {
        var request = URLRequest(url: Self.base.appendingPathComponent(path))
        request.httpMethod = method
        request.httpBody = body
        request.timeoutInterval = 60
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let (data, response) = try await URLSession.shared.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else {
            if let e = try? JSONDecoder().decode(ErrorBody.self, from: data) {
                throw DemoError(name: e.error, message: e.message)
            }
            throw DemoError(name: "HTTP \(code)", message: "The demo server returned an error.")
        }
        return data
    }
}
