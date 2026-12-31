import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: {
      "@mobile-web3/shared": fileURLToPath(new URL("../shared/src/index.ts", import.meta.url)),
      "@mobile-web3/app2app": fileURLToPath(new URL("../app2app/src/index.ts", import.meta.url)),
      "@mobile-web3/policy-ifc": fileURLToPath(new URL("../policy-ifc/src/index.ts", import.meta.url)),
      "@mobile-web3/protocol": fileURLToPath(new URL("../protocol/src/index.ts", import.meta.url)),
    },
  },
  test: { include: ["src/__tests__/**/*.test.ts"] },
});
