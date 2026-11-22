// Unit tests only run pure logic (no browser, no database), so this config is
// deliberately separate from vite.config.ts and does not load the TanStack
// Start / Nitro plugins.
import { defineConfig } from "vitest/config";
import tsConfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsConfigPaths({ projects: ["./tsconfig.json"] })],
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
