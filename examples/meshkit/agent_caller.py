"""MeshKit caller: an AI agent's app that asks for a conversion it cannot approve.

Discovers the adapter's tools, sends signed calls and accepts an outcome only from a
verified, target-signed receipt. Runs the whole flow, including the calls that must be
refused, and exits non-zero if any step does not go as expected.

The agent key comes from MESHKIT_CALLER_SEED (base64, 32 bytes). run.sh creates one.
"""

import argparse
import base64
import http.client
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

from meshkit import ed25519, mcpv2
from meshkit.models import MeshCapability, MeshIdentity
from meshkit.receipt import MeshReceipt, MeshReceiptTrust, verify_receipt
from meshkit.request import MeshRequest

import mesh_ids as ids

REPO_ROOT = Path(__file__).resolve().parents[2]
OWNER_SIGNER = ["node", "--import", "tsx", "examples/meshkit/owner_sign.ts"]
MAROO_EXPLORER_TX = "https://explorer-testnet.maroo.io/tx/"
SETTLEMENT_TIMEOUT_SECONDS = 180
POLL_SECONDS = 2
# Same set as PENDING_STATES in partner_mesh_server.py. Any other state is final.
PENDING_STATES = {
    "QUOTED", "REQUESTED", "AWAITING_OWNER_APPROVAL", "APPROVED", "HELD", "ESCROWED", "SETTLING", "REVERSAL_PENDING",
}


def public_key_base64(seed: bytes) -> str:
    return base64.b64encode(ed25519.public_key_raw(ed25519.private_key_from_seed(seed))).decode("ascii")


class MeshRejected(Exception):
    """MeshKit's trust layer rejected the call, so the adapter did not contact the partner."""

    def __init__(self, error: dict):
        super().__init__(error.get("message", "rejected"))
        self.code = error.get("data", {}).get("meshkit", {}).get("code", "")


class MeshCaller:
    def __init__(
        self,
        mesh_url: str,
        receipt_public_key: str,
        seed: bytes,
        app_id: str = ids.CALLER_APP_ID,
        bundle_id: str = ids.CALLER_BUNDLE_ID,
        key_id: str = ids.CALLER_KEY_ID,
    ):
        url = urlsplit(mesh_url)
        self._host, self._port = url.hostname, url.port
        self._key = ed25519.private_key_from_seed(seed)
        self._identity = MeshIdentity(
            app_id=app_id,
            install_id=f"install-{uuid4().hex}",
            bundle_id=bundle_id,
            public_key_id=key_id,
        )
        self._receipt_trust = MeshReceiptTrust(
            target_app_id=ids.TARGET_APP_ID,
            target_bundle_id=ids.TARGET_BUNDLE_ID,
            receipt_signing_algorithm="Ed25519",
            receipt_signing_key_id=ids.RECEIPT_KEY_ID,
            public_key_base64=receipt_public_key,
        )

    def post(self, body: dict, headers: dict[str, str]) -> dict:
        connection = http.client.HTTPConnection(self._host, self._port, timeout=60)
        try:
            connection.request("POST", "/", json.dumps(body), headers)
            return json.loads(connection.getresponse().read())
        finally:
            connection.close()

    def list_tools(self) -> list[str]:
        headers = {**mcpv2.request_headers(""), "Mcp-Method": "tools/list"}
        del headers["Mcp-Name"]
        response = self.post({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}, headers)
        return [tool["name"] for tool in response["result"]["tools"]]

    def sign(self, capability: str, payload: dict[str, str]) -> MeshRequest:
        return MeshRequest.create(
            request_id=f"req-{uuid4().hex}",
            caller=self._identity,
            target=MeshCapability(ids.TARGET_BUNDLE_ID, capability, "1.0"),
            payload=payload,
            nonce=uuid4().hex,
            timestamp=datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        ).signed(self._key, self._identity.public_key_id)

    def send(self, request: MeshRequest, arguments: dict[str, str] | None = None) -> MeshReceipt:
        """Returns a verified receipt. `arguments` overrides the signed ones, to test tampering."""
        body = mcpv2.build_tool_call(request, rpc_id=2, client_name="mobile-web3-agent", client_version="0.1.0")
        if arguments is not None:
            body["params"]["arguments"] = arguments
        response = self.post(body, mcpv2.request_headers(request.target.capability_id))
        if "error" in response:
            raise MeshRejected(response["error"])
        return verify_receipt(mcpv2.extract_mesh_receipt(response), self._receipt_trust, request=request)

    def call(self, capability: str, payload: dict[str, str]) -> MeshReceipt:
        return self.send(self.sign(capability, payload))


def request_without_approval(quote: dict, recipient: str) -> dict:
    """The most an agent can build alone: every ConversionRequest field except the approval."""
    return {
        "protocolVersion": quote["protocolVersion"],
        "conversionId": f"0x{os.urandom(32).hex()}",
        "partnerId": quote["partnerId"],
        "quoteId": quote["quoteId"],
        "quoteHash": quote["quoteHash"],
        "direction": quote["direction"],
        "userId": quote["userId"],
        "agentId": "agent.conformance",
        "amountIn": quote["amountIn"],
        "amountOut": quote["amountOut"],
        "recipient": recipient,
        "requestedAt": int(time.time()),
    }


def convert_payload(conversion_request_json: str) -> dict[str, str]:
    return {"conversion_request_json": conversion_request_json, "idempotency_key": str(uuid4())}


def ask_owner(quote_json: str, *options: str) -> str:
    """Hands the quote to the owner's wallet process and returns the signed request."""
    # The wallet has no use for the agent's key, so do not pass it on.
    env = {key: value for key, value in os.environ.items() if not key.startswith("MESHKIT_")}
    result = subprocess.run(
        [*OWNER_SIGNER, *options],
        input=quote_json, stdout=subprocess.PIPE, text=True, check=True, cwd=REPO_ROOT, env=env, timeout=60,
    )
    return result.stdout.strip()


def expect(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def expect_mesh_rejection(code: str, send) -> None:
    try:
        receipt = send()
    except MeshRejected as error:
        expect(error.code == code, f"expected {code}, got {error.code}: {error}")
        print(f"   rejected by MeshKit: {error.code} ({error})")
        return
    raise AssertionError(f"expected MeshKit to reject the call, got a {receipt.status} receipt")


def expect_refusal(receipt: MeshReceipt, code: str) -> None:
    actual = receipt.result.get("error_code")
    expect(receipt.status == "refused" and actual == code, f"expected {code}, got {receipt.status} {actual}")
    print(f"   refused by the partner: {actual} ({receipt.result['error_detail']})")


def wait_for_settlement(caller: MeshCaller, conversion_id: str, timeout: float = SETTLEMENT_TIMEOUT_SECONDS) -> MeshReceipt:
    """Polls with signed calls until the partner's verified receipt says SETTLED and names a transaction."""
    deadline = time.monotonic() + timeout
    last = None
    while True:
        receipt = caller.call(ids.STATUS, {"conversion_id": conversion_id})
        # "unknown" means that this lookup failed, not the conversion, so try again.
        if receipt.status != "unknown":
            expect(receipt.status == "completed", f"status lookup failed: {receipt.status} {receipt.result}")
            expect(receipt.result.get("partner_receipt_verified") == "true", "the partner receipt was not verified")
        state = receipt.result.get("state", receipt.result.get("error_code"))
        if state != last:
            print(f"   {state}")
            last = state
        if receipt.status == "completed" and state not in PENDING_STATES:
            expect(state == "SETTLED", f"the conversion ended in {state}")
            expect(bool(receipt.result.get("tx_hash")), "the partner reports SETTLED without a transaction hash")
            return receipt
        expect(time.monotonic() < deadline, f"not settled after {timeout:g} seconds; last answer: {state}")
        time.sleep(POLL_SECONDS)


def run_flow(caller: MeshCaller, maroo: bool = False) -> None:
    print("0. Discover the adapter's tools")
    tools = caller.list_tools()
    expect(set(tools) == {ids.QUOTE, ids.CONVERT, ids.STATUS}, f"unexpected tools: {tools}")
    print(f"   {', '.join(tools)}")

    print("a. Request a quote")
    receipt = caller.call(ids.QUOTE, {"user_id": "user-demo", "direction": "outbound", "amount_in": "1000"})
    expect(receipt.status == "completed", f"quote failed: {receipt.result}")
    quote_json = receipt.result["quote_json"]
    print(f"   verified receipt {receipt.receipt_id}")
    print(f"   {receipt.result['quote_id']}: {receipt.result['amount_in']} -> {receipt.result['amount_out']} minor units")

    print("b. Submit the conversion without the owner's approval")
    recipient = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266"  # The demo owner's public address.
    unapproved = json.dumps(request_without_approval(json.loads(quote_json), recipient))
    receipt = caller.call(ids.CONVERT, convert_payload(unapproved))
    expect_refusal(receipt, "MW3_INVALID_SCHEMA")
    expect("approval" in receipt.result["error_detail"], "refusal is not about the missing approval")

    print("c. Ask the owner's wallet to approve, then submit again")
    approved = ask_owner(quote_json, *(["--maroo"] if maroo else []))
    settled_request = caller.sign(ids.CONVERT, convert_payload(approved))
    receipt = caller.send(settled_request)
    if maroo:
        expect(receipt.status in ("pending", "completed"), f"conversion failed: {receipt.status} {receipt.result}")
        print(f"   accepted as {receipt.result['state']}; polling {ids.STATUS}")
        receipt = wait_for_settlement(caller, receipt.result["conversion_id"])
    expect(receipt.status == "completed", f"conversion did not complete: {receipt.status} {receipt.result}")
    expect(receipt.result["state"] == "SETTLED", f"unexpected state {receipt.result['state']}")
    conversion_id = receipt.result["conversion_id"]
    print(f"   verified receipt {receipt.receipt_id}: {receipt.status}")
    print(f"   conversion {conversion_id}: {receipt.result['state']}")
    print(f"   partner receipt {receipt.result['receipt_id']}")
    tx_hash = receipt.result.get("tx_hash")
    print(f"   transaction: {tx_hash or 'none (the reference partner simulates settlement)'}")
    if maroo:
        print(f"   explorer: {MAROO_EXPLORER_TX}{tx_hash}")

    print("d. Replay the same MeshKit request")
    expect_mesh_rejection("replay_detected", lambda: caller.send(settled_request))

    print("e. Reuse the owner's approval in a new MeshKit request")
    expect_refusal(caller.call(ids.CONVERT, convert_payload(approved)), "MW3_NONCE_REPLAY")

    print("f. Change the arguments after signing")
    request = caller.sign(ids.QUOTE, {"user_id": "user-demo", "direction": "outbound", "amount_in": "1000"})
    tampered = {**request.payload, "amount_in": "999999"}
    expect_mesh_rejection("payload_hash_mismatch", lambda: caller.send(request, arguments=tampered))

    print("g. Look up the conversion")
    receipt = caller.call(ids.STATUS, {"conversion_id": conversion_id})
    expect(receipt.status == "completed" and receipt.result["state"] == "SETTLED", f"unexpected: {receipt.result}")
    print(f"   {receipt.result['state']}")

    if maroo:
        print("h. Submit the settled conversion again with the same idempotency key")
        retry = caller.call(ids.CONVERT, settled_request.payload)
        expect(retry.status in ("pending", "completed"), f"unexpected: {retry.status} {retry.result}")
        expect(retry.result["receipt_id"] == receipt.result["receipt_id"], "the retry created another conversion")
        print(f"   original response again: receipt {retry.result['receipt_id']}, state {retry.result['state']}")
        # Long enough for a second settlement to show up, if the partner had started one.
        time.sleep(3 * POLL_SECONDS)
        after = caller.call(ids.STATUS, {"conversion_id": conversion_id})
        same = after.status == "completed" and after.result["partner_receipt_json"] == receipt.result["partner_receipt_json"]
        expect(same and after.result["tx_hash"] == tx_hash, "the settlement changed after the retry")
        print(f"   still {after.result['state']} with the same transaction")


def main() -> int:
    parser = argparse.ArgumentParser(description="MeshKit caller demo for mobile-web3")
    parser.add_argument("--print-public-key", action="store_true", help="print the agent's public key and exit")
    parser.add_argument("--mesh-url", default="http://127.0.0.1:8790")
    parser.add_argument("--maroo", action="store_true", help="the partner settles on the Maroo testnet")
    parser.add_argument("--receipt-public-key", help="the adapter's receipt public key (base64)")
    args = parser.parse_args()

    seed = ed25519.decode_base64(os.environ.get("MESHKIT_CALLER_SEED", ""))
    if seed is None or len(seed) != 32:
        parser.error("MESHKIT_CALLER_SEED must be 32 bytes in base64")
    if args.print_public_key:
        print(public_key_base64(seed))
        return 0
    if not args.receipt_public_key:
        parser.error("--receipt-public-key is required")
    try:
        run_flow(MeshCaller(args.mesh_url, args.receipt_public_key, seed), args.maroo)
    except Exception as error:
        print(f"FAILED: {type(error).__name__}: {error}", file=sys.stderr)
        return 1
    print("All steps behaved as expected.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
