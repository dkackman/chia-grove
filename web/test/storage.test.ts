import { afterEach, expect, test, vi } from "vitest";
import { storage } from "../src/ui/storage.js";

afterEach(() => vi.unstubAllGlobals());

test("reads and writes through to localStorage", () => {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  });
  storage.setItem("a", "1");
  expect(storage.getItem("a")).toBe("1");
  expect(storage.getItem("b")).toBeNull();
});

test("a browser that blocks storage reads as empty and never throws", () => {
  // Chrome with site data blocked: merely touching the property throws
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      throw new Error("SecurityError");
    },
  });
  try {
    expect(storage.getItem("a")).toBeNull();
    expect(() => storage.setItem("a", "1")).not.toThrow();
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
