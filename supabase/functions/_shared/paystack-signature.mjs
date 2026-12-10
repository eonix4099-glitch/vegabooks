function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function verifyPaystackSignature(
  rawBody,
  signature,
  secret,
  nowSeconds = Date.now() / 1000,
) {
  let timestamp = null;
  const providedSignatures = [];
  for (const part of signature.split(",")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === "t") {
      if (timestamp !== null || !/^\d+$/.test(value)) return false;
      timestamp = value;
    } else if (key === "v1") {
      const keySeparator = value.indexOf(":");
      if (keySeparator >= 0) providedSignatures.push(value.slice(keySeparator + 1));
    }
  }
  if (!timestamp || !providedSignatures.length) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > 300) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const prefix = new TextEncoder().encode(`${timestamp}.`);
  const message = new Uint8Array(prefix.length + rawBody.length);
  message.set(prefix);
  message.set(rawBody, prefix.length);
  const signed = await crypto.subtle.sign("HMAC", key, message);
  const expected = bytesToHex(new Uint8Array(signed));
  let matches = false;
  for (const provided of providedSignatures) {
    const valid = /^[0-9a-f]{128}$/i.test(provided);
    matches = constantTimeEqual(expected, valid ? provided.toLowerCase() : "") || matches;
  }
  return matches;
}
