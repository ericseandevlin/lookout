import { describe, expect, it } from "vitest";
import { OFFLINE, reach } from "./offline";

describe("reach (2026-12-11 walkthrough)", () => {
  it("says a dropped connection in plain words, not \"Failed to fetch\"", async () => {
    await expect(reach(Promise.reject(new TypeError("Failed to fetch")))).rejects.toThrow(OFFLINE);
    await expect(reach(Promise.reject(new TypeError("Load failed")))).rejects.toThrow(OFFLINE);
  });
  it("passes other errors and results through", async () => {
    await expect(reach(Promise.reject(new Error("Signed out")))).rejects.toThrow("Signed out");
    await expect(reach(Promise.resolve(5))).resolves.toBe(5);
  });
});
