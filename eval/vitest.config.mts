import { defineConfig } from "vitest/config";

// The eval: calls real models unless EVAL_FAKE=1. Kept apart from `pnpm test` so it never runs by accident.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { environment: "node", include: ["eval/**/*.spec.ts"], env: { SETTINGS_FILE: "/nonexistent/ai-code-review-test-settings.json" }, testTimeout: 60 * 60 * 1000, reporters: ["default"] },
});
