import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, statSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createLineReader,
  createNativeMessageReader,
  encodeNativeMessage,
} from "../../packages/wxt-me/src/shared/framing.ts";

const hostPath = resolve(import.meta.dirname, "../../packages/wxt-me/dist/host.mjs");
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

async function waitFor(check: () => boolean, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

function startHost() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "wxt-me-host-")));
  const host = spawn(process.execPath, [hostPath], { env: { ...process.env, WXTME_HOME: home } });
  cleanups.push(() => host.kill());
  const fromHost: any[] = [];
  host.stdout.on(
    "data",
    createNativeMessageReader((message) => fromHost.push(message)),
  );
  return { home, host, fromHost, send: (message: unknown) => host.stdin.write(encodeNativeMessage(message)) };
}

function connectCli(path: string) {
  const socket = connect(path);
  cleanups.push(() => socket.destroy());
  const received: any[] = [];
  socket.on(
    "data",
    createLineReader((line) => received.push(JSON.parse(line))),
  );
  return { socket, received, send: (message: unknown) => socket.write(`${JSON.stringify(message)}\n`) };
}

describe.skipIf(!existsSync(hostPath))("native host", () => {
  it("relays requests, replies and events between CLI and Companion", async () => {
    const { home, fromHost, send } = startHost();
    send({ type: "host-hello", installId: "abcd1234", companionVersion: "9.9.9", protocolVersion: 1 });
    const socketPath = join(home, "run", "abcd1234.sock");
    await waitFor(() => existsSync(socketPath));
    expect(statSync(socketPath).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, "run")).mode & 0o777).toBe(0o700);

    const cli = connectCli(socketPath);
    cli.send({ type: "cli-hello", protocolVersion: 1 });
    await waitFor(() => cli.received.length > 0);
    expect(cli.received[0]).toMatchObject({ type: "host-info", installId: "abcd1234", companionVersion: "9.9.9" });

    cli.send({ type: "request", id: 7, request: { type: "status" } });
    await waitFor(() => fromHost.length > 0);
    expect(fromHost[0]).toMatchObject({ request: { type: "status" } });
    send({ id: fromHost[0].id, result: { ok: 1 } });
    await waitFor(() => cli.received.length > 1);
    expect(cli.received[1]).toEqual({ type: "reply", id: 7, result: { ok: 1 } });

    const target = { extensionId: "e", projectId: "p", buildId: "b", kind: "standalone", lastSeen: 1 };
    send({ event: "hello", target });
    await waitFor(() => cli.received.length > 2);
    expect(cli.received[2]).toEqual({ type: "event", event: { event: "hello", target } });
  });

  it("rejects invalid requests and protocol mismatches", async () => {
    const { home, fromHost, send } = startHost();
    send({ type: "host-hello", installId: "zzzz9999", companionVersion: "1", protocolVersion: 1 });
    const socketPath = join(home, "run", "zzzz9999.sock");
    await waitFor(() => existsSync(socketPath));

    const unauthenticated = connectCli(socketPath);
    unauthenticated.send({ type: "request", id: 1, request: { type: "status" } });
    await waitFor(() => unauthenticated.received.length > 0);
    expect(unauthenticated.received[0]).toMatchObject({ type: "error" });

    const cli = connectCli(socketPath);
    cli.send({ type: "cli-hello", protocolVersion: 1 });
    cli.send({ type: "request", id: 2, request: { type: "exec", command: "rm -rf /" } });
    await waitFor(() => cli.received.length > 1);
    expect(cli.received[1]).toMatchObject({ type: "error" });

    const old = connectCli(socketPath);
    old.send({ type: "cli-hello", protocolVersion: 0 });
    await waitFor(() => old.received.length > 0);
    expect(old.received[0]).toMatchObject({ type: "error" });
    expect(fromHost).toEqual([]);
  });

  it("removes its socket when Chrome closes the port", async () => {
    const { home, host, send } = startHost();
    send({ type: "host-hello", installId: "qqqq1111", companionVersion: "1", protocolVersion: 1 });
    const socketPath = join(home, "run", "qqqq1111.sock");
    await waitFor(() => existsSync(socketPath));
    host.stdin.end();
    await waitFor(() => !existsSync(socketPath));
  });
});
