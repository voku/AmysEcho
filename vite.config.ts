import { defineConfig, type Plugin } from "vite";
import { EYE_FOLDER } from "./scripts/models.ts";
import { CONTENT_POLICY } from "./scripts/policy.ts";

/** The built page may load nothing from anywhere else, whatever a bug or a changed package tries. */
const policy: Plugin = {
  name: "content-policy",
  apply: "build",
  transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: CONTENT_POLICY }, injectTo: "head-prepend" }],
};

export default defineConfig({
  // Relative, because the app is served below a repository path on GitHub Pages.
  base: "./",
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  define: { __EYE_FILES__: JSON.stringify(EYE_FOLDER) },
  build: { target: "es2023", modulePreload: { polyfill: false }, assetsInlineLimit: 0, chunkSizeWarningLimit: 1500 },
  worker: { format: "es" },
  plugins: [policy],
});
