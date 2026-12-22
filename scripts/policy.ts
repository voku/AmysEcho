/** Everything comes from the app's own address. "wasm-unsafe-eval" allows the hand tracker's WebAssembly, not eval(). */
export const CONTENT_POLICY = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'", "connect-src 'self'",
  "img-src 'self' blob: data:", "media-src 'self' blob:", "style-src 'self'", "font-src 'self'", "manifest-src 'self'",
  "base-uri 'none'", "form-action 'none'",
].join("; ");
