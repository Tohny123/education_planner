/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss()],
  resolve: {
    // Resolves the `@/` alias from tsconfig.json `paths`.
    tsconfigPaths: true,
  },
  build: {
    // Source maps are not shipped to production (security_plan.md → Build and config).
    sourcemap: false,
  },
  test: {
    environment: "jsdom",
  },
});
