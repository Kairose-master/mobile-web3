import Foundation
import MeshKit

/// The MCP 2026-07-28 framing around MeshKit's envelopes. MeshKit's Swift SDK has no MCP
/// module, so this mirrors `meshkit/mcpv2.py` from its Python SDK.
///
/// The envelopes need no conversion: `encodedForURLScheme()` produces the same base64,
/// sorted-keys JSON that the Python SDK puts in `_meta`.
enum ToolCall {
    static let protocolVersion = "2026-07-28"
    static let trustKey = "ai.meshkit/trust"
    static let clientInfoKey = "io.modelcontextprotocol/clientInfo"

    static func headers(method: String, tool: String? = nil) -> [String: String] {
        var headers = [
            "Content-Type": "application/json",
            "MCP-Protocol-Version": protocolVersion,
            "Mcp-Method": method,
        ]
        headers["Mcp-Name"] = tool
        return headers
    }

    static func body(for request: MeshRequest, arguments: [String: String], id: String) throws -> [String: Any] {
        [
            "jsonrpc": "2.0",
            "id": id,
            "method": "tools/call",
            "params": [
                "name": request.target.capabilityId,
                "arguments": arguments,
                "_meta": [
                    clientInfoKey: ["name": "mobile-web3-agent-swift", "version": "0.1.0"],
                    trustKey: ["mesh_request": try request.encodedForURLScheme()],
                ] as [String: Any],
            ] as [String: Any],
        ]
    }

    /// Returns the JSON-RPC result, or throws `MeshClientError.rejected` for an error response.
    static func result(from data: Data, id: String) throws -> [String: Any] {
        guard let response = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw MeshClientError.invalidResponse("not a JSON object")
        }
        if let error = response["error"] as? [String: Any] {
            let meshkit = (error["data"] as? [String: Any])?["meshkit"] as? [String: Any]
            throw MeshClientError.rejected(
                code: meshkit?["code"] as? String ?? "",
                message: error["message"] as? String ?? "rejected"
            )
        }
        guard response["id"] as? String == id, let result = response["result"] as? [String: Any] else {
            throw MeshClientError.invalidResponse("no result for this request")
        }
        return result
    }

    /// The receipt is NOT verified yet.
    static func receipt(from result: [String: Any]) throws -> MeshReceipt {
        let trust = (result["_meta"] as? [String: Any])?[trustKey] as? [String: Any]
        guard let encoded = trust?["mesh_receipt"] as? String else {
            throw MeshClientError.invalidResponse("no MeshKit receipt")
        }
        return try MeshReceipt.decodedFromURLScheme(encoded)
    }
}
