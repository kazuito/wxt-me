import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { join } from "node:path";
import {
  type CompanionRequest,
  PROTOCOL_VERSION,
  type TargetInfoResult,
  type TargetRecord,
} from "../protocol/index.ts";
import { type HostToCli, hostToCliSchema } from "../protocol/schema.ts";
import { createLineReader } from "../shared/framing.ts";
import { runDir } from "../shared/paths.ts";

type HostInfo = Extract<HostToCli, { type: "host-info" }>;

export interface HostClient {
  info: HostInfo;
  request<T>(request: CompanionRequest, timeoutMs?: number): Promise<T>;
  onHello(listener: (target: TargetRecord) => void): () => void;
  close(): void;
}

function openClient(path: string, timeoutMs: number): Promise<HostClient> {
  return new Promise((resolve, reject) => {
    const socket: Socket = connect(path);
    const pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
    const helloListeners = new Set<(target: TargetRecord) => void>();
    let nextId = 1;
    let info: HostInfo | undefined;
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("host did not respond"));
    }, timeoutMs);

    const failAll = (error: Error) => {
      for (const entry of pending.values()) entry.reject(error);
      pending.clear();
    };

    socket.on("connect", () => {
      socket.write(`${JSON.stringify({ type: "cli-hello", protocolVersion: PROTOCOL_VERSION })}\n`);
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      failAll(error);
      reject(error);
    });
    socket.on("close", () => failAll(new Error("host connection closed")));
    socket.on(
      "data",
      createLineReader((line) => {
        const parsed = hostToCliSchema.safeParse(JSON.parse(line));
        if (!parsed.success) return;
        const message = parsed.data;
        if (message.type === "host-info") {
          clearTimeout(timer);
          info = message;
          resolve(client);
        } else if (message.type === "reply") {
          const entry = pending.get(message.id);
          pending.delete(message.id);
          if (message.error) entry?.reject(new Error(message.error));
          else entry?.resolve(message.result);
        } else if (message.type === "event") {
          for (const listener of helloListeners) listener(message.event.target);
        } else if (message.type === "error") {
          clearTimeout(timer);
          socket.destroy();
          reject(new Error(message.error));
        }
      }),
    );

    const client: HostClient = {
      get info() {
        return info!;
      },
      request<T>(request: CompanionRequest, requestTimeout = 10_000) {
        return new Promise<T>((resolveRequest, rejectRequest) => {
          const id = nextId++;
          const requestTimer = setTimeout(() => {
            pending.delete(id);
            rejectRequest(new Error(`companion did not answer "${request.type}"`));
          }, requestTimeout);
          pending.set(id, {
            resolve: (value) => {
              clearTimeout(requestTimer);
              resolveRequest(value);
            },
            reject: (error) => {
              clearTimeout(requestTimer);
              rejectRequest(error);
            },
          });
          socket.write(`${JSON.stringify({ type: "request", id, request })}\n`);
        });
      },
      onHello(listener) {
        helloListeners.add(listener);
        return () => helloListeners.delete(listener);
      },
      close() {
        socket.end();
        socket.destroy();
      },
    };
  });
}

export function listSockets(): string[] {
  try {
    return readdirSync(runDir())
      .filter((name) => name.endsWith(".sock"))
      .map((name) => join(runDir(), name));
  } catch {
    return [];
  }
}

const CHROME_PROCESSES =
  process.platform === "darwin"
    ? ["Google Chrome", "Google Chrome for Testing", "Chromium"]
    : ["chrome", "chromium", "chromium-browser"];

export function isChromeRunning(): boolean {
  return CHROME_PROCESSES.some((name) => {
    try {
      execFileSync("pgrep", ["-x", name], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  });
}

export interface HostProbe {
  client?: HostClient;
  mismatchedHostProtocol?: number;
}

export async function connectHost(
  projectId?: string,
  options: { waitMs?: number; onWait?: () => void } = {},
): Promise<HostClient | undefined> {
  return (await probeHost(projectId, options)).client;
}

export async function probeHost(
  projectId?: string,
  options: { waitMs?: number; onWait?: () => void } = {},
): Promise<HostProbe> {
  const probe = await connectOnce(projectId);
  if (probe.client || probe.mismatchedHostProtocol !== undefined || !options.waitMs || !isChromeRunning()) return probe;
  options.onWait?.();
  const deadline = Date.now() + options.waitMs;
  let last = probe;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    last = await connectOnce(projectId);
    if (last.client || last.mismatchedHostProtocol !== undefined) return last;
  }
  return last;
}

async function connectOnce(projectId?: string): Promise<HostProbe> {
  const clients: HostClient[] = [];
  let mismatchedHostProtocol: number | undefined;
  for (const path of listSockets()) {
    try {
      clients.push(await openClient(path, 1500));
    } catch (error) {
      const mismatch = /^protocol mismatch: host (\d+)/.exec((error as Error).message);
      if (mismatch) mismatchedHostProtocol = Number(mismatch[1]);
    }
  }
  if (clients.length <= 1 || !projectId) {
    for (const client of clients.slice(1)) client.close();
    return { client: clients[0], mismatchedHostProtocol };
  }
  let chosen: HostClient | undefined;
  for (const client of clients) {
    if (chosen) continue;
    try {
      const info = await client.request<TargetInfoResult>({ type: "target", projectId }, 5000);
      if (info.target) chosen = client;
    } catch {}
  }
  chosen ??= clients[0];
  for (const client of clients) if (client !== chosen) client.close();
  return { client: chosen, mismatchedHostProtocol };
}
