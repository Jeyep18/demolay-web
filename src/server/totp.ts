// RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30 s) that returns the matching time step,
// so the database can reject a replayed code. Better Auth's verifier only returns true/false.
const encoder = new TextEncoder();

export async function totpCode(key: Uint8Array, step: number, digits = 6): Promise<string> {
  const counter = new Uint8Array(8);
  new DataView(counter.buffer).setBigUint64(0, BigInt(step));
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    key as BufferSource,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, counter));
  const offset = mac[19]! & 15;
  const value = new DataView(mac.buffer).getUint32(offset) & 0x7fffffff;
  return String(value % 10 ** digits).padStart(digits, "0");
}

// Better Auth stores a generated secret as a plain string and uses its UTF-8 bytes as the HMAC key.
export async function matchTotpStep(
  secret: string,
  code: string,
  now = Date.now(),
): Promise<number | null> {
  if (!/^\d{6}$/.test(code) || secret.startsWith("base32:")) return null;
  const key = encoder.encode(secret);
  const current = Math.floor(now / 30000);
  let matched: number | null = null;
  // Check every step without stopping early so timing does not reveal which one matched.
  for (const step of [current - 1, current, current + 1]) {
    const expected = await totpCode(key, step);
    let diff = 0;
    for (let i = 0; i < 6; i++) diff |= expected.charCodeAt(i) ^ code.charCodeAt(i);
    if (diff === 0) matched = step;
  }
  return matched;
}
