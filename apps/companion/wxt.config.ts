import { readFileSync } from "node:fs";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "wxt";
import { COMPANION_KEY } from "../../packages/wxt-me/src/protocol/index.ts";

const { version } = JSON.parse(readFileSync(new URL("../../packages/wxt-me/package.json", import.meta.url), "utf8"));

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  vite: () => ({ plugins: [tailwindcss()] }),
  manifest: {
    name: "WXT Me Companion",
    description: "Reloads wxt-me projects between WXT dev and standalone builds.",
    version,
    key: COMPANION_KEY,
    permissions: ["nativeMessaging", "storage", "alarms", "management"],
    action: { default_title: "WXT Me Companion" },
  },
});
