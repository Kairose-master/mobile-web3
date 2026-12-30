"""MeshKit mini-app in front of a mobile-web3 partner server.

    agent app --MeshKit--> this adapter --HTTP--> partner server (App2App v1)

MeshKit authenticates the calling app, binds the payload to a one-time nonce and
signs the receipts. It does NOT authorize value movement. A conversion settles only
if the partner server accepts the owner's EIP-712 approval inside the
ConversionRequest. This adapter forwards that request and reports the partner's
decision; it has no way to approve anything itself.

It does restrict which users each calling app may ask about, and it reports a
partner receipt only after verifying the partner's signature on it.

Run with the venv from setup.sh. See README.md.
"""

import argparse
import base64
import http.client
import json
import os
import re
import secrets
import sqlite3
import subprocess
import sys
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Callable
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

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[1]
DEFAULT_NONCE_DB = HERE / ".state" / "nonces.sqlite3"
RECEIPT_VERIFIER = ["node", "--import", "tsx", "examples/meshkit/verify_receipt.ts"]
RECEIPT_VERIFIER_TIMEOUT_SECONDS = 20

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
# has no signed registry: the operator pins each caller's public key at startup instead,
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


@dataclass(frozen=True)
class TrustedCaller:
    trust: MeshSenderTrust
    users: frozenset[str] | None  # None allows every user (--caller-public-key only).

    def may_access(self, user_id: object) -> bool:
        return self.users is None or (isinstance(user_id, str) and user_id in self.users)


def trusted_caller(
    public_key: str,
    users: frozenset[str] | None = None,
    app_id: str = ids.CALLER_APP_ID,
    bundle_id: str = ids.CALLER_BUNDLE_ID,
    key_id: str = ids.CALLER_KEY_ID,
) -> TrustedCaller:
    """With only a public key, this is the single-caller mode of --caller-public-key."""
    trust = MeshSenderTrust(
        caller_app_id=app_id,
        caller_bundle_id=bundle_id,
        request_signing_algorithm="Ed25519",
        request_signing_key_id=key_id,
        public_key_base64=public_key,
    )
    return TrustedCaller(trust, users)


def load_callers(path: str) -> list[TrustedCaller]:
    """Reads a --callers file. Raises ValueError on anything unexpected."""
    try:
        entries = json.loads(Path(path).read_text("utf-8"))
    except (OSError, ValueError) as error:
        raise ValueError(f"cannot read --callers file: {error}") from error
    if not isinstance(entries, list) or not entries:
        raise ValueError("--callers file must contain a non-empty JSON array")
    names = ("app_id", "bundle_id", "key_id", "public_key_base64")
    callers, identities, keys = [], set(), set()
    for index, entry in enumerate(entries):
        where = f"--callers entry {index}"
        if not isinstance(entry, dict) or set(entry) != {*names, "users"}:
            raise ValueError(f"{where} must have exactly these fields: {', '.join(names)}, users")
        if not all(isinstance(entry[name], str) and entry[name].strip() for name in names):
            raise ValueError(f"{where}: {', '.join(names)} must be non-empty strings")
        users = entry["users"]
        if not isinstance(users, list) or not users or not all(isinstance(user, str) and user for user in users):
            raise ValueError(f"{where}: users must be a non-empty array of user IDs")
        identity = (entry["app_id"], entry["key_id"])
        key = _key_bytes(entry["public_key_base64"], f"{where}: public_key_base64")
        # Two apps with one key could sign in each other's name.
        if identity in identities or key in keys:
            raise ValueError(f"{where} repeats an app_id and key_id pair or a public key")
        identities.add(identity)
        keys.add(key)
        callers.append(
            trusted_caller(
                entry["public_key_base64"], frozenset(users), entry["app_id"], entry["bundle_id"], entry["key_id"]
            )
        )
    return callers


class StateStore:
    """Used nonces, and which user each conversion was submitted for, in SQLite.

    A request can be dated up to max-age in the future and stays fresh for max-age
    after that, so a nonce is kept for longer than both windows together.
    """

    _KEEP_SECONDS = 2 * DEFAULT_MAX_AGE_SECONDS + 60

    def __init__(self, path: str | Path):
        path = Path(path)
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.close(os.open(path, os.O_CREAT | os.O_RDWR, 0o600))
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, timeout=10, check_same_thread=False)
        with self._db:
            self._db.execute(
                "CREATE TABLE IF NOT EXISTS nonces (app_id TEXT NOT NULL, key_id TEXT NOT NULL, nonce TEXT NOT NULL,"
                " reserved_at REAL NOT NULL, UNIQUE (app_id, key_id, nonce))"
            )
            self._db.execute("CREATE INDEX IF NOT EXISTS nonces_reserved_at ON nonces (reserved_at)")
            self._db.execute(
                "CREATE TABLE IF NOT EXISTS conversions (conversion_id TEXT NOT NULL, user_id TEXT NOT NULL,"
                " quote_hash TEXT NOT NULL, UNIQUE (conversion_id, user_id, quote_hash))"
            )

    def reserve_nonce(self, app_id: str, key_id: str, nonce: str) -> bool:
        """True exactly once per nonce, also across threads, processes and restarts."""
        now = time.time()  # Wall clock, because entries outlive the process.
        with self._lock, self._db:
            self._db.execute("DELETE FROM nonces WHERE reserved_at < ?", (now - self._KEEP_SECONDS,))
            inserted = self._db.execute(
                "INSERT INTO nonces VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", (app_id, key_id, nonce, now)
            )
            return inserted.rowcount == 1

    def record_conversion(self, conversion_id: str, user_id: str, quote_hash: str) -> None:
        with self._lock, self._db:
            self._db.execute(
                "INSERT INTO conversions VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
                (conversion_id.lower(), user_id, quote_hash.lower()),
            )

    def conversions(self, conversion_id: str) -> list[tuple[str, str]]:
        """(user ID, quote hash) of each recorded submission of this conversion."""
        with self._lock:
            return self._db.execute(
                "SELECT user_id, quote_hash FROM conversions WHERE conversion_id = ?", (conversion_id.lower(),)
            ).fetchall()

    def close(self) -> None:
        with self._lock:
            self._db.close()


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


def verify_partner_receipt(receipt: dict, manifest: dict) -> bool:
    """Checks the partner's Ed25519 signature with the TypeScript reference implementation."""
    try:
        result = subprocess.run(
            RECEIPT_VERIFIER,
            input=json.dumps({"receipt": receipt, "manifest": manifest}),
            stdout=subprocess.PIPE,
            text=True,
            cwd=REPO_ROOT,
            timeout=RECEIPT_VERIFIER_TIMEOUT_SECONDS,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise PartnerUnavailable("the partner receipt could not be verified") from error
    verdict = result.stdout.strip()
    if result.returncode != 0 or verdict not in ("valid", "invalid"):
        raise PartnerUnavailable("the partner receipt could not be verified")
    return verdict == "valid"


class PartnerReceiptInvalid(Exception):
    """The partner's receipt is not signed by a key in its manifest."""


# (MeshKit receipt status, receipt result). Only "completed" means success.
Outcome = tuple[str, dict[str, str]]


def _invalid(detail: str) -> Outcome:
    return "refused", {"error_code": "ADAPTER_INVALID_PAYLOAD", "error_detail": detail}


def _forbidden() -> Outcome:
    # Always the same text, so that it does not reveal whether a user or conversion exists.
    return "refused", {
        "error_code": "ADAPTER_FORBIDDEN",
        "error_detail": "this caller may not access the requested user or conversion",
    }


def _unknown(detail: str, code: str = "ADAPTER_OUTCOME_UNKNOWN") -> Outcome:
    return "unknown", {"error_code": code, "error_detail": detail}


def _partner_error(status: int, body: dict) -> Outcome:
    code = body.get("code")
    if status < 400 or not isinstance(code, str) or not code.startswith("MW3_"):
        return _unknown(f"unexpected partner response with HTTP status {status}")
    return ("refused" if status < 500 else "failed"), {
        "error_code": code,
        "error_detail": str(body.get("detail", "")),
        "http_status": str(status),
    }


def _unique_members(pairs: list[tuple[str, object]]) -> dict:
    members = dict(pairs)
    if len(members) != len(pairs):
        raise ValueError("duplicate member")
    return members


def _parse_request(body: str) -> dict:
    """The ConversionRequest, or {} if it is unreadable or two parsers could read it differently."""
    try:
        request = json.loads(body, object_pairs_hook=_unique_members)
    except (ValueError, RecursionError):
        return {}
    return request if isinstance(request, dict) else {}


def _receipt_fields(receipt: dict) -> dict[str, str]:
    """A verified partner receipt as strings, plus the signed original for auditing."""
    fields = {
        "conversion_id": receipt["conversionId"],
        "state": receipt["state"],
        "receipt_id": receipt["receiptId"],
        "partner_receipt_json": json.dumps(receipt, ensure_ascii=False, separators=(",", ":")),
        "partner_receipt_verified": "true",
    }
    if receipt.get("settlementTxHash"):
        fields["tx_hash"] = receipt["settlementTxHash"]
    if not all(isinstance(value, str) for value in fields.values()):
        raise TypeError("partner receipt has a field of the wrong type")
    return fields


class PartnerAdapter:
    """Maps each capability to partner API calls.

    Decides which users a caller may ask about. Whether a conversion is authorized is
    decided by the partner alone.
    """

    def __init__(
        self,
        partner: PartnerClient,
        state: StateStore,
        verify_receipt: Callable[[dict, dict], bool] = verify_partner_receipt,
    ):
        self._partner = partner
        self._state = state
        self._verify_receipt = verify_receipt
        self._handlers = {ids.QUOTE: self._quote, ids.CONVERT: self._convert, ids.STATUS: self._status}

    def handle(self, capability: str, payload: dict[str, str], caller: TrustedCaller) -> Outcome:
        expected = set(TOOLS[capability].input_schema["required"])
        if set(payload) != expected:
            return _invalid(f"payload must contain exactly: {', '.join(sorted(expected))}")
        try:
            return self._handlers[capability](payload, caller)
        except sqlite3.Error:
            return _unknown("the adapter's state database is not usable")

    def _verified_fields(self, receipt: dict, conversion_id: object) -> dict[str, str]:
        """Raises unless the partner signed this receipt, for this conversion."""
        # Read the manifest every time, so that a revoked key stops working at once.
        status, manifest = self._partner.call("GET", "/v1/manifest")
        if status != 200:
            raise PartnerUnavailable("the partner receipt could not be verified without a manifest")
        if not self._verify_receipt(receipt, manifest):
            raise PartnerReceiptInvalid
        fields = _receipt_fields(receipt)
        if fields["conversion_id"].lower() != str(conversion_id).lower():
            raise PartnerUnavailable("partner receipt is for another conversion")
        return fields

    def _guarded(self, call: Callable[[], Outcome]) -> Outcome:
        try:
            return call()
        except PartnerUnavailable as error:
            return _unknown(str(error))
        except PartnerReceiptInvalid:
            return _unknown("the partner receipt has no valid signature", "ADAPTER_PARTNER_RECEIPT_INVALID")
        except (KeyError, TypeError):
            return _unknown("partner response is missing a required field")

    def _quote(self, payload: dict[str, str], caller: TrustedCaller) -> Outcome:
        if not caller.may_access(payload["user_id"]):
            return _forbidden()
        return self._guarded(lambda: self._request_quote(payload))

    def _request_quote(self, payload: dict[str, str]) -> Outcome:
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

    def _convert(self, payload: dict[str, str], caller: TrustedCaller) -> Outcome:
        key = payload["idempotency_key"]
        if not re.fullmatch(r"[\x21-\x7e]{1,255}", key):
            return _invalid("idempotency_key must be 1 to 255 visible ASCII characters")
        body = payload["conversion_request_json"]
        request = _parse_request(body)
        if not caller.may_access(request.get("userId")):
            return _forbidden()

        outcome = self._guarded(lambda: self._submit(body, key, request))
        # A refused request created no conversion. Recording it would let a caller claim the
        # conversion ID of another user. Every other outcome may have created one.
        claim = [request.get(name) for name in ("conversionId", "userId", "quoteHash")]
        if outcome[0] != "refused" and all(isinstance(value, str) for value in claim):
            self._state.record_conversion(*claim)
        return outcome

    def _submit(self, body: str, key: str, request: dict) -> Outcome:
        # Forwarded unchanged, with or without an approval. The partner verifies the owner's
        # EIP-712 signature against its own records. Do not add a shortcut here: having a
        # valid MeshKit signature only proves which app is asking.
        status, receipt = self._partner.call("POST", "/v1/conversions", body, {"Idempotency-Key": key})
        if status not in (200, 201):
            return _partner_error(status, receipt)
        fields = self._verified_fields(receipt, request.get("conversionId"))
        if fields["state"] == "SETTLED":
            return "completed", fields
        return ("pending" if fields["state"] in PENDING_STATES else "failed"), fields

    def _status(self, payload: dict[str, str], caller: TrustedCaller) -> Outcome:
        conversion_id = payload["conversion_id"]
        if not re.fullmatch(r"0x[0-9a-fA-F]{64}", conversion_id):
            return _invalid("conversion_id must be 32-byte hex")
        quote_hashes = None
        if caller.users is not None:
            # Receipts name no user, so this relies on the conversions recorded by _convert.
            # Unrecorded IDs are refused without asking the partner whether they exist.
            quote_hashes = {
                quote_hash for user, quote_hash in self._state.conversions(conversion_id) if caller.may_access(user)
            }
            if not quote_hashes:
                return _forbidden()
        return self._guarded(lambda: self._look_up(conversion_id, quote_hashes))

    def _look_up(self, conversion_id: str, quote_hashes: set[str] | None) -> Outcome:
        status, receipt = self._partner.call("GET", f"/v1/conversions/{conversion_id}")
        if status != 200:
            return _partner_error(status, receipt)
        fields = self._verified_fields(receipt, conversion_id)
        # The quote hash covers the user ID, so it shows that the recorded user is the right one
        # even if the partner never confirmed the submission.
        if quote_hashes is not None and receipt["quoteHash"].lower() not in quote_hashes:
            return _forbidden()
        # "completed" refers to the lookup. The conversion's outcome is in "state".
        return "completed", fields


class MeshServer(ThreadingHTTPServer):
    daemon_threads = True
    # On macOS, address reuse would let us silently shadow a server on *:port.
    allow_reuse_address = False

    def __init__(
        self, port: int, partner: PartnerClient, callers: list[TrustedCaller], receipt_seed: bytes, state: StateStore
    ):
        self.adapter = PartnerAdapter(partner, state)
        self.state = state
        self.signer = MeshReceiptSigner.from_seed(ids.RECEIPT_KEY_ID, receipt_seed)
        self.callers = {
            (caller.trust.caller_app_id, caller.trust.request_signing_key_id): caller for caller in callers
        }
        super().__init__(("127.0.0.1", port), Handler)

    def accept(self, body: dict, headers: dict[str, str]):
        """Returns the verified request and its caller, or raises MeshValidationError."""
        try:
            request = mcpv2.extract_mesh_request(body, headers)
            capability = request.target.capability_id
            if capability not in TOOLS:
                raise MeshValidationError("unsupported_capability", "unsupported capability")
            # Both values are covered by the signature, which is checked against this caller's key.
            app_id, key_id = request.caller.app_id, request.caller.public_key_id
            caller = self.callers.get((app_id, key_id))
            if caller is None:
                raise MeshValidationError("trusted_caller_mismatch", "unknown caller")
            # validate_and_accept reserves the nonce before it checks the signature. Checking
            # the signature first stops unauthenticated callers from using up nonces.
            verify_signature(request, caller.trust)
            validate_and_accept(
                request=request,
                policy=MeshTargetPolicy(
                    allowed_caller_app_id=app_id, target_bundle_id=ids.TARGET_BUNDLE_ID, capability_id=capability
                ),
                invocation_policy=INVOCATION_POLICIES[capability],
                trust=caller.trust,
                reserve_nonce=lambda nonce: self.state.reserve_nonce(app_id, key_id, nonce),
            )
            return request, caller
        except MeshValidationError:
            raise
        except sqlite3.Error as error:  # Without the database, a replay would go unnoticed.
            raise MeshValidationError("nonce_store_unavailable", "nonce store is not usable") from error
        except Exception as error:  # Fail closed on input that MeshKit does not expect.
            raise MeshValidationError("invalid_encoding", "malformed MeshKit request") from error

    def call_tool(self, body: dict, headers: dict[str, str], rpc_id) -> dict:
        try:
            request, caller = self.accept(body, headers)
        except MeshValidationError as error:
            return mcpv2.build_error(rpc_id, error)
        status, result = self.adapter.handle(request.target.capability_id, request.payload, caller)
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
    callers_group = parser.add_mutually_exclusive_group(required=True)
    callers_group.add_argument("--callers", help="JSON file that lists the trusted agent apps and their users")
    callers_group.add_argument(
        "--caller-public-key", help="Ed25519 public key (base64) of a single agent app, trusted for every user"
    )
    parser.add_argument(
        "--nonce-db", default=str(DEFAULT_NONCE_DB), help="SQLite file for used nonces (default: %(default)s)"
    )
    parser.add_argument("--port", type=int, default=8790, help="port on 127.0.0.1; 0 picks a free one (default: 8790)")
    args = parser.parse_args()
    if not 0 <= args.port <= 65535 or args.port in RESERVED_PORTS:
        parser.error(f"--port must be 0 to 65535 and not one of {RESERVED_PORTS}")
    try:
        partner = PartnerClient(args.partner_url)
        if args.callers is not None:
            callers = load_callers(args.callers)
        else:
            _key_bytes(args.caller_public_key, "--caller-public-key")
            callers = [trusted_caller(args.caller_public_key)]
        seed_env = os.environ.pop("MESHKIT_RECEIPT_SEED", None)
        seed = _key_bytes(seed_env, "MESHKIT_RECEIPT_SEED") if seed_env else secrets.token_bytes(32)
    except ValueError as error:
        parser.error(str(error))

    try:
        state = StateStore(args.nonce_db)
    except (OSError, sqlite3.Error) as error:
        print(f"cannot open --nonce-db {args.nonce_db}: {error}", file=sys.stderr)
        return 1
    try:
        server = MeshServer(args.port, partner, callers, seed, state)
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
