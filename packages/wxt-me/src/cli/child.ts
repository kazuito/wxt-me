import type { InlineConfig } from "wxt";

interface ChildArgs {
  mode: "dev" | "build";
  inline: InlineConfig;
}

const args = JSON.parse(process.argv[2] ?? "{}") as ChildArgs;

function send(message: unknown) {
  process.send?.(message);
}

async function main() {
  const wxt = await import("wxt");
  if (args.mode === "build") {
    await wxt.build(args.inline);
    send({ type: "built" });
    process.disconnect?.();
    return;
  }
  process.on("unhandledRejection", (error) => {
    console.error(error);
  });
  const server = await wxt.createServer(args.inline);
  process.on("message", async (message: { type?: string }) => {
    if (message?.type !== "stop") return;
    try {
      await server.stop();
    } finally {
      process.exit(0);
    }
  });
  await server.start();
  send({ type: "started" });
}

process.on("disconnect", () => process.exit(0));

main().catch((error) => {
  send({ type: "error", message: error instanceof Error ? (error.stack ?? error.message) : String(error) });
  console.error(error);
  process.exit(1);
});
