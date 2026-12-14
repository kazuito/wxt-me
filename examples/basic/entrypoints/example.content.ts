export default defineContentScript({
  matches: ["https://example.com/*"],
  main() {
    const count = Number(document.documentElement.dataset.wxtMeInjections ?? 0) + 1;
    document.documentElement.dataset.wxtMeInjections = String(count);
  },
});
