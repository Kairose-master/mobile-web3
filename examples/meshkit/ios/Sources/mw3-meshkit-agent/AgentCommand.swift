import CryptoKit
import Foundation
import MW3MeshKitClient

let usage = """
    Usage: mw3-meshkit-agent <command> --receipt-public-key KEY [--mesh-url URL]
           mw3-meshkit-agent --print-public-key

    Commands:
      discover                  list the adapter's tools (needs no receipt key)
      quote                     [--user-id user-demo] [--direction outbound] [--amount-in 1000]
      convert [FILE|-]          submit a ConversionRequest that the owner has approved
                                [--idempotency-key KEY]  reuse a key only to retry the same file
      status CONVERSION_ID      look up a conversion
      flow                      run the whole demo; run it from the repository root

    MESHKIT_CALLER_SEED: the agent's Ed25519 seed (32 bytes, base64).
    The adapter URL defaults to http://127.0.0.1:8790.
    Exit status: 0 completed, 1 any other outcome, 2 wrong usage.
    """

struct UsageError: Error, CustomStringConvertible {
    let description: String
}

struct Arguments {
    private(set) var positional: [String] = []
    private var options: [String: String] = [:]

    init(_ arguments: [String]) throws {
        var rest = arguments[...]
        while let argument = rest.popFirst() {
            if argument.hasPrefix("--") {
                guard let value = rest.popFirst() else { throw UsageError(description: "\(argument) needs a value") }
                options[argument] = value
            } else {
                positional.append(argument)
            }
        }
    }

    mutating func take(_ name: String) -> String? { options.removeValue(forKey: name) }

    mutating func takePositional() -> String? { positional.isEmpty ? nil : positional.removeFirst() }

    func requireEmpty() throws {
        if let extra = options.keys.first ?? positional.first {
            throw UsageError(description: "unexpected argument: \(extra)")
        }
    }
}

@main
enum AgentCommand {
    static func main() async {
        setlinebuf(stdout)
        signal(SIGPIPE, SIG_IGN)
        do {
            exit(try await run(Array(CommandLine.arguments.dropFirst())))
        } catch let error as UsageError {
            printError("\(error)\n\n\(usage)")
            exit(2)
        } catch {
            printError("FAILED: \(error)")
            exit(1)
        }
    }

    static func run(_ raw: [String]) async throws -> Int32 {
        if raw.isEmpty || raw.contains("--help") {
            print(usage)
            return raw.isEmpty ? 2 : 0
        }
        if raw == ["--print-public-key"] {
            print(try callerKey().publicKey.rawRepresentation.base64EncodedString())
            return 0
        }

        var arguments = try Arguments(raw)
        guard let command = arguments.takePositional() else { throw UsageError(description: "no command") }
        guard let url = URL(string: arguments.take("--mesh-url") ?? "http://127.0.0.1:8790") else {
            throw UsageError(description: "--mesh-url is not a URL")
        }
        let receiptKey = arguments.take("--receipt-public-key")
        func client() throws -> MeshAgentClient {
            try arguments.requireEmpty()
            // discover returns no receipt, so an all-zero key is enough for it.
            guard let key = receiptKey ?? (command == "discover" ? Data(count: 32).base64EncodedString() : nil) else {
                throw UsageError(description: "--receipt-public-key is required")
            }
            return try MeshAgentClient(endpoint: url, receiptPublicKey: key, privateKey: callerKey())
        }

        switch command {
        case "discover":
            for tool in try await client().listTools() { print(tool) }
            return 0
        case "quote":
            let user = arguments.take("--user-id") ?? "user-demo"
            let direction = arguments.take("--direction") ?? "outbound"
            let amount = arguments.take("--amount-in") ?? "1000"
            return try report(await client().quote(userID: user, direction: direction, amountIn: amount))
        case "convert":
            let file = arguments.takePositional() ?? "-"
            let key = arguments.take("--idempotency-key") ?? UUID().uuidString.lowercased()
            let client = try client()
            let data = file == "-"
                ? FileHandle.standardInput.readDataToEndOfFile()
                : try Data(contentsOf: URL(fileURLWithPath: file))
            guard let text = String(data: data, encoding: .utf8) else {
                throw UsageError(description: "the conversion request is not UTF-8")
            }
            // Printed before sending: it is needed to retry safely if no answer arrives.
            printError("idempotency key: \(key)")
            return try report(await client.convert(
                conversionRequestJSON: text.trimmingCharacters(in: .whitespacesAndNewlines), idempotencyKey: key
            ))
        case "status":
            guard let id = arguments.takePositional() else { throw UsageError(description: "no conversion ID") }
            return try report(await client().status(conversionID: id))
        case "flow":
            try await runFlow(client())
            print("All steps behaved as expected.")
            return 0
        default:
            throw UsageError(description: "unknown command: \(command)")
        }
    }

    private static func callerKey() throws -> Curve25519.Signing.PrivateKey {
        let value = ProcessInfo.processInfo.environment["MESHKIT_CALLER_SEED"] ?? ""
        guard let seed = Data(base64Encoded: value), seed.count == 32 else {
            throw UsageError(description: "MESHKIT_CALLER_SEED must be 32 bytes in base64")
        }
        return try Curve25519.Signing.PrivateKey(rawRepresentation: seed)
    }

    /// Prints a verified receipt as JSON.
    private static func report(_ receipt: MeshReceipt) throws -> Int32 {
        let object: [String: Any] = [
            "receipt_id": receipt.receiptId, "status": receipt.status, "result": receipt.result,
        ]
        let options: JSONSerialization.WritingOptions = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        print(String(decoding: try JSONSerialization.data(withJSONObject: object, options: options), as: UTF8.self))
        return receipt.status == "completed" ? 0 : 1
    }
}

func printError(_ message: String) {
    FileHandle.standardError.write(Data((message + "\n").utf8))
}
