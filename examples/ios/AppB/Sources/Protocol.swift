import Foundation

struct ApprovalDomain: Codable, Equatable {
    let name: String
    let version: String
    let chainId: Int
    let verifyingContract: String
    let salt: String
}

struct ApprovalMessage: Codable, Equatable {
    let conversionId: String
    let quoteHash: String
    let partnerIdHash: String
    let owner: String
    let agent: String
    let agentIdHash: String
    let direction: Int
    let amountIn: String
    let amountOut: String
    let recipient: String
    let nonce: String
    let deadline: Int
}

struct Approval: Codable, Equatable {
    let protocolVersion: String
    let scheme: String
    let domain: ApprovalDomain
    let message: ApprovalMessage
    var signature: String?
}

struct QuoteView: Codable {
    let conversionId: String
    let partnerName: String
    let amountIn: String
    let amountInFormatted: String
    let amountOut: String
    let amountOutFormatted: String
    let rate: String
    let recipient: String
    let deadline: Int
    let approval: Approval
}

struct Callback: Codable {
    let decision: String
    let conversionId: String
    var approval: Approval?
}

struct WalletError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

func sameHex(_ a: String, _ b: String) -> Bool { a.lowercased() == b.lowercased() }

enum PayloadCodec {
    static func decode<T: Decodable>(_ type: T.Type, from text: String) throws -> T {
        guard text.utf8.count <= 16_384, text.wholeMatch(of: /[A-Za-z0-9_-]+/) != nil else {
            throw WalletError("The request payload is not valid base64url.")
        }
        var base64 = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        base64 += String(repeating: "=", count: (4 - base64.count % 4) % 4)
        guard let data = Data(base64Encoded: base64), let value = try? JSONDecoder().decode(type, from: data) else {
            throw WalletError("The request payload does not match the approval format.")
        }
        return value
    }

    static func encode<T: Encodable>(_ value: T) throws -> String {
        try JSONEncoder().encode(value).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

enum Amount {
    /// Formats an unsigned base-10 integer without floating point: "1000500000000000000000", 18 -> "1,000.5".
    static func format(_ digits: String, decimals: Int = 0) -> String {
        let padded = String(repeating: "0", count: max(0, decimals + 1 - digits.count)) + digits
        var fraction = String(padded.suffix(decimals))
        while fraction.hasSuffix("0") { fraction.removeLast() }
        var grouped = ""
        let whole = padded.dropLast(decimals)
        for (index, digit) in whole.enumerated() {
            if index > 0 && (whole.count - index) % 3 == 0 { grouped.append(",") }
            grouped.append(digit)
        }
        return fraction.isEmpty ? grouped : "\(grouped).\(fraction)"
    }
}

extension ApprovalMessage {
    static let okrwDecimals = 18

    var pointsText: String { Amount.format(amountIn) }
    var okrwText: String { Amount.format(amountOut, decimals: Self.okrwDecimals) }
    var expiry: Date { Date(timeIntervalSince1970: TimeInterval(deadline)) }
}

/// The only network this build signs for. build.sh chooses it at compile time from MW3_WALLET_NETWORK;
/// a request can never change it.
enum WalletNetwork {
    #if MW3_NETWORK_MAROO
    static let chainId = 4100101
    static let name = "Maroo testnet"
    static let displayName = "Maroo Testnet"
    static let coin = "tOKRW"
    static let keyNotice = "DEMO KEY - Maroo testnet only"
    #else
    static let chainId = 31337
    static let name = "local"
    static let displayName = "Local Anvil"
    static let coin = "OKRW"
    static let keyNotice = "DEMO KEY - local testing only"
    #endif

    static var label: String { "\(name) chain \(chainId)" }
}

extension QuoteView {
    /// Throws unless the approval is a well-formed outbound conversion for this wallet
    /// and every field shown by the partner matches the data that would be signed.
    func validate(wallet: String) throws {
        let domain = approval.domain, m = approval.message
        func check(_ ok: Bool, _ problem: String) throws { if !ok { throw WalletError(problem) } }
        func isHex(_ text: String, _ count: Int) -> Bool {
            text.hasPrefix("0x") && text.count == count + 2 && text.dropFirst(2).allSatisfy { $0.isASCII && $0.isHexDigit }
        }
        func isUint(_ text: String) -> Bool { text.wholeMatch(of: /0|[1-9][0-9]{0,77}/) != nil }

        try check(approval.protocolVersion == "1.0" && approval.scheme == "eip712", "Unsupported approval version or scheme.")
        try check(approval.signature == nil, "The request already contains a signature.")
        try check(domain.name == "MobileWeb3App2App" && domain.version == "1", "Unknown signing domain.")
        try check(domain.chainId == WalletNetwork.chainId, "This demo wallet signs only for \(WalletNetwork.label).")
        try check([domain.salt, m.conversionId, m.quoteHash, m.partnerIdHash, m.agentIdHash].allSatisfy { isHex($0, 64) }
            && [domain.verifyingContract, m.owner, m.agent, m.recipient].allSatisfy { isHex($0, 40) }
            && [m.amountIn, m.amountOut, m.nonce].allSatisfy(isUint), "The approval contains a malformed field.")
        try check(m.amountIn != "0" && m.amountOut != "0", "The conversion amount is zero.")
        try check(sameHex(domain.salt, m.partnerIdHash), "The signing domain belongs to a different partner.")
        try check(m.direction == 0, "This wallet approves only points to OKRW conversions.")
        try check(sameHex(m.owner, wallet), "The approval is for a different owner wallet.")
        try check(sameHex(m.recipient, wallet), "The OKRW recipient is not this wallet.")
        try check(sameHex(conversionId, m.conversionId) && amountIn == m.amountIn && amountOut == m.amountOut
            && sameHex(recipient, m.recipient) && deadline == m.deadline
            && amountInFormatted == m.pointsText && amountOutFormatted == m.okrwText,
            "The displayed quote does not match the data to be signed.")
        try check(m.expiry > Date(), "This quote has expired. Request a new one.")
    }
}
