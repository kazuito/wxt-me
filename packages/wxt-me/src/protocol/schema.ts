import { z } from "zod";

export const hostHelloSchema = z.object({
  type: z.literal("host-hello"),
  installId: z.string().regex(/^[a-z0-9]{8}$/),
  companionVersion: z.string(),
  protocolVersion: z.number().int(),
});

export const companionReplySchema = z.object({
  id: z.number().int(),
  result: z.unknown().optional(),
  error: z.string().optional(),
});

const targetRecordSchema = z.object({
  extensionId: z.string(),
  projectId: z.string(),
  buildId: z.string(),
  kind: z.enum(["development", "standalone"]),
  lastSeen: z.number(),
});

export const companionEventSchema = z.object({
  event: z.literal("hello"),
  target: targetRecordSchema,
});

export const companionRequestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("reload"),
    projectId: z.string().min(1),
    expectedBuildId: z.string().min(1),
    expectedName: z.string().optional(),
    timeoutMs: z.number().int().positive().max(120_000).optional(),
  }),
  z.object({ type: z.literal("status") }),
  z.object({ type: z.literal("target"), projectId: z.string().min(1) }),
  z.object({ type: z.literal("reload-self") }),
]);

export const cliToHostSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("cli-hello"), protocolVersion: z.number().int() }),
  z.object({ type: z.literal("request"), id: z.number().int(), request: companionRequestSchema }),
]);

export const hostToCliSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("host-info"),
    protocolVersion: z.number().int(),
    installId: z.string(),
    companionVersion: z.string(),
    extensionIds: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("reply"),
    id: z.number().int(),
    result: z.unknown().optional(),
    error: z.string().optional(),
  }),
  z.object({ type: z.literal("event"), event: companionEventSchema }),
  z.object({ type: z.literal("error"), error: z.string() }),
]);

export type CliToHost = z.infer<typeof cliToHostSchema>;
export type HostToCli = z.infer<typeof hostToCliSchema>;
