import { defineConfig } from "wxt";
import type {} from "wxt-me";

export default defineConfig({
  manifest: {
    name: "wxt-me Basic Example",
    permissions: ["storage"],
  },
  wxtMe: {
    devNameSuffix: " (Dev)",
  },
});
