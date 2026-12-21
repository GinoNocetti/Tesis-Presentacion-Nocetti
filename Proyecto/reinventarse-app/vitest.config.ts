import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    maxWorkers: 1,
    testTimeout: 15_000,
    setupFiles: ["./vitest.setup.ts"],
    exclude: ["**/*.integration.test.ts", "**/node_modules/**", "**/dist/**"],
    clearMocks: true,
    restoreMocks: true,
    fileParallelism: false,
  },
});
