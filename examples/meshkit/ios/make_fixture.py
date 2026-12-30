"""Writes the Python-signed envelopes that the Swift tests check.

    examples/meshkit/.venv/bin/python examples/meshkit/ios/make_fixture.py

The seeds are public test values. Python's Ed25519 is deterministic, so the output changes
only when the wire format or an ID changes.
"""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from meshkit import canonical, ed25519
from meshkit.models import MeshCapability, MeshIdentity
from meshkit.receipt import MeshReceiptSigner
from meshkit.request import MeshRequest

import mesh_ids as ids
from agent_caller import public_key_base64

CALLER_SEED, RECEIPT_SEED = bytes([1] * 32), bytes([2] * 32)

# Characters that JSON encoders and percent-encoding treat differently.
PAYLOAD = {
    "conversion_request_json": '{"userId":"사용자-é😀","path":"a/b","sum":"1+1=2 & 100%"}\n',
    "idempotency_key": "key_~.-1",
}
RESULT = {"state": "SETTLED", "partner_receipt_json": '{"note":"전환 완료 / 100%"}'}

request = MeshRequest.create(
    request_id="req-fixture",
    caller=MeshIdentity(ids.CALLER_APP_ID, "install-fixture", ids.CALLER_BUNDLE_ID, ids.CALLER_KEY_ID),
    target=MeshCapability(ids.TARGET_BUNDLE_ID, ids.CONVERT, "1.0"),
    payload=PAYLOAD,
    nonce="nonce-fixture-0001",
    timestamp="2026-01-02T03:04:05Z",
).signed(ed25519.private_key_from_seed(CALLER_SEED), ids.CALLER_KEY_ID)
receipt = MeshReceiptSigner.from_seed(ids.RECEIPT_KEY_ID, RECEIPT_SEED).make_receipt(
    receipt_id="rcpt-fixture",
    request=request,
    target_app_id=ids.TARGET_APP_ID,
    target_bundle_id=ids.TARGET_BUNDLE_ID,
    status="completed",
    result=RESULT,
    nonce="nonce-fixture-0002",
    timestamp="2026-01-02T03:04:06Z",
)
fixture = {
    "callerPublicKey": public_key_base64(CALLER_SEED),
    "receiptPublicKey": public_key_base64(RECEIPT_SEED),
    "payload": PAYLOAD,
    "canonicalPayload": canonical.canonical_payload_nonce_bound(PAYLOAD, request.nonce),
    "requestEnvelope": request.encoded(),
    "requestSigningInput": request.signing_input(),
    "receiptEnvelope": receipt.encoded(),
    "receiptSigningInput": receipt.signing_input(),
}
path = HERE / "Tests/MW3MeshKitClientTests/Fixtures/python-wire.json"
path.write_text(json.dumps(fixture, ensure_ascii=False, indent=2) + "\n")
print(path)
