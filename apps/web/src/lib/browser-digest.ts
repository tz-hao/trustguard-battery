// Keep files in the browser. Web Crypto is unavailable on non-loopback HTTP.
export async function digestSha256Hex(input: ArrayBuffer | Uint8Array<ArrayBuffer>) {
  if (globalThis.crypto?.subtle) {
    const hash = await crypto.subtle.digest('SHA-256', input);
    return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  }
  const { sha256 } = await import('@noble/hashes/sha2.js');
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  return Array.from(sha256(bytes), b => b.toString(16).padStart(2, '0')).join('');
}
