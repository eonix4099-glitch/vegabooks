import assert from "node:assert/strict";
import { createHmac, webcrypto } from "node:crypto";
import test from "node:test";
import { verifyPaystackSignature } from "./paystack-signature.mjs";

globalThis.crypto ??= webcrypto;

const secret = "whsec_test-signing-secret";
const body = new TextEncoder().encode('{"event":"charge.success","data":{"amount":5000}}');

function signatureFor(timestamp) {
  const digest = createHmac("sha512", secret)
    .update(`${timestamp}.`)
    .update(body)
    .digest("hex");
  return `t=${timestamp},v1=whk_test:${digest}`;
}

test("accepts a current Paystack timestamped v1 signature", async () => {
  const now = 1760270400;
  assert.equal(
    await verifyPaystackSignature(body, signatureFor(now), secret, now),
    true,
  );
});

test("accepts any matching v1 signature from a rotation header", async () => {
  const now = 1760270400;
  const valid = signatureFor(now).split(",")[1];
  const header = `t=${now},v1=whk_old:${"0".repeat(128)},${valid}`;
  assert.equal(await verifyPaystackSignature(body, header, secret, now), true);
});

test("rejects altered bodies, malformed signatures, and stale timestamps", async () => {
  const now = 1760270400;
  assert.equal(
    await verifyPaystackSignature(new TextEncoder().encode("altered"), signatureFor(now), secret, now),
    false,
  );
  assert.equal(
    await verifyPaystackSignature(body, "t=1760270400,v1=whk_test:bad", secret, now),
    false,
  );
  assert.equal(
    await verifyPaystackSignature(body, signatureFor(now - 301), secret, now),
    false,
  );
});
