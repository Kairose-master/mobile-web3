// Runs the app's own Protocol.swift, Signer.swift and signer.js on iOS or macOS. Prints JSON for verify.ts.
// Usage: signer-test <signer.js> <privateKey> <base64url QuoteView>
import Foundation

let arguments = CommandLine.arguments
let signer = try Signer(script: URL(fileURLWithPath: arguments[1]))
let wallet = try signer.address(for: arguments[2])
let quote = try PayloadCodec.decode(QuoteView.self, from: arguments[3])
var output = ["address": wallet]
do {
    try quote.validate(wallet: wallet)
    let result = try signer.sign(quote.approval, privateKey: arguments[2])
    var approval = quote.approval
    approval.signature = result.signature
    output["digest"] = try signer.digest(of: quote.approval)
    output["callback"] = try PayloadCodec.encode(
        Callback(decision: "approved", conversionId: quote.conversionId, approval: approval))
} catch {
    output["error"] = error.localizedDescription
}
print(String(decoding: try JSONEncoder().encode(output), as: UTF8.self))
