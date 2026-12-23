import { describe, expect, test } from "bun:test";

import { isTuiMode, notifyIfUI } from "./tui";

describe("tui helpers", () => {
  test("isTuiMode accepts tui and undefined modes only", () => {
    expect(isTuiMode({})).toBe(true);
    expect(isTuiMode({ mode: "tui" })).toBe(true);
    expect(isTuiMode({ mode: "rpc" })).toBe(false);
    expect(isTuiMode({ mode: "print" })).toBe(false);
    expect(isTuiMode({ mode: "json" })).toBe(false);
  });

  test("notifyIfUI delivers only when a UI is attached", () => {
    const calls: Array<{ message: string; level?: string }> = [];
    const ctx = (hasUI?: boolean) => ({
      hasUI,
      ui: {
        notify(message: string, level?: string) {
          calls.push({ message, level });
        },
      },
    });

    expect(notifyIfUI(ctx(true), "hi")).toBe(true);
    expect(notifyIfUI(ctx(undefined), "default", "warning")).toBe(true);
    expect(notifyIfUI(ctx(false), "skip")).toBe(false);
    expect(calls).toEqual([
      { message: "hi", level: "info" },
      { message: "default", level: "warning" },
    ]);
  });
});
