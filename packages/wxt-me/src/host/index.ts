import { chmodSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { PROTOCOL_VERSION } from "../protocol/index.ts";
import {
  type CliToHost,
  cliToHostSchema,
  companionEventSchema,
  companionReplySchema,
  type HostToCli,
  hostHelloSchema,
} from "../protocol/schema.ts";
import { createLineReader, createNativeMessageReader, encodeNativeMessage } from "../shared/framing.ts";
import { runDir } from "../shared/paths.ts";

interface Pending {
  socket: Socket;
  clientId: number;
}

const clients = new Set<Socket>();
const pending = new Map<number, Pending>();
let nextId = 1;
let socketPath: string | undefined;
let socketInode: number | undefined;
let hostInfo: Extract<HostToCli, { type: "host-info" }> | undefined;

function sendToCompanion(message: unknown) {
  process.stdout.write(encodeNativeMessage(message));
}

function sendToClient(socket: Socket, message: HostToCli) {
  if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
}

function shutdown(code = 0) {
  for (const socket of clients) socket.destroy();
  if (socketPath) {
    try {
      if (lstatSync(socketPath).ino === socketInode) unlinkSync(socketPath);
    } catch {}
  }
  process.exit(code);
}

function prepareSocketPath(path: string) {
  const dir = runDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const dirStat = lstatSync(dir);
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink() || dirStat.uid !== process.getuid!()) {
    throw new Error(`unsafe run directory: ${dir}`);
  }
  chmodSync(dir, 0o700);
  try {
    const stat = lstatSync(path);
    if (!stat.isSocket() || stat.uid !== process.getuid!()) throw new Error(`unsafe socket path: ${path}`);
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

function startSocketServer(installId: string) {
  const path = join(runDir(), `${installId}.sock`);
  prepareSocketPath(path);
  const server = createServer((socket) => {
    clients.add(socket);
    let greeted = false;
    socket.on(
      "data",
      createLineReader((line) => {
        let message: CliToHost;
        try {
          message = cliToHostSchema.parse(JSON.parse(line));
        } catch (error) {
          sendToClient(socket, { type: "error", error: `invalid message: ${(error as Error).message}` });
          return;
        }
        if (message.type === "cli-hello") {
          greeted = message.protocolVersion === PROTOCOL_VERSION;
          if (!greeted) {
            sendToClient(socket, { type: "error", error: `protocol mismatch: host ${PROTOCOL_VERSION}` });
            socket.end();
            return;
          }
          if (hostInfo) sendToClient(socket, hostInfo);
          return;
        }
        if (!greeted) {
          sendToClient(socket, { type: "error", error: "cli-hello required" });
          return;
        }
        const id = nextId++;
        pending.set(id, { socket, clientId: message.id });
        sendToCompanion({ id, request: message.request });
      }),
    );
    socket.on("close", () => {
      clients.delete(socket);
      for (const [id, entry] of pending) if (entry.socket === socket) pending.delete(id);
    });
    socket.on("error", () => {});
  });
  server.listen(path, () => {
    chmodSync(path, 0o600);
    socketInode = lstatSync(path).ino;
    socketPath = path;
  });
  server.on("error", () => shutdown(1));
}

function handleCompanionMessage(raw: unknown) {
  const hello = hostHelloSchema.safeParse(raw);
  if (hello.success) {
    hostInfo = {
      type: "host-info",
      protocolVersion: PROTOCOL_VERSION,
      installId: hello.data.installId,
      companionVersion: hello.data.companionVersion,
    };
    if (!socketPath) startSocketServer(hello.data.installId);
    return;
  }
  const event = companionEventSchema.safeParse(raw);
  if (event.success) {
    for (const socket of clients) sendToClient(socket, { type: "event", event: event.data });
    return;
  }
  const reply = companionReplySchema.safeParse(raw);
  if (reply.success) {
    const entry = pending.get(reply.data.id);
    if (!entry) return;
    pending.delete(reply.data.id);
    sendToClient(entry.socket, {
      type: "reply",
      id: entry.clientId,
      result: reply.data.result,
      error: reply.data.error,
    });
  }
}

process.stdin.on("data", createNativeMessageReader(handleCompanionMessage));
process.stdin.on("end", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
process.on("SIGINT", () => shutdown(0));
