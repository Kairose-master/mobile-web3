// JavaScriptCore has no TextEncoder, which viem and @noble/hashes need for UTF-8.
if (typeof globalThis.TextEncoder === "undefined") {
  (globalThis as any).TextEncoder = class {
    encode(text = ""): Uint8Array {
      const binary = unescape(encodeURIComponent(text));
      return Uint8Array.from(binary, (c) => c.charCodeAt(0));
    }
  };
}
