"""Tests the adapter against the real reference partner server, on free loopback ports.

From the repository root: pnpm test:meshkit
"""

import http.client
import json
import os
import re
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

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
from meshkit.receipt import verify_receipt
from meshkit.request import MeshRequest
from meshkit.trust import MeshValidationError

import mesh_ids as ids
import agent_caller
from agent_caller import (
    MeshCaller,
    MeshRejected,
    ask_owner,
    convert_payload,
    public_key_base64,
    request_without_approval,
    wait_for_settlement,
)
from partner_mesh_server import (
    INVOCATION_POLICIES,
    MeshServer,
    PartnerAdapter,
    PartnerClient,
    PartnerUnavailable,
    StateStore,
    load_callers,
    trusted_caller,
)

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
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            match = re.search(rf"^{label}: *(\S+)\n", self.output(), re.MULTILINE)
            if match:
                return match.group(1)
            if self._process.poll() is not None:
                break
            time.sleep(0.05)
        raise RuntimeError(f"no '{label}' from server:\n{self.output()}")

    def stop(self) -> None:
        """Safe to call twice."""
        self._process.terminate()
        try:
            self._process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self._process.kill()
            self._process.wait()
        self._log.close()


def start_partner(test, script: str = "examples/partner-server/cli.ts") -> str:
    """Starts a partner for a test class and returns its URL."""
    partner = Process(["node", "--import", "tsx", script], {"PORT": "0"})
    test.addClassCleanup(partner.stop)
    return partner.read_value("Partner server")


def start_adapter(partner_url: str, db: Path, *options: str) -> Process:
    command = [sys.executable, str(HERE / "partner_mesh_server.py"), "--port", "0", "--partner-url", partner_url]
    return Process([*command, "--nonce-db", str(db), *options])


def connect(adapter: Process, seed: bytes, **identity: str) -> MeshCaller:
    return MeshCaller(
        adapter.read_value("MeshKit adapter"), adapter.read_value("Receipt public key"), seed, **identity
    )


def temporary_directory(test) -> Path:
    directory = tempfile.TemporaryDirectory()
    getattr(test, "addClassCleanup" if isinstance(test, type) else "addCleanup")(directory.cleanup)
    return Path(directory.name)


class AdapterTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.partner_url = start_partner(cls)
        cls.seed = secrets.token_bytes(32)
        # The single-caller mode. AccessTest covers --callers.
        cls.adapter = start_adapter(
            cls.partner_url,
            temporary_directory(cls) / "state" / "nonces.sqlite3",
            "--caller-public-key",
            public_key_base64(cls.seed),
        )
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
        self.assertEqual(receipt.result["partner_receipt_verified"], "true")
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
            self.assertEqual(status.result["partner_receipt_verified"], "true")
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


class NonceStoreTest(unittest.TestCase):
    def test_replay_is_rejected_after_a_restart(self):
        partner_url = start_partner(type(self))
        db = temporary_directory(self) / "nonces.sqlite3"
        seed = secrets.token_bytes(32)
        options = ("--caller-public-key", public_key_base64(seed))

        first = start_adapter(partner_url, db, *options)
        try:
            caller = connect(first, seed)
            request = caller.sign(ids.STATUS, {"conversion_id": "0x" + "00" * 32})
            self.assertEqual(caller.send(request).status, "refused")
        finally:
            first.stop()

        second = start_adapter(partner_url, db, *options)
        self.addCleanup(second.stop)
        caller = connect(second, seed)
        with self.assertRaises(MeshRejected) as caught:
            caller.send(request)
        self.assertEqual(caught.exception.code, "replay_detected")
        self.assertEqual(caller.call(ids.STATUS, request.payload).status, "refused")  # A new nonce works.

    def test_two_stores_on_one_file_reserve_a_nonce_once(self):
        db = temporary_directory(self) / "nonces.sqlite3"
        stores = [StateStore(db), StateStore(db)]
        for store in stores:
            self.addCleanup(store.close)
        with ThreadPoolExecutor(8) as pool:
            results = list(pool.map(lambda i: stores[i % 2].reserve_nonce("app", "key", "nonce"), range(16)))
        self.assertEqual(results.count(True), 1)
        self.assertTrue(stores[0].reserve_nonce("other-app", "key", "nonce"))

    def test_nonces_are_kept_for_the_whole_window(self):
        store = StateStore(temporary_directory(self) / "nonces.sqlite3")
        self.addCleanup(store.close)

        def age(seconds: float) -> None:
            with store._db:
                store._db.execute("UPDATE nonces SET reserved_at = reserved_at - ?", (seconds,))

        self.assertTrue(store.reserve_nonce("app", "key", "nonce"))
        age(600)  # A request dated 5 minutes ahead is still fresh after almost 10 minutes.
        self.assertFalse(store.reserve_nonce("app", "key", "nonce"))
        age(61)
        self.assertTrue(store.reserve_nonce("app", "key", "nonce"))


class RecordingPartner(ThreadingHTTPServer):
    """Forwards to the real partner and records every request that the adapter sends it."""

    daemon_threads = True

    def __init__(self, partner_url: str):
        self.partner = urlsplit(partner_url)
        self.requests: list[tuple[str, str]] = []
        super().__init__(("127.0.0.1", 0), RecordingHandler)
        self.url = f"http://127.0.0.1:{self.server_port}"


class RecordingHandler(BaseHTTPRequestHandler):
    server: RecordingPartner

    def forward(self) -> None:
        self.server.requests.append((self.command, self.path))
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        with closing(http.client.HTTPConnection(self.server.partner.hostname, self.server.partner.port, timeout=30)) as partner:
            partner.request(self.command, self.path, body, dict(self.headers.items()))
            response = partner.getresponse()
            data = response.read()
        self.send_response(response.status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = do_POST = forward

    def log_message(self, *_args):
        pass


def capture(seed: bytes, receipt_key: str, capability: str, payload: dict[str, str]) -> tuple[MeshRequest, bytes]:
    """Signs a call and returns it with the exact HTTP bytes MeshCaller sends. No adapter sees it."""
    with socket.create_server(("127.0.0.1", 0)) as listener, ThreadPoolExecutor(1) as pool:
        listener.settimeout(10)

        def read_request() -> bytes:
            connection, _ = listener.accept()
            connection.settimeout(10)
            with connection, connection.makefile("rb") as stream:
                head = b""
                while not head.endswith(b"\r\n\r\n"):
                    line = stream.readline()
                    if not line:
                        raise ConnectionError("incomplete request")
                    head += line
                length = int(re.search(rb"(?im)^content-length: *(\d+)", head).group(1))
                return head + stream.read(length)

        wire = pool.submit(read_request)
        caller = MeshCaller(f"http://127.0.0.1:{listener.getsockname()[1]}", receipt_key, seed)
        request = caller.sign(capability, payload)
        try:
            caller.send(request)
        except (OSError, http.client.HTTPException):
            pass  # Expected: the listener never answers.
        return request, wire.result()


def send_bytes(adapter: Process, wire: bytes) -> tuple[int, dict]:
    """Sends captured bytes unchanged and returns the HTTP status and JSON body."""
    url = urlsplit(adapter.read_value("MeshKit adapter"))
    with socket.create_connection((url.hostname, url.port), timeout=60) as connection:
        connection.sendall(wire)
        with closing(http.client.HTTPResponse(connection, method="POST")) as response:
            response.begin()
            return response.status, json.loads(response.read())


class EnvelopeReplayTest(unittest.TestCase):
    """Replays captured HTTP bytes. MeshKit's nonce check must stop them before the partner."""

    def setUp(self):
        self.partner = RecordingPartner(start_partner(type(self)))
        threading.Thread(target=self.partner.serve_forever, daemon=True).start()
        self.addCleanup(self.partner.server_close)
        self.addCleanup(self.partner.shutdown)
        self.directory = temporary_directory(self)
        self.db = self.directory / "nonces.sqlite3"
        self.seed = secrets.token_bytes(32)

    def start(self, db: Path) -> Process:
        adapter = start_adapter(self.partner.url, db, "--caller-public-key", public_key_base64(self.seed))
        self.addCleanup(adapter.stop)
        adapter.read_value("Receipt public key")  # Ready.
        return adapter

    def stored_nonces(self, nonce: str) -> list[tuple]:
        with closing(sqlite3.connect(self.db, timeout=10)) as db:
            return db.execute("SELECT app_id, key_id, reserved_at FROM nonces WHERE nonce = ?", (nonce,)).fetchall()

    def assert_accepted(self, adapter: Process, request: MeshRequest, wire: bytes):
        http_status, response = send_bytes(adapter, wire)
        self.assertEqual(http_status, 200)
        self.assertNotIn("error", response)
        trust = connect(adapter, self.seed)._receipt_trust
        receipt = verify_receipt(mcpv2.extract_mesh_receipt(response), trust, request=request)
        self.assertEqual(receipt.status, "completed", receipt.result)
        return receipt

    def assert_replay_stopped(self, adapter: Process, request: MeshRequest, wire: bytes) -> None:
        requests, stored = list(self.partner.requests), self.stored_nonces(request.nonce)
        http_status, response = send_bytes(adapter, wire)
        # MeshKit reports trust failures as JSON-RPC errors, so the HTTP status is 200.
        self.assertEqual(http_status, 200)
        self.assertEqual(
            response,
            {
                "jsonrpc": "2.0",
                "id": 2,
                "error": {
                    "code": -32602,
                    "message": f"replay detected for nonce: {request.nonce}",
                    "data": {"meshkit": {"code": "replay_detected"}},
                },
            },
        )
        self.assertEqual(self.partner.requests, requests, "the replay reached the partner")
        self.assertEqual(self.stored_nonces(request.nonce), stored)

    def check(self, adapter: Process, capability: str, payload: dict[str, str], endpoint: tuple[str, str]) -> None:
        request, wire = capture(self.seed, adapter.read_value("Receipt public key"), capability, payload)
        self.assertTrue(wire.startswith(b"POST / HTTP/1.1\r\n"))
        self.assertEqual(self.stored_nonces(request.nonce), [])

        before = self.partner.requests.count(endpoint)
        first = self.assert_accepted(adapter, request, wire)
        self.assertEqual(self.partner.requests.count(endpoint), before + 1)
        stored = self.stored_nonces(request.nonce)
        self.assertEqual([row[:2] for row in stored], [(ids.CALLER_APP_ID, ids.CALLER_KEY_ID)])

        self.assert_replay_stopped(adapter, request, wire)
        adapter.stop()
        restarted = self.start(self.db)
        self.assertEqual(self.stored_nonces(request.nonce), stored)
        self.assert_replay_stopped(restarted, request, wire)

        # Control: with an empty database the same bytes are accepted and reach the partner,
        # so only the stored nonce stopped the replays above.
        control = self.start(self.directory / "empty.sqlite3")
        again = self.assert_accepted(control, request, wire)
        self.assertEqual(self.partner.requests.count(endpoint), before + 2)
        if capability == ids.CONVERT:
            # The partner treats it as an idempotent retry, not as a replay.
            self.assertEqual(again.result["receipt_id"], first.result["receipt_id"])

    def quote_payload(self) -> dict[str, str]:
        return {"user_id": "user-demo", "direction": "outbound", "amount_in": str(AMOUNT)}

    def test_replayed_quote_never_reaches_the_partner(self):
        self.check(self.start(self.db), ids.QUOTE, self.quote_payload(), ("POST", "/v1/quotes"))

    def test_replayed_conversion_never_reaches_the_partner(self):
        adapter = self.start(self.db)
        quote = connect(adapter, self.seed).call(ids.QUOTE, self.quote_payload()).result["quote_json"]
        self.check(adapter, ids.CONVERT, convert_payload(ask_owner(quote)), ("POST", "/v1/conversions"))


class AccessTest(unittest.TestCase):
    """Two trusted apps, each allowed to act for one user."""

    @classmethod
    def setUpClass(cls):
        directory = temporary_directory(cls)
        partner_url = start_partner(cls, "examples/meshkit/test_partner.ts")
        seeds = {name: secrets.token_bytes(32) for name in ("one", "two")}
        identities = {name: {"app_id": f"app.{name}", "bundle_id": f"bundle.{name}", "key_id": f"key-{name}"} for name in seeds}
        cls.users = {"one": "user-demo", "two": "user-two"}
        callers = [
            {**identities[name], "public_key_base64": public_key_base64(seed), "users": [cls.users[name]]}
            for name, seed in seeds.items()
        ]
        file = directory / "callers.json"
        file.write_text(json.dumps(callers))
        adapter = start_adapter(partner_url, directory / "state.sqlite3", "--callers", str(file))
        cls.addClassCleanup(adapter.stop)
        cls.adapter, cls.seeds, cls.identities = adapter, seeds, identities
        cls.callers = {name: connect(adapter, seeds[name], **identities[name]) for name in seeds}

    def quote(self, name: str, user: str):
        return self.callers[name].call(ids.QUOTE, {"user_id": user, "direction": "outbound", "amount_in": str(AMOUNT)})

    def approved(self, name: str) -> str:
        receipt = self.quote(name, self.users[name])
        self.assertEqual(receipt.status, "completed", receipt.result)
        return ask_owner(receipt.result["quote_json"])

    def assert_forbidden(self, receipt) -> dict:
        self.assertEqual((receipt.status, receipt.result.get("error_code")), ("refused", "ADAPTER_FORBIDDEN"))
        return receipt.result

    def test_each_caller_can_act_only_for_its_user(self):
        for name, other in (("one", "two"), ("two", "one")):
            with self.subTest(caller=name):
                approved = self.approved(name)
                self.assert_forbidden(self.quote(other, self.users[name]))
                # The other caller holds a genuine owner approval, but for a user it may not act for.
                self.assert_forbidden(self.callers[other].call(ids.CONVERT, convert_payload(approved)))
                receipt = self.callers[name].call(ids.CONVERT, convert_payload(approved))
                self.assertEqual(receipt.status, "completed", receipt.result)  # So nothing was forwarded before.

                lookup = {"conversion_id": receipt.result["conversion_id"]}
                self.assertEqual(self.callers[name].call(ids.STATUS, lookup).result["state"], "SETTLED")
                existing = self.assert_forbidden(self.callers[other].call(ids.STATUS, lookup))
                missing = self.assert_forbidden(
                    self.callers[other].call(ids.STATUS, {"conversion_id": "0x" + secrets.token_hex(32)})
                )
                self.assertEqual(existing, missing)

    def test_a_refused_conversion_does_not_claim_its_id(self):
        approved = self.approved("one")
        receipt = self.callers["one"].call(ids.CONVERT, convert_payload(approved))
        self.assertEqual(receipt.status, "completed", receipt.result)
        stolen = json.dumps({**json.loads(approved), "userId": self.users["two"]})
        refused = self.callers["two"].call(ids.CONVERT, convert_payload(stolen))
        self.assertEqual(refused.status, "refused")
        self.assertTrue(refused.result["error_code"].startswith("MW3_"))
        self.assert_forbidden(self.callers["two"].call(ids.STATUS, {"conversion_id": receipt.result["conversion_id"]}))

    def test_unreadable_or_ambiguous_conversions_are_forbidden(self):
        for body in ("{}", "[]", "not json", '{"userId": ["user-two"]}', '{"userId": "user-demo", "userId": "user-two"}'):
            with self.subTest(body):
                self.assert_forbidden(self.callers["two"].call(ids.CONVERT, convert_payload(body)))

    def test_unknown_callers_are_rejected(self):
        one, two = self.identities["one"], self.identities["two"]
        for label, seed, identity, code in (
            ("unknown app", self.seeds["one"], {**one, "app_id": "app.three"}, "trusted_caller_mismatch"),
            ("key ID of another app", self.seeds["one"], {**one, "key_id": two["key_id"]}, "trusted_caller_mismatch"),
            ("bundle ID of another app", self.seeds["one"], {**one, "bundle_id": two["bundle_id"]}, "caller_bundle_claim_mismatch"),
            ("name of another app", self.seeds["one"], two, "signature_mismatch"),
        ):
            with self.subTest(label), self.assertRaises(MeshRejected) as caught:
                connect(self.adapter, seed, **identity).call(ids.STATUS, {"conversion_id": "0x" + "00" * 32})
            self.assertEqual(caught.exception.code, code)

    def test_ambiguous_submission_is_bound_to_its_quote(self):
        """If the partner's answer was lost, a status lookup still needs the right quote hash."""
        conversion_id = "0x" + "ab" * 32
        answers = {"up": False}

        class Partner:
            def call(self, method, path, *_args):
                if not answers["up"]:
                    raise PartnerUnavailable("down")
                if path == "/v1/manifest":
                    return 200, {}
                return 200, {
                    "conversionId": conversion_id, "state": "SETTLED", "receiptId": "r", "quoteHash": "0x" + "11" * 32,
                }

        for quote_hash, expected in (("0x" + "11" * 32, "completed"), ("0x" + "22" * 32, "refused")):
            with self.subTest(expected):
                state = StateStore(temporary_directory(self) / "state.sqlite3")
                self.addCleanup(state.close)
                adapter = PartnerAdapter(Partner(), state, verify_receipt=lambda *_: True)
                caller = trusted_caller("", frozenset({"user-two"}))
                request = {"conversionId": conversion_id, "userId": "user-two", "quoteHash": quote_hash}
                answers["up"] = False
                self.assertEqual(adapter.handle(ids.CONVERT, convert_payload(json.dumps(request)), caller)[0], "unknown")
                answers["up"] = True
                self.assertEqual(adapter.handle(ids.STATUS, {"conversion_id": conversion_id}, caller)[0], expected)

    def test_invalid_callers_files_are_refused(self):
        key = public_key_base64(secrets.token_bytes(32))
        entry = {"app_id": "a", "bundle_id": "b", "key_id": "k", "public_key_base64": key, "users": ["u"]}
        file = temporary_directory(self) / "callers.json"
        file.write_text(json.dumps([entry]))
        self.assertEqual(load_callers(str(file))[0].users, {"u"})
        for label, content in (
            ("empty", []),
            ("not a list", entry),
            ("no users", [{**entry, "users": []}]),
            ("users is a string", [{**entry, "users": "user"}]),
            ("bad key", [{**entry, "public_key_base64": "AAAA"}]),
            ("unknown field", [{**entry, "admin": True}]),
            ("shared key", [entry, {**entry, "app_id": "other"}]),
            ("same identity", [entry, {**entry, "public_key_base64": public_key_base64(secrets.token_bytes(32))}]),
        ):
            with self.subTest(label), self.assertRaises(ValueError):
                file.write_text(json.dumps(content))
                load_callers(str(file))


class PartnerReceiptTest(unittest.TestCase):
    """The real partner and verifier, with a partner connection that changes some answers."""

    @classmethod
    def setUpClass(cls):
        class ChangingPartner(PartnerClient):
            change_receipt = change_manifest = staticmethod(lambda body: body)

            def call(self, method, path, *args):
                status, body = super().call(method, path, *args)
                if status in (200, 201) and path.startswith("/v1/conversions"):
                    body = self.change_receipt(body)
                elif path == "/v1/manifest":
                    body = self.change_manifest(body)
                return status, body

        cls.partner = ChangingPartner(start_partner(cls))
        seed, receipt_seed = secrets.token_bytes(32), secrets.token_bytes(32)
        state = StateStore(temporary_directory(cls) / "state.sqlite3")
        cls.addClassCleanup(state.close)
        server = MeshServer(0, cls.partner, [trusted_caller(public_key_base64(seed))], receipt_seed, state)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        cls.addClassCleanup(server.server_close)
        cls.addClassCleanup(server.shutdown)
        cls.caller = MeshCaller(f"http://127.0.0.1:{server.server_port}", public_key_base64(receipt_seed), seed)

    def tearDown(self):
        for name in ("change_receipt", "change_manifest"):
            self.partner.__dict__.pop(name, None)

    def convert(self):
        payload = {"user_id": "user-demo", "direction": "outbound", "amount_in": str(AMOUNT)}
        approved = ask_owner(self.caller.call(ids.QUOTE, payload).result["quote_json"])
        return convert_payload(approved)

    def assert_invalid(self, receipt) -> None:
        self.assertEqual(
            (receipt.status, receipt.result.get("error_code")), ("unknown", "ADAPTER_PARTNER_RECEIPT_INVALID")
        )
        self.assertNotIn("state", receipt.result)
        self.assertNotIn("partner_receipt_verified", receipt.result)

    def test_tampered_receipts_are_never_completed(self):
        payload = self.convert()
        self.partner.change_receipt = lambda receipt: {**receipt, "settlementTxHash": "0x" + "11" * 32}
        self.assert_invalid(self.caller.call(ids.CONVERT, payload))
        # The conversion did settle, so the same submission succeeds once the answer is genuine.
        self.tearDown()
        genuine = self.caller.call(ids.CONVERT, payload)
        self.assertEqual((genuine.status, genuine.result["partner_receipt_verified"]), ("completed", "true"))

        lookup = {"conversion_id": genuine.result["conversion_id"]}
        for label, change in (
            ("state", lambda r: {**r, "state": "REVERSED"}),
            ("amount", lambda r: {**r, "amountOut": "1"}),
            ("signature", lambda r: {**r, "signature": "0x" + "00" * 64}),
            ("trailing characters", lambda r: {**r, "signature": r["signature"] + "zz"}),
            ("unknown key", lambda r: {**r, "signerKid": "other"}),
            ("another manifest key", lambda r: {**r, "signerKid": "receipt-key-2"}),
            ("no signature", lambda r: {k: v for k, v in r.items() if k != "signature"}),
        ):
            with self.subTest(label):
                self.partner.change_receipt = change
                self.assert_invalid(self.caller.call(ids.STATUS, lookup))
        self.tearDown()

        def change_keys(**changes):
            return lambda manifest: {**manifest, "keys": [{**key, **changes} for key in manifest["keys"]]}

        for label, change in (
            ("revoked key", change_keys(status="revoked")),
            ("another public key", change_keys(publicKey="0x" + secrets.token_hex(32))),
        ):
            with self.subTest(label):
                self.partner.change_manifest = change
                self.assert_invalid(self.caller.call(ids.STATUS, lookup))

    def test_genuine_receipt_for_another_conversion_is_not_accepted(self):
        first = self.caller.call(ids.CONVERT, self.convert())
        second = self.caller.call(ids.CONVERT, self.convert())
        other = json.loads(second.result["partner_receipt_json"])
        self.partner.change_receipt = lambda _receipt: other
        receipt = self.caller.call(ids.STATUS, {"conversion_id": first.result["conversion_id"]})
        self.assertEqual((receipt.status, receipt.result["error_code"]), ("unknown", "ADAPTER_OUTCOME_UNKNOWN"))


class MarooFlowTest(unittest.TestCase):
    """The parts of --maroo that need no testnet."""

    def wait(self, *answers: tuple[str, dict], timeout: float = 5):
        receipts = iter(answers)

        class Caller:
            def call(self, _capability, _payload):
                status, result = next(receipts, answers[-1])
                return SimpleNamespace(status=status, result={"partner_receipt_verified": "true", **result})

        interval, agent_caller.POLL_SECONDS = agent_caller.POLL_SECONDS, 0.01
        try:
            return wait_for_settlement(Caller(), "0x" + "00" * 32, timeout)
        finally:
            agent_caller.POLL_SECONDS = interval

    def test_wallet_in_maroo_mode_refuses_the_example_partner(self):
        partner = PartnerClient(start_partner(type(self)))
        _, manifest = partner.call("GET", "/v1/manifest")
        body = {"direction": "outbound", "userId": "user-demo", "amountIn": str(AMOUNT)}
        body |= {name: manifest[name] for name in ("protocolVersion", "partnerId")}
        _, quote = partner.call("POST", "/v1/quotes", json.dumps(body))
        for options, code in (((), 0), (("--maroo",), 1)):
            with self.subTest(options):
                result = subprocess.run(
                    [*agent_caller.OWNER_SIGNER, *options],
                    input=json.dumps(quote), capture_output=True, text=True, cwd=REPO_ROOT, timeout=60,
                )
                self.assertEqual(result.returncode, code)
        self.assertIn("Unknown partner: example-partner", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_waits_for_a_settled_receipt_with_a_transaction(self):
        settled = ("completed", {"state": "SETTLED", "tx_hash": "0x1"})
        lost = ("unknown", {"error_code": "ADAPTER_OUTCOME_UNKNOWN"})
        receipt = self.wait(("completed", {"state": "APPROVED"}), lost, ("completed", {"state": "SETTLING"}), settled)
        self.assertEqual(receipt.result["tx_hash"], "0x1")

    def test_anything_else_is_not_reported_as_settled(self):
        for label, answer, timeout in (
            ("no transaction", ("completed", {"state": "SETTLED"}), 5),
            ("unverified", ("completed", {"state": "SETTLED", "tx_hash": "0x1", "partner_receipt_verified": "false"}), 5),
            ("other final state", ("completed", {"state": "RELEASED"}), 5),
            ("refused", ("refused", {"error_code": "MW3_NOT_FOUND"}), 5),
            ("timeout", ("completed", {"state": "SETTLING"}), 0.05),
        ):
            with self.subTest(label), self.assertRaises(AssertionError):
                self.wait(answer, timeout=timeout)


class OutcomeTest(unittest.TestCase):
    """How partner responses map to receipt statuses, using a stub partner.

    The stub receipts are unsigned, so these tests skip verification. PartnerReceiptTest covers it.
    """

    ID = "0x" + "ab" * 32

    def convert(self, status: int, body: dict) -> str:
        class StubPartner:
            def call(self, _method, path, *_args):
                return (200, {}) if path == "/v1/manifest" else (status, body)

        return self.handle(StubPartner(), json.dumps({"conversionId": self.ID}))

    def handle(self, partner, body: str) -> str:
        state = StateStore(temporary_directory(self) / "state.sqlite3")
        self.addCleanup(state.close)
        adapter = PartnerAdapter(partner, state, verify_receipt=lambda *_: True)
        return adapter.handle(ids.CONVERT, convert_payload(body), trusted_caller(""))[0]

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

        self.assertEqual(self.handle(DownPartner(), "{}"), "unknown")

    def test_partner_url_must_be_loopback_http(self):
        for url in ("http://example.com", "https://127.0.0.1", "http://127.0.0.1:1/path", "http://user@127.0.0.1"):
            with self.subTest(url), self.assertRaises(ValueError):
                PartnerClient(url)

    def test_no_policy_claims_user_approval(self):
        self.assertFalse(any(policy.user_approved for policy in INVOCATION_POLICIES.values()))


if __name__ == "__main__":
    unittest.main()
