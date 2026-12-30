"""Tests the adapter against the real reference partner server, on free loopback ports.

From the repository root: pnpm test:meshkit
"""

import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))


def skip_all(reason: str) -> None:
    if __name__ == "__main__":
        print(f"SKIPPED: {reason}")
        sys.exit(0)
    raise unittest.SkipTest(reason)


try:
    import meshkit  # noqa: F401
except ImportError:
    skip_all("MeshKit is not installed; run examples/meshkit/setup.sh and use its .venv")
if not (REPO_ROOT / "packages/conformance/dist/index.js").exists():
    skip_all("packages/conformance is not built; run pnpm build")

from meshkit import mcpv2
from meshkit.trust import MeshValidationError

import mesh_ids as ids
from agent_caller import (
    MeshCaller,
    MeshRejected,
    ask_owner,
    convert_payload,
    public_key_base64,
    request_without_approval,
)
from partner_mesh_server import INVOCATION_POLICIES, PartnerAdapter, PartnerClient, PartnerUnavailable

AMOUNT = 1000


class Process:
    """A server that prints "label: value" lines once it is ready."""

    def __init__(self, command: list[str], env: dict[str, str] | None = None):
        self._log = tempfile.TemporaryFile("w+")
        self._process = subprocess.Popen(
            command, cwd=REPO_ROOT, env={**os.environ, **(env or {})}, stdout=self._log, stderr=subprocess.STDOUT
        )

    def output(self) -> str:
        # pread leaves the offset alone; the server process shares it.
        return os.pread(self._log.fileno(), 1 << 20, 0).decode()

    def read_value(self, label: str) -> str:
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            match = re.search(rf"^{label}: *(\S+)\n", self.output(), re.MULTILINE)
            if match:
                return match.group(1)
            if self._process.poll() is not None:
                break
            time.sleep(0.05)
        raise RuntimeError(f"no '{label}' from server:\n{self.output()}")

    def stop(self) -> None:
        self._process.terminate()
        try:
            self._process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self._process.kill()
            self._process.wait()
        self._log.close()


class AdapterTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        partner = Process(["node", "--import", "tsx", "examples/partner-server/cli.ts"], {"PORT": "0"})
        cls.addClassCleanup(partner.stop)
        cls.partner_url = partner.read_value("Partner server")
        cls.seed = secrets.token_bytes(32)
        command = [sys.executable, str(HERE / "partner_mesh_server.py"), "--port", "0"]
        command += ["--partner-url", cls.partner_url, "--caller-public-key", public_key_base64(cls.seed)]
        cls.adapter = Process(command)
        cls.addClassCleanup(cls.adapter.stop)
        cls.mesh_url = cls.adapter.read_value("MeshKit adapter")
        cls.receipt_key = cls.adapter.read_value("Receipt public key")
        cls.caller = MeshCaller(cls.mesh_url, cls.receipt_key, cls.seed)

    def balance(self) -> int:
        with urllib.request.urlopen(f"{self.partner_url}/v1/balances/user-demo") as response:
            return int(json.load(response)["balance"])

    def quote(self) -> str:
        payload = {"user_id": "user-demo", "direction": "outbound", "amount_in": str(AMOUNT)}
        receipt = self.caller.call(ids.QUOTE, payload)
        self.assertEqual(receipt.status, "completed", receipt.result)
        return receipt.result["quote_json"]

    def assert_rejected(self, code: str, send) -> None:
        with self.assertRaises(MeshRejected) as caught:
            send()
        self.assertEqual(caught.exception.code, code)

    def assert_refused(self, code: str, receipt) -> None:
        self.assertEqual((receipt.status, receipt.result.get("error_code")), ("refused", code))

    # a
    def test_quote_returns_a_verified_receipt_and_moves_nothing(self):
        before = self.balance()
        payload = {"user_id": "user-demo", "direction": "outbound", "amount_in": str(AMOUNT)}
        result = self.caller.call(ids.QUOTE, payload).result
        quote = json.loads(result["quote_json"])
        self.assertEqual(result["quote_hash"], quote["quoteHash"])
        self.assertEqual(result["amount_in"], str(AMOUNT))
        self.assertEqual(result["chain_id"], "31337")
        self.assertRegex(result["verifying_contract"], r"^0x[0-9a-fA-F]{40}$")
        self.assertEqual(self.balance(), before)

    # b
    def test_convert_without_owner_approval_is_refused(self):
        before = self.balance()
        request = request_without_approval(json.loads(self.quote()), "0x" + "11" * 20)
        receipt = self.caller.call(ids.CONVERT, convert_payload(json.dumps(request)))
        self.assert_refused("MW3_INVALID_SCHEMA", receipt)
        self.assertIn("approval", receipt.result["error_detail"])
        self.assertEqual(self.balance(), before)

    # c, d, e
    def test_approved_conversion_settles_exactly_once(self):
        before = self.balance()
        approved = ask_owner(self.quote())
        payload = convert_payload(approved)
        request = self.caller.sign(ids.CONVERT, payload)
        receipt = self.caller.send(request)
        self.assertEqual((receipt.status, receipt.result["state"]), ("completed", "SETTLED"))
        self.assertEqual(receipt.result["conversion_id"], json.loads(approved)["conversionId"])
        self.assertEqual(json.loads(receipt.result["partner_receipt_json"])["receiptId"], receipt.result["receipt_id"])
        self.assertEqual(self.balance(), before - AMOUNT)

        with self.subTest("same MeshKit nonce"):
            self.assert_rejected("replay_detected", lambda: self.caller.send(request))
        with self.subTest("same approval, new MeshKit request and idempotency key"):
            self.assert_refused("MW3_NONCE_REPLAY", self.caller.call(ids.CONVERT, convert_payload(approved)))
        with self.subTest("retry with the same idempotency key returns the original result"):
            retry = self.caller.call(ids.CONVERT, payload)
            self.assertEqual(retry.status, "completed")
            self.assertEqual(retry.result["receipt_id"], receipt.result["receipt_id"])
        with self.subTest("status"):
            status = self.caller.call(ids.STATUS, {"conversion_id": receipt.result["conversion_id"]})
            self.assertEqual(status.result["state"], "SETTLED")
        self.assertEqual(self.balance(), before - AMOUNT)

    def test_concurrent_replays_are_accepted_once(self):
        request = self.caller.sign(ids.STATUS, {"conversion_id": "0x" + "00" * 32})

        def send(_):
            try:
                return self.caller.send(request).status
            except MeshRejected as error:
                return error.code

        with ThreadPoolExecutor(8) as pool:
            results = list(pool.map(send, range(8)))
        self.assertEqual(sorted(results), ["refused"] + ["replay_detected"] * 7)

    # f
    def test_tampered_payload_is_rejected(self):
        before = self.balance()
        request = self.caller.sign(ids.CONVERT, convert_payload(ask_owner(self.quote())))
        changed = {**request.payload, "idempotency_key": "attacker"}
        with self.subTest("arguments differ from the envelope"):
            self.assert_rejected("payload_hash_mismatch", lambda: self.caller.send(request, arguments=changed))
        with self.subTest("envelope and arguments both changed"):
            self.assert_rejected("payload_hash_mismatch", lambda: self.caller.send(replace(request, payload=changed)))
        self.assertEqual(self.balance(), before)
        # Neither attempt used up the nonce of the genuine request.
        self.assertEqual(self.caller.send(request).status, "completed")

    def test_approval_signed_with_the_agent_key_is_refused(self):
        before = self.balance()
        forged = ask_owner(self.quote(), "--forge-with-agent-key")
        self.assert_refused("MW3_INVALID_SIGNATURE", self.caller.call(ids.CONVERT, convert_payload(forged)))
        self.assertEqual(self.balance(), before)

    def test_untrusted_and_unsigned_callers_are_rejected(self):
        payload = {"conversion_id": "0x" + "00" * 32}
        request = self.caller.sign(ids.STATUS, payload)
        imposter = MeshCaller(self.mesh_url, self.receipt_key, secrets.token_bytes(32))
        forged = replace(request, signature=imposter.sign(ids.STATUS, payload).signature)
        self.assert_rejected("signature_mismatch", lambda: imposter.send(forged))
        # The forgery reused the genuine nonce, which must still be available.
        self.assertEqual(self.caller.send(request).status, "refused")

        body = mcpv2.build_tool_call(request, 1, "test", "0")
        del body["params"]["_meta"][mcpv2.TRUST_META_KEY]
        response = self.caller.post(body, mcpv2.request_headers(ids.STATUS))
        self.assertEqual(response["error"]["data"]["meshkit"]["code"], "signature_required")

    def test_stale_and_malformed_timestamps_are_rejected(self):
        now = datetime.now(timezone.utc)
        for timestamp, code in (
            ((now - timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ"), "stale_timestamp"),
            (now.strftime("%Y-%m-%dT%H:%M:%S"), "invalid_encoding"),  # No time zone.
        ):
            with self.subTest(timestamp):
                unsigned = replace(self.caller.sign(ids.QUOTE, {}), timestamp=timestamp)
                request = unsigned.signed(self.caller._key, ids.CALLER_KEY_ID)
                self.assert_rejected(code, lambda: self.caller.send(request))

    def test_receipt_from_an_unpinned_key_is_not_accepted(self):
        caller = MeshCaller(self.mesh_url, public_key_base64(secrets.token_bytes(32)), self.seed)
        with self.assertRaises(MeshValidationError) as caught:
            caller.call(ids.STATUS, {"conversion_id": "0x" + "00" * 32})
        self.assertEqual(caught.exception.code, "signature_mismatch")

    def test_invalid_payloads_are_refused(self):
        for capability, payload in (
            (ids.QUOTE, {"user_id": "user-demo"}),
            (ids.STATUS, {"conversion_id": "../balances/user-demo"}),
            (ids.CONVERT, {"conversion_request_json": "{}", "idempotency_key": "a\r\nX-Injected: 1"}),
        ):
            with self.subTest(capability):
                self.assert_refused("ADAPTER_INVALID_PAYLOAD", self.caller.call(capability, payload))

    def test_adapter_prints_only_the_public_key(self):
        lines = self.adapter.output().splitlines()
        self.assertEqual([line.split(":")[0] for line in lines], ["MeshKit adapter", "Receipt public key"])


class OutcomeTest(unittest.TestCase):
    """How partner responses map to receipt statuses, using a stub partner."""

    ID = "0x" + "ab" * 32

    def convert(self, status: int, body: dict) -> str:
        class StubPartner:
            def call(self, *_args):
                return status, body

        return PartnerAdapter(StubPartner()).handle(ids.CONVERT, convert_payload(json.dumps({"conversionId": self.ID})))[0]

    def receipt(self, **overrides) -> dict:
        return {"conversionId": self.ID, "state": "SETTLED", "receiptId": "receipt_1", **overrides}

    def test_only_a_settled_receipt_for_this_conversion_is_completed(self):
        self.assertEqual(self.convert(201, self.receipt()), "completed")
        for expected, status, body in (
            ("pending", 201, self.receipt(state="APPROVED")),
            ("failed", 201, self.receipt(state="CANCELED")),
            ("unknown", 201, self.receipt(conversionId="0x" + "cd" * 32)),
            ("unknown", 201, {"state": "SETTLED"}),
            ("unknown", 302, self.receipt()),
            ("unknown", 500, {}),
            ("failed", 502, {"code": "MW3_SETTLEMENT_FAILED"}),
            ("refused", 403, {"code": "MW3_OWNER_APPROVAL_REQUIRED"}),
        ):
            with self.subTest(expected=expected, status=status, body=body):
                self.assertEqual(self.convert(status, body), expected)

    def test_unreachable_partner_is_unknown(self):
        class DownPartner:
            def call(self, *_args):
                raise PartnerUnavailable("down")

        self.assertEqual(PartnerAdapter(DownPartner()).handle(ids.CONVERT, convert_payload("{}"))[0], "unknown")

    def test_partner_url_must_be_loopback_http(self):
        for url in ("http://example.com", "https://127.0.0.1", "http://127.0.0.1:1/path", "http://user@127.0.0.1"):
            with self.subTest(url), self.assertRaises(ValueError):
                PartnerClient(url)

    def test_no_policy_claims_user_approval(self):
        self.assertFalse(any(policy.user_approved for policy in INVOCATION_POLICIES.values()))


if __name__ == "__main__":
    unittest.main()
