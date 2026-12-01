import { configDefaults, defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";

// The API's local address (the "http" launch profile); override with BOOKING_API_URL.
const api = process.env.BOOKING_API_URL ?? "http://localhost:5107";

// Same origin as in production (ADR 0012): the app calls relative /v1 URLs and the server forwards them.
const proxy = { "/v1": { target: api, changeOrigin: true } };

export default defineConfig({
  // HTTPS locally too (T44, decided 2026-11-30): the refresh cookie is Secure (ADR 0013), and WebKit doesn't send a
  // Secure cookie to http://localhost, so a reload logged the user out there. A self-signed certificate, made on the
  // fly; browsers warn about it once.
  plugins: [react(), basicSsl()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { proxy },
  // The built app as the end-to-end suite runs it (T44, e2e/).
  preview: { proxy },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    exclude: [...configDefaults.exclude, "e2e/**"], // Playwright's (T44)
    css: { modules: { classNameStrategy: "non-scoped" } },
  },
});
