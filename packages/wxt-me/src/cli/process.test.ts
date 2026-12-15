import { execFileSync, spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { isGroupRunning, parseProcStat, processStart } from "./process.ts";

describe("processStart", () => {
  it("does not depend on the time zone or locale", () => {
    const original = process.env.TZ;
    try {
      process.env.TZ = "UTC";
      const startedAt = processStart(process.pid);
      process.env.TZ = "Asia/Tokyo";
      expect(processStart(process.pid)).toBe(startedAt);
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it("treats a zombie as exited", async () => {
    const parent = spawn("sh", ["-c", "sleep 0.2 & echo $!; exec sleep 30"], { stdio: ["ignore", "pipe", "ignore"] });
    try {
      const pid = Number(await new Promise((resolve) => parent.stdout.once("data", resolve)));
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" })).toMatch(/^Z/);
      expect(processStart(pid)).toBeUndefined();
      expect(processStart(parent.pid!)).toBeDefined();
    } finally {
      parent.kill("SIGKILL");
    }
  });
});

describe("isGroupRunning", () => {
  it("stays true until the last member of the group exits", async () => {
    const leader = spawn("sh", ["-c", "read line; sleep 30 & exit"], {
      detached: true,
      stdio: ["pipe", "ignore", "ignore"],
    });
    const group = { pid: leader.pid!, startedAt: processStart(leader.pid!)! };
    try {
      expect(isGroupRunning(group)).toBe(true);
      const exited = new Promise((resolve) => leader.on("exit", resolve));
      leader.stdin.end("\n");
      await exited;
      expect(processStart(group.pid)).toBeUndefined();
      expect(isGroupRunning(group)).toBe(true);
    } finally {
      process.kill(-group.pid, "SIGKILL");
    }
    await expect.poll(() => isGroupRunning(group)).toBe(false);
  });
});

it("parses /proc stat when the command name contains spaces and parentheses", () => {
  const stat = "42 (a b) c) S 1 42 42 0 -1 4194560 100 0 0 0 1 2 0 0 20 0 11 0 987654 1000 200";
  expect(parseProcStat(stat)).toEqual({ state: "S", startedAt: "987654" });
});
