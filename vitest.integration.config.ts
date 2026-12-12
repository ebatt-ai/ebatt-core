import { defineConfig } from "vitest/config";
import { existsSync } from "fs";
import { resolve } from "path";

// Load .env.local for integration test secrets. Node's built-in loader replaces `dotenv`, which
// left the lockfile with the Next 16 upgrade (a719b020c) and broke `tsc` on main.
const envFile = resolve(__dirname, ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);
// EBATT-591: the ERPNext-down degradation test must not send a real CRM-failure email.
delete process.env.RESEND_API_KEY;

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.integration.test.ts"],
    testTimeout: 30000,
    hookTimeout: 15000,
    retry: 0,
    sequence: {
      concurrent: false,
    },
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
});
