import { registerHooks } from "node:module";

const fakes = {
  "web-ext": new URL("./web-ext.mjs", import.meta.url).href,
  "web-ext/util/logger": new URL("./logger.mjs", import.meta.url).href,
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    const url = fakes[specifier];
    if (url) return { url, format: "module", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
