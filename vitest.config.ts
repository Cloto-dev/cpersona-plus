import { defineConfig } from "vitest/config";

// A fixed time zone, so a test of local times means the same on every machine.
process.env.TZ = "Asia/Tokyo";

export default defineConfig({
  test: { include: ["src/**/*.test.ts", "scripts/**/*.test.mjs"] },
});
