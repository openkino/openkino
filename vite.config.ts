import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig(({ command }) => {
  const nonce = command === "serve" ? randomBytes(18).toString("base64") : undefined;
  const localPlatformSources = process.env.STUDIO_PLATFORM_ORIGIN
    ? " http://localhost:* http://127.0.0.1:* http://[::1]:*"
    : "";
  return {
    root: path.resolve(REPO_ROOT, "apps/desktop"),
    define: { __OPENKINO_DISTRIBUTION__: JSON.stringify(process.env.CANVAS_STUDIO_DISTRIBUTION === "openkino") },
    plugins: [
      react(),
      {
        name: "desktop-distribution-receipt",
        generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: "distribution.json",
            source: JSON.stringify({ distribution: process.env.CANVAS_STUDIO_DISTRIBUTION ?? null }),
          });
        },
      },
      {
        name: "studio-dev-script-nonce",
        transformIndexHtml(html) {
          // Local platform covers use http only in an explicitly configured local build.
          let next = html;
          if (command === "serve") {
            next = next
              .replace("script-src 'self';", "script-src 'self' 'nonce-" + nonce + "';")
              .replace("img-src 'self'", "img-src 'self' http://localhost:* http://127.0.0.1:* http://[::1]:*")
              .replace("media-src 'self'", "media-src 'self' http://localhost:* http://127.0.0.1:* http://[::1]:*");
          }
          return next
            .replace("img-src 'self'", "img-src 'self'" + localPlatformSources)
            .replace("media-src 'self'", "media-src 'self'" + localPlatformSources);
        },
      },
    ],
    html: nonce ? { cspNonce: nonce } : undefined,
    base: "./",
    server: { host: "127.0.0.1", port: 5178, strictPort: true },
    build: {
      outDir: path.resolve(REPO_ROOT, "dist"),
      emptyOutDir: true,
      target: "es2022",
      copyPublicDir: false,
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: "vendor-react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 30 },
              { name: "vendor-icons", test: /node_modules[\\/]lucide-react[\\/]/, priority: 25 },
              {
                name: "vendor-markdown",
                test: /node_modules[\\/](react-markdown|remark-|rehype-|unified|mdast-|hast-|micromark)/,
                priority: 20,
              },
              { name: "vendor-zod", test: /node_modules[\\/]zod[\\/]/, priority: 15 },
            ],
          },
        },
      },
    },
    test: {
      dir: "tests",
      include: ["**/*.test.{ts,tsx}"],
    },
  };
});
