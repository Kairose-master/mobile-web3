import Foundation
import JavaScriptCore

/// Computes EIP-712 digests and secp256k1 signatures on the device, using viem bundled as signer.js.
final class Signer {
    struct Result: Decodable {
        let digest: String
        let signature: String
    }

    private let context: JSContext
    private let module: JSValue

    init(script: URL) throws {
        guard let context = JSContext() else { throw WalletError("JavaScriptCore is unavailable.") }
        context.evaluateScript(try String(contentsOf: script, encoding: .utf8), withSourceURL: script)
        if let exception = context.exception { throw WalletError("Signer failed to load: \(exception)") }
        guard let module = context.objectForKeyedSubscript("MW3Signer"), module.isObject else {
            throw WalletError("Signer failed to load.")
        }
        self.context = context
        self.module = module
    }

    func address(for privateKey: String) throws -> String { try call("addressFor", [privateKey]) }

    func digest(of approval: Approval) throws -> String { try call("digest", [json(approval)]) }

    func sign(_ approval: Approval, privateKey: String) throws -> Result {
        // The bundle resolves only promises, so JavaScriptCore runs `done` before the call returns.
        var output: String?
        let done: @convention(block) (String) -> Void = { output = $0 }
        module.invokeMethod("sign", withArguments: [privateKey, try json(approval), JSValue(object: done, in: context)!])
        try rethrow()
        guard let data = output?.data(using: .utf8) else { throw WalletError("The signer returned no result.") }
        if let result = try? JSONDecoder().decode(Result.self, from: data) { return result }
        let failure = try? JSONDecoder().decode([String: String].self, from: data)
        throw WalletError(failure?["error"] ?? "Signing failed.")
    }

    private func json(_ approval: Approval) throws -> String {
        String(decoding: try JSONEncoder().encode(approval), as: UTF8.self)
    }

    private func call(_ name: String, _ arguments: [Any]) throws -> String {
        let value = module.invokeMethod(name, withArguments: arguments)
        try rethrow()
        guard let value, value.isString else { throw WalletError("The signer returned no result.") }
        return value.toString()
    }

    private func rethrow() throws {
        guard let exception = context.exception else { return }
        context.exception = nil
        throw WalletError("Signer: \(exception)")
    }
}
