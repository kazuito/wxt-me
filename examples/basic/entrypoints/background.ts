export default defineBackground(() => {
  browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "count") return;
    void browser.storage.local.get("count").then(async ({ count }) => {
      const next = (typeof count === "number" ? count : 0) + 1;
      await browser.storage.local.set({ count: next });
      sendResponse({ count: next, mode: import.meta.env.MODE });
    });
    return true;
  });
});
