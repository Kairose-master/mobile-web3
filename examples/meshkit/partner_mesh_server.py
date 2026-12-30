"""MeshKit mini-app in front of a mobile-web3 partner server.

    agent app --MeshKit--> this adapter --HTTP--> partner server (App2App v1)

MeshKit authenticates the calling app, binds the payload to a one-time nonce and
signs the receipts. It does NOT authorize value movement. A conversion settles only
if the partner server accepts the owner's EIP-712 approval inside the
ConversionRequest. This adapter forwards that request and reports the partner's
decision; it has no way to approve anything itself.

Run with the venv from setup.sh. See README.md.
"""

import argparse
import base64
import http.client
import json
import os
import re
import secrets
import sys
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from uuid import uuid4

from meshkit import ed25519, mcpv2
from meshkit.receipt import MeshReceiptSigner
from meshkit.trust import (
    DEFAULT_MAX_AGE_SECONDS,
    MeshInvocationPolicy,
    MeshSenderTrust,
    MeshTargetPolicy,
    MeshValidationError,
    validate_and_accept,
    verify_signature,
)

import mesh_ids as ids

MAX_MESH_BODY_BYTES = 256 * 1024
MAX_PARTNER_BODY_BYTES = 1024 * 1024
PARTNER_TIMEOUT_SECONDS = 30
RESERVED_PORTS = (8787, 8788)  # Used by other mobile-web3 servers.

# Protocol v1 states in which a conversion is still moving towards an outcome.
PENDING_STATES = {
    "QUOTED",
    "REQUESTED",
    "AWAITING_OWNER_APPROVAL",
    "APPROVED",
    "HELD",
    "ESCROWED",
    "SETTLING",
    "REVERSAL_PENDING",
}


def _schema(**properties: str) -> dict:
    return {
        "type": "object",
        "required": list(properties),
        "additionalProperties": False,
        "properties": {name: {"type": "string", "description": text} for name, text in properties.items()},
    }


TOOLS = {
    tool.capability_id: tool
    for tool in (
        mcpv2.ToolDescriptor(
            capability_id=ids.QUOTE,
            description="Quote a conversion between app points and OKRW. Moves no value.",
            input_schema=_schema(
                user_id="Partner user ID",
                direction="outbound (points to OKRW) or inbound (OKRW to points)",
                amount_in="Positive integer in minor units of the source asset",
            ),
        ),
        mcpv2.ToolDescriptor(
            capability_id=ids.CONVERT,
            description=(
                "Submit a mobile-web3 ConversionRequest. The partner settles it only if it contains "
                "a valid EIP-712 approval from the owner; the MeshKit signature is not an approval."
            ),
            input_schema=_schema(
                conversion_request_json="Complete ConversionRequest JSON, including the owner's approval",
                idempotency_key="1 to 255 characters; reuse it only to retry the same request",
            ),
        ),
        mcpv2.ToolDescriptor(
            capability_id=ids.STATUS,
            description="Look up a conversion. Read the state field for its outcome.",
            input_schema=_schema(conversion_id="32-byte 0x-prefixed hex ID"),
        ),
    )
}

# MeshKit consent settings: deliberately NOT an approval mechanism.
#
# user_approved is a flag set by whoever operates this process. It says nothing about
# whether the owner agreed to this conversion, so it is False for every capability and
# nothing here ever sets it to True. MeshKit's built-in "spend:money" risk would require
# True plus a budget, which could be mistaken for the owner's consent. The custom risk
# labels below keep MeshKit's authentication checks and leave authorization entirely to
# the partner's check of the owner's EIP-712 signature.
#
# registry_signature_verified must be True for MeshKit to accept any call. This example
# has no signed registry: the operator pins the caller's public key at startup instead,
# and the server refuses to start without one.
INVOCATION_POLICIES = {
    capability: MeshInvocationPolicy(
        risk=risk,
        consent=consent,
        user_approved=False,
        registry_signature_verified=True,
    )
    for capability, risk, consent in (
        (ids.QUOTE, "read:quote", "not_required"),
        (ids.CONVERT, "submit:owner_approved_conversion", "owner_eip712_verified_by_partner"),
        (ids.STATUS, "read:conversion", "not_required"),
    )
}

TARGET_POLICIES = {
    capability: MeshTargetPolicy(
        allowed_caller_app_id=ids.CALLER_APP_ID,
        target_bundle_id=ids.TARGET_BUNDLE_ID,
        capability_id=capability,
    )
    for capability in TOOLS
}


class NonceStore:
    """Atomic nonce reservation, in memory.

    A request can be dated up to max-age in the future and stays fresh for max-age
    after that, so a nonce is kept for longer than both windows together.
    """

    _KEEP_SECONDS = 2 * DEFAULT_MAX_AGE_SECONDS + 60

    def __init__(self):
        self._lock = threading.Lock()
        self._reserved: dict[str, float] = {}

    def reserve(self, nonce: str) -> bool:
        now = time.monotonic()
        with self._lock:
            # Insertion order is time order, so expired entries are at the front.
            while self._reserved:
                oldest = next(iter(self._reserved))
                if now - self._reserved[oldest] <= self._KEEP_SECONDS:
                    break
                del self._reserved[oldest]
            if nonce in self._reserved:
                return False
            self._reserved[nonce] = now
            return True


class PartnerUnavailable(Exception):
    """No usable response. The request may or may not have reached the partner."""


class PartnerClient:
    """Minimal App2App v1 client. Uses no proxies and follows no redirects."""

    def __init__(self, base_url: str):
        url = urlsplit(base_url)
        if url.scheme != "http" or url.hostname not in ("127.0.0.1", "localhost", "::1"):
            raise ValueError("--partner-url must be an http:// loopback URL")
        if url.path not in ("", "/") or url.query or url.fragment or url.username:
            raise ValueError("--partner-url must not contain a path, query or credentials")
        self._host, self._port = url.hostname, url.port or 80

    def call(self, method: str, path: str, body: str | None = None, headers: dict | None = None) -> tuple[int, dict]:
        connection = http.client.HTTPConnection(self._host, self._port, timeout=PARTNER_TIMEOUT_SECONDS)
        try:
            connection.request(
                method,
                path,
                body=None if body is None else body.encode("utf-8"),
                headers={"Content-Type": "application/json", **(headers or {})},
            )
            response = connection.getresponse()
            data = response.read(MAX_PARTNER_BODY_BYTES + 1)
            if len(data) > MAX_PARTNER_BODY_BYTES:
                raise PartnerUnavailable("partner response is too large")
            parsed = json.loads(data)
        except (OSError, http.client.HTTPException, ValueError) as error:
            raise PartnerUnavailable(f"no usable partner response: {type(error).__name__}") from error
        finally:
            connection.close()
        if not isinstance(parsed, dict):
            raise PartnerUnavailable("partner response is not a JSON object")
        return response.status, parsed


# (MeshKit receipt status, receipt result). Only "completed" means success.
Outcome = tuple[str, dict[str, str]]


def _invalid(detail: str) -> Outcome:
    return "refused", {"error_code": "ADAPTER_INVALID_PAYLOAD", "error_detail": detail}


def _unknown(detail: str) -> Outcome:
    return "unknown", {"error_code": "ADAPTER_OUTCOME_UNKNOWN", "error_detail": detail}


def _partner_error(status: int, body: dict) -> Outcome:
    code = body.get("code")
    if status < 400 or not isinstance(code, str) or not code.startswith("MW3_"):
        return _unknown(f"unexpected partner response with HTTP status {status}")
    return ("refused" if status < 500 else "failed"), {
        "error_code": code,
        "error_detail": str(body.get("detail", "")),
        "http_status": str(status),
    }


def _receipt_fields(receipt: dict) -> dict[str, str]:
    """The partner's receipt as strings, plus the signed original for auditing."""
    fields = {
        "conversion_id": receipt["conversionId"],
        "state": receipt["state"],
        "receipt_id": receipt["receiptId"],
        "partner_receipt_json": json.dumps(receipt, ensure_ascii=False, separators=(",", ":")),
    }
    if receipt.get("settlementTxHash"):
        fields["tx_hash"] = receipt["settlementTxHash"]
    if not all(isinstance(value, str) for value in fields.values()):
        raise TypeError("partner receipt has a field of the wrong type")
    return fields


class PartnerAdapter:
    """Maps each capability to partner API calls. Makes no authorization decisions."""

    def __init__(self, partner: PartnerClient):
        self._partner = partner
        self._handlers = {ids.QUOTE: self._quote, ids.CONVERT: self._convert, ids.STATUS: self._status}

    def handle(self, capability: str, payload: dict[str, str]) -> Outcome:
        expected = set(TOOLS[capability].input_schema["required"])
        if set(payload) != expected:
            return _invalid(f"payload must contain exactly: {', '.join(sorted(expected))}")
        try:
            return self._handlers[capability](payload)
        except PartnerUnavailable as error:
            return _unknown(str(error))
        except (KeyError, TypeError):
            return _unknown("partner response is missing a required field")

    def _quote(self, payload: dict[str, str]) -> Outcome:
        status, manifest = self._partner.call("GET", "/v1/manifest")
        if status != 200:
            return _partner_error(status, manifest)
        status, quote = self._partner.call(
            "POST",
            "/v1/quotes",
            json.dumps(
                {
                    "protocolVersion": manifest["protocolVersion"],
                    "partnerId": manifest["partnerId"],
                    "direction": payload["direction"],
                    "userId": payload["user_id"],
                    "amountIn": payload["amount_in"],
                }
            ),
        )
        if status != 201:
            return _partner_error(status, quote)
        return "completed", {
            "quote_id": str(quote["quoteId"]),
            "quote_hash": str(quote["quoteHash"]),
            "partner_id": str(quote["partnerId"]),
            "user_id": str(quote["userId"]),
            "direction": str(quote["direction"]),
            "asset_symbol": str(quote["assetSymbol"]),
            "amount_in": str(quote["amountIn"]),
            "amount_out": str(quote["amountOut"]),
            "expires_at": str(quote["expiresAt"]),
            # EIP-712 domain. The wallet must compare it with the values it has pinned.
            "chain_id": str(manifest["chainId"]),
            "verifying_contract": str(manifest["verifyingContract"]),
            # The wallet recomputes quoteHash, so it needs the whole quote.
            "quote_json": json.dumps(quote, ensure_ascii=False, separators=(",", ":")),
        }

    def _convert(self, payload: dict[str, str]) -> Outcome:
        key = payload["idempotency_key"]
        if not re.fullmatch(r"[\x21-\x7e]{1,255}", key):
            return _invalid("idempotency_key must be 1 to 255 visible ASCII characters")
        body = payload["conversion_request_json"]

        # Forwarded unchanged, with or without an approval. The partner verifies the owner's
        # EIP-712 signature against its own records. Do not add a shortcut here: having a
        # valid MeshKit signature only proves which app is asking.
        status, receipt = self._partner.call("POST", "/v1/conversions", body, {"Idempotency-Key": key})
        if status not in (200, 201):
            return _partner_error(status, receipt)

        fields = _receipt_fields(receipt)
        # The partner accepted this body, so it is valid JSON with a conversionId.
        try:
            requested_id = json.loads(body)["conversionId"]
        except (ValueError, KeyError, TypeError):
            return _unknown("partner accepted a request without a readable conversionId")
        if fields["conversion_id"].lower() != str(requested_id).lower():
            return _unknown("partner receipt is for another conversion")
        if fields["state"] == "SETTLED":
            return "completed", fields
        return ("pending" if fields["state"] in PENDING_STATES else "failed"), fields

    def _status(self, payload: dict[str, str]) -> Outcome:
        conversion_id = payload["conversion_id"]
        if not re.fullmatch(r"0x[0-9a-fA-F]{64}", conversion_id):
            return _invalid("conversion_id must be 32-byte hex")
        status, receipt = self._partner.call("GET", f"/v1/conversions/{conversion_id}")
        if status != 200:
            return _partner_error(status, receipt)
        # "completed" refers to the lookup. The conversion's outcome is in "state".
        return "completed", _receipt_fields(receipt)


class MeshServer(ThreadingHTTPServer):
    daemon_threads = True
    # On macOS, address reuse would let us silently shadow a server on *:port.
    allow_reuse_address = False

    def __init__(self, port: int, partner: PartnerClient, caller_public_key: str, receipt_seed: bytes):
        self.adapter = PartnerAdapter(partner)
        self.nonces = NonceStore()
        self.signer = MeshReceiptSigner.from_seed(ids.RECEIPT_KEY_ID, receipt_seed)
        self.trust = MeshSenderTrust(
            caller_app_id=ids.CALLER_APP_ID,
            caller_bundle_id=ids.CALLER_BUNDLE_ID,
            request_signing_algorithm="Ed25519",
            request_signing_key_id=ids.CALLER_KEY_ID,
            public_key_base64=caller_public_key,
        )
        super().__init__(("127.0.0.1", port), Handler)

    def accept(self, body: dict, headers: dict[str, str]):
        """Returns the verified request, or raises MeshValidationError."""
        try:
            request = mcpv2.extract_mesh_request(body, headers)
            capability = request.target.capability_id
            if capability not in TOOLS:
                raise MeshValidationError("unsupported_capability", "unsupported capability")
            # validate_and_accept reserves the nonce before it checks the signature. Checking
            # the signature first stops unauthenticated callers from using up nonces.
            verify_signature(request, self.trust)
            validate_and_accept(
                request=request,
                policy=TARGET_POLICIES[capability],
                invocation_policy=INVOCATION_POLICIES[capability],
                trust=self.trust,
                reserve_nonce=self.nonces.reserve,
            )
            return request
        except MeshValidationError:
            raise
        except Exception as error:  # Fail closed on input that MeshKit does not expect.
            raise MeshValidationError("invalid_encoding", "malformed MeshKit request") from error

    def call_tool(self, body: dict, headers: dict[str, str], rpc_id) -> dict:
        try:
            request = self.accept(body, headers)
        except MeshValidationError as error:
            return mcpv2.build_error(rpc_id, error)
        status, result = self.adapter.handle(request.target.capability_id, request.payload)
        receipt = self.signer.make_receipt(
            receipt_id=f"rcpt-{uuid4().hex}",
            request=request,
            target_app_id=ids.TARGET_APP_ID,
            target_bundle_id=ids.TARGET_BUNDLE_ID,
            status=status,
            result=result,
            nonce=uuid4().hex,
            timestamp=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        )
        return mcpv2.build_tool_result(receipt, rpc_id)


class Handler(BaseHTTPRequestHandler):
    server: MeshServer
    timeout = 30

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            length = -1
        if not 0 <= length <= MAX_MESH_BODY_BYTES:
            self._rpc_error(None, -32600, "invalid request size", http_status=400)
            return
        try:
            body = json.loads(self.rfile.read(length))
        except (ValueError, RecursionError):
            self._rpc_error(None, -32700, "parse error", http_status=400)
            return
        rpc_id = body.get("id") if isinstance(body, dict) else None
        if not isinstance(body, dict) or isinstance(rpc_id, bool) or not isinstance(rpc_id, (str, int)):
            self._rpc_error(None, -32600, "invalid request", http_status=400)
            return

        method = body.get("method")
        if method == "tools/call":
            self._reply(self.server.call_tool(body, dict(self.headers.items()), rpc_id))
        elif method == "tools/list":
            self._result(rpc_id, {"tools": [tool.to_tool() for tool in TOOLS.values()]})
        elif method == "server/discover":
            self._result(
                rpc_id,
                {
                    "protocolVersions": [mcpv2.PROTOCOL_VERSION],
                    "serverInfo": {"name": ids.TARGET_APP_ID, "version": "0.1.0"},
                    "capabilities": {"tools": {}},
                },
            )
        else:
            self._rpc_error(rpc_id, -32601, "method not found")

    def _result(self, rpc_id, result: dict) -> None:
        self._reply({"jsonrpc": "2.0", "id": rpc_id, "result": result})

    def _rpc_error(self, rpc_id, code: int, message: str, http_status: int = 200) -> None:
        self._reply({"jsonrpc": "2.0", "id": rpc_id, "error": {"code": code, "message": message}}, http_status)

    def _reply(self, obj: dict, http_status: int = 200) -> None:
        data = json.dumps(obj).encode("utf-8")
        self.send_response(http_status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format, *args):
        pass


def _key_bytes(value: str, name: str) -> bytes:
    raw = ed25519.decode_base64(value)
    if raw is None or len(raw) != 32:
        raise ValueError(f"{name} must be 32 bytes in base64")
    return raw


def main() -> int:
    parser = argparse.ArgumentParser(description="MeshKit adapter for a mobile-web3 partner server")
    parser.add_argument("--partner-url", required=True, help="http:// loopback URL of the partner server")
    parser.add_argument("--caller-public-key", required=True, help="Ed25519 public key (base64) of the trusted agent app")
    parser.add_argument("--port", type=int, default=8790, help="port on 127.0.0.1; 0 picks a free one (default: 8790)")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535 or args.port in RESERVED_PORTS:
        parser.error(f"--port must be 0 to 65535 and not one of {RESERVED_PORTS}")
    try:
        partner = PartnerClient(args.partner_url)
        _key_bytes(args.caller_public_key, "--caller-public-key")
        seed_env = os.environ.pop("MESHKIT_RECEIPT_SEED", None)
        seed = _key_bytes(seed_env, "MESHKIT_RECEIPT_SEED") if seed_env else secrets.token_bytes(32)
    except ValueError as error:
        parser.error(str(error))

    try:
        server = MeshServer(args.port, partner, args.caller_public_key, seed)
    except OSError as error:
        print(f"cannot listen on 127.0.0.1:{args.port}: {error.strerror}", file=sys.stderr)
        return 1
    public_key = base64.b64encode(ed25519.public_key_raw(ed25519.private_key_from_seed(seed))).decode("ascii")
    print(f"MeshKit adapter: http://127.0.0.1:{server.server_port}")
    print(f"Receipt public key: {public_key}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
