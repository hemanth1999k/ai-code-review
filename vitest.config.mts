import { defineConfig } from "vitest/config";

// Node only: every test target is a pure function or a module with its network calls mocked.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Tests never read or write the app's real settings in .data/.
  test: { environment: "node", include: ["test/**/*.spec.ts"], env: { SETTINGS_FILE: "/nonexistent/ai-code-review-test-settings.json" } },
});
