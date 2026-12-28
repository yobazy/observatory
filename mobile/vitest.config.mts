import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The pure modules only: the protocol, the store's reducer, the parsers.
export default defineConfig({
  resolve: {
    alias: {
      "@shared": fileURLToPath(new URL("../src", import.meta.url)),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // The keychain's native module isn't there in node (theme.ts reads it).
      "expo-secure-store": fileURLToPath(new URL("./tests/stubs/secureStore.ts", import.meta.url)),
      // Fingers and what follows them run on the phone's UI thread.
      "react-native-gesture-handler": fileURLToPath(new URL("./tests/stubs/gestures.ts", import.meta.url)),
      "react-native-reanimated": fileURLToPath(new URL("./tests/stubs/reanimated.ts", import.meta.url)),
      "react-native-worklets": fileURLToPath(new URL("./tests/stubs/worklets.ts", import.meta.url)),
    },
  },
  // Recorded terminal output, read with ?inline.
  assetsInclude: ["**/*.bin"],
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
