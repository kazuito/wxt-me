import {
  type CompanionEnvelope,
  type CompanionRequest,
  HOST_NAME,
  isTargetMessage,
  NAMESPACE,
  PROTOCOL_VERSION,
  type ReloadRequest,
  type ReloadResult,
  type StatusResult,
  type TargetInfoResult,
  type TargetRecord,
} from "../../../../packages/wxt-me/src/protocol/index.ts";
import { getInstallId, loadTargets, removeTarget, saveTarget } from "./registry.ts";

const RECONNECT_ALARM = "reconnect-host";
const DEFAULT_RELOAD_TIMEOUT = 15_000;

type HelloWaiter = (record: TargetRecord) => void;

export default defineBackground(() => {
  let port: Browser.runtime.Port | undefined;
  let lastError: string | undefined;
  let retryDelay = 1000;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  const helloWaiters = new Map<string, Set<HelloWaiter>>();
  const version = browser.runtime.getManifest().version;

  function connect() {
    if (port) return;
    clearTimeout(retryTimer);
    const current = browser.runtime.connectNative(HOST_NAME);
    port = current;
    current.onMessage.addListener((message) => {
      retryDelay = 1000;
      lastError = undefined;
      void handleHostMessage(message as CompanionEnvelope);
    });
    current.onDisconnect.addListener(() => {
      lastError = browser.runtime.lastError?.message ?? "Native host disconnected";
      if (port === current) port = undefined;
      retryTimer = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30_000);
    });
    void getInstallId().then((installId) => {
      current.postMessage({
        type: "host-hello",
        installId,
        companionVersion: version,
        protocolVersion: PROTOCOL_VERSION,
      });
    });
  }

  function postToHost(message: unknown) {
    port?.postMessage(message);
  }

  async function handleHostMessage(envelope: CompanionEnvelope) {
    if (typeof envelope?.id !== "number" || !envelope.request) return;
    try {
      const result = await handleRequest(envelope.request);
      postToHost({ id: envelope.id, result });
    } catch (error) {
      postToHost({ id: envelope.id, error: error instanceof Error ? error.message : String(error) });
    }
  }

  async function handleRequest(request: CompanionRequest): Promise<unknown> {
    switch (request.type) {
      case "status":
        return status();
      case "target":
        return targetInfo(request.projectId);
      case "reload":
        return reload(request);
      case "reload-self":
        setTimeout(() => browser.runtime.reload(), 100);
        return { ok: true };
    }
  }

  async function status(): Promise<StatusResult> {
    return {
      companionVersion: version,
      installId: await getInstallId(),
      targets: Object.values(await loadTargets()),
    };
  }

  async function getInstalled(extensionId: string) {
    try {
      return await browser.management.get(extensionId);
    } catch {
      return undefined;
    }
  }

  async function targetInfo(projectId: string): Promise<TargetInfoResult> {
    let target = (await loadTargets())[projectId];
    if (!target) {
      await discover();
      target = (await loadTargets())[projectId];
    }
    if (!target) return {};
    const installed = await getInstalled(target.extensionId);
    return {
      target,
      installed: installed && { enabled: installed.enabled, name: installed.name, installType: installed.installType },
    };
  }

  async function register(extensionId: string, message: unknown) {
    if (!isTargetMessage(message) || message.type !== "hello") return;
    const hello = message as unknown as TargetRecord;
    if (typeof hello.projectId !== "string" || typeof hello.buildId !== "string") return;
    if (hello.kind !== "development" && hello.kind !== "standalone") return;
    const record: TargetRecord = {
      extensionId,
      projectId: hello.projectId,
      buildId: hello.buildId,
      kind: hello.kind,
      lastSeen: Date.now(),
    };
    await saveTarget(record);
    for (const waiter of helloWaiters.get(record.projectId) ?? []) waiter(record);
    postToHost({ event: "hello", target: record });
  }

  async function ping(extensionId: string): Promise<unknown> {
    try {
      return await browser.runtime.sendMessage(extensionId, {
        ns: NAMESPACE,
        type: "ping",
        protocolVersion: PROTOCOL_VERSION,
      });
    } catch {
      return undefined;
    }
  }

  async function discover() {
    const self = browser.runtime.id;
    const all = await browser.management.getAll();
    const candidates = all.filter(
      (item) => item.id !== self && item.enabled && item.installType === "development" && item.type === "extension",
    );
    await Promise.all(
      candidates.map(async (item) => {
        const response = await ping(item.id);
        if (response) await register(item.id, response);
      }),
    );
  }

  function waitForBuild(projectId: string, buildId: string, timeoutMs: number): Promise<TargetRecord | undefined> {
    return new Promise((resolve) => {
      const waiters = helloWaiters.get(projectId) ?? new Set<HelloWaiter>();
      helloWaiters.set(projectId, waiters);
      const finish = (record: TargetRecord | undefined) => {
        clearTimeout(timer);
        waiters.delete(waiter);
        resolve(record);
      };
      const waiter: HelloWaiter = (record) => {
        if (record.buildId === buildId) finish(record);
      };
      waiters.add(waiter);
      const timer = setTimeout(() => finish(undefined), timeoutMs);
    });
  }

  async function reload(request: ReloadRequest): Promise<ReloadResult> {
    const { projectId, expectedBuildId, expectedName } = request;
    const timeoutMs = request.timeoutMs ?? DEFAULT_RELOAD_TIMEOUT;
    let target = (await loadTargets())[projectId];
    if (!target) {
      await discover();
      target = (await loadTargets())[projectId];
    }
    if (!target) return { ok: false, reason: "not-registered" };

    const { extensionId } = target;
    const before = await getInstalled(extensionId);
    if (!before) {
      await removeTarget(projectId);
      return { ok: false, reason: "not-installed", extensionId };
    }
    if (!before.enabled) return { ok: false, reason: "disabled", extensionId };

    const built = waitForBuild(projectId, expectedBuildId, timeoutMs);
    let ack: unknown;
    try {
      ack = await browser.runtime.sendMessage(extensionId, {
        ns: NAMESPACE,
        type: "reload",
        protocolVersion: PROTOCOL_VERSION,
        projectId,
      });
    } catch (error) {
      return { ok: false, reason: "no-ack", extensionId, detail: (error as Error).message };
    }
    if (!(ack as { ok?: boolean } | undefined)?.ok) {
      return { ok: false, reason: "no-ack", extensionId, detail: JSON.stringify(ack) };
    }

    let polling = true;
    const polled = (async () => {
      await sleep(1000);
      while (polling) {
        const response = (await ping(extensionId)) as TargetRecord | undefined;
        if (response?.buildId === expectedBuildId) {
          await register(extensionId, response);
          return;
        }
        await sleep(500);
      }
    })();

    const record = await built;
    polling = false;
    await polled;
    const after = await getInstalled(extensionId);
    if (!record) {
      if (after && !after.enabled) return { ok: false, reason: "disabled", extensionId };
      return { ok: false, reason: "timeout", extensionId };
    }
    if (!after?.enabled) return { ok: false, reason: "disabled", extensionId };
    if (expectedName !== undefined && after.name !== expectedName) {
      return { ok: false, reason: "timeout", extensionId, detail: `name is "${after.name}"` };
    }
    return { ok: true, extensionId, name: after.name, buildId: record.buildId };
  }

  browser.runtime.onMessageExternal.addListener((message, sender) => {
    if (sender.id && isTargetMessage(message) && message.type === "hello") void register(sender.id, message);
    return undefined;
  });

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id) return;
    const type = (message as { type?: string })?.type;
    if (type === "ui-status") {
      void status().then((result) => sendResponse({ ...result, connected: Boolean(port), lastError }));
      return true;
    }
    if (type === "ui-rescan") {
      void discover().then(() => sendResponse({ ok: true }));
      return true;
    }
    if (type === "ui-forget") {
      const { projectId } = message as { projectId?: unknown };
      if (typeof projectId !== "string") return;
      void removeTarget(projectId).then(() => sendResponse({ ok: true }));
      return true;
    }
    if (type === "ui-connect") {
      connect();
      sendResponse({ ok: true });
    }
  });

  browser.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === RECONNECT_ALARM) connect();
  });
  browser.runtime.onStartup.addListener(connect);
  browser.runtime.onInstalled.addListener(() => {
    void discover();
  });
  connect();
});

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
