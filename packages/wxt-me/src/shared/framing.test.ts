import { describe, expect, it } from "vitest";
import { createLineReader, createNativeMessageReader, encodeNativeMessage } from "./framing.ts";

describe("native messaging framing", () => {
  it("round-trips messages split across chunks", () => {
    const received: unknown[] = [];
    const read = createNativeMessageReader((message) => received.push(message));
    const bytes = Buffer.concat([encodeNativeMessage({ a: 1 }), encodeNativeMessage({ b: "ü" })]);
    for (let i = 0; i < bytes.length; i += 3) read(bytes.subarray(i, i + 3));
    expect(received).toEqual([{ a: 1 }, { b: "ü" }]);
  });

  it("splits newline-delimited lines", () => {
    const lines: string[] = [];
    const read = createLineReader((line) => lines.push(line));
    read('{"a":1}\n{"b"');
    read(":2}\n\n");
    expect(lines).toEqual(['{"a":1}', '{"b":2}']);
  });
});
