const result = document.querySelector("#result")!;
document.querySelector("#count")!.addEventListener("click", async () => {
  const response = await browser.runtime.sendMessage({ type: "count" });
  result.textContent = `count ${response.count} (${response.mode})`;
});
