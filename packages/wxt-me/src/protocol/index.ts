export const PROTOCOL_VERSION = 1;
export const NAMESPACE = "wxt-me";
export const HOST_NAME = "dev.wxt_me.host";
export const COMPANION_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAmjze8+2KReVBl6/rWrTmkJ166YYU6nTmZ6qysSduf2DFMI9hNH9Ql0yDTmBI93pNgcFbdtTFestkyqC0eP0GRbyBd7CyegbOerwB+IWyqdW/D3G7c9bMVwHG3fLTs6b16FSo5WHsEPhiZtE7QaR3V0ms+LtaqQyR/3Ap0Ugmx3/Aard+CC6QPPs68RH0N5LTRlKqjw9CMPZoX1rvoAkwN7EC8B9+qYNpXRoU041L44pnz53n04HzsJwM0dO8oMl46c9G8YK4RfgkmA6smlr4K07m2UefxdZJdLVDm6f9MvKh5KZP6PqoheyIwRXOSFMeoHSvqMRjQD0YrBk9Wa7FEwIDAQAB";
export const COMPANION_ID = "kgfhimgmjmckonphmnnijbpbipamhbcf";

export type BuildKind = "development" | "standalone";

export interface BuildMeta {
  projectId: string;
  buildId: string;
  kind: BuildKind;
}

export interface TargetHello extends BuildMeta {
  ns: typeof NAMESPACE;
  type: "hello";
  protocolVersion: number;
}

export interface TargetPing {
  ns: typeof NAMESPACE;
  type: "ping";
  protocolVersion: number;
}

export interface TargetReload {
  ns: typeof NAMESPACE;
  type: "reload";
  protocolVersion: number;
  projectId: string;
}

export type CompanionToTarget = TargetPing | TargetReload;

export interface TargetRecord extends BuildMeta {
  extensionId: string;
  lastSeen: number;
}

export interface ReloadRequest {
  type: "reload";
  projectId: string;
  expectedBuildId: string;
  expectedName?: string;
  timeoutMs?: number;
}

export type ReloadFailure =
  | "not-registered"
  | "not-installed"
  | "disabled"
  | "no-ack"
  | "timeout";

export type ReloadResult =
  | { ok: true; extensionId: string; name: string; buildId: string }
  | { ok: false; reason: ReloadFailure; extensionId?: string; detail?: string };

export interface StatusResult {
  companionVersion: string;
  installId: string;
  targets: TargetRecord[];
}

export interface TargetInfoRequest {
  type: "target";
  projectId: string;
}

export interface TargetInfoResult {
  target?: TargetRecord;
  installed?: { enabled: boolean; name: string; installType: string };
}

export type CompanionRequest =
  | ReloadRequest
  | { type: "status" }
  | TargetInfoRequest
  | { type: "reload-self" };

export interface HostHello {
  type: "host-hello";
  installId: string;
  companionVersion: string;
  protocolVersion: number;
}

export interface CompanionEnvelope {
  id: number;
  request: CompanionRequest;
}

export interface CompanionReply {
  id: number;
  result?: unknown;
  error?: string;
}

export type CompanionEvent = { event: "hello"; target: TargetRecord };

export function isTargetMessage(value: unknown): value is { ns: string; type: string; protocolVersion: number } {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { ns?: unknown }).ns === NAMESPACE &&
    typeof (value as { type?: unknown }).type === "string" &&
    typeof (value as { protocolVersion?: unknown }).protocolVersion === "number"
  );
}
