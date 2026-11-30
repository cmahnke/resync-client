import { describe, expect, it } from "vitest";
import { createBrowserEnvironment, createNodeEnvironment, MemoryStorage, MemoryWriter, resolveEnvironment } from "../src/environment.js";

describe("environments", () => {
  it("creates a browser environment with memory storage fallback", () => {
    const env = createBrowserEnvironment();
    expect(typeof env.fetch).toBe("function");
    expect(env.storage).toBeDefined();
  });

  it("creates a node environment with the provided storage", () => {
    const storage = new MemoryStorage();
    const env = createNodeEnvironment(storage);
    expect(env.storage).toBe(storage);
    storage.setItem("a", "b");
    expect(storage.getItem("a")).toBe("b");
    storage.removeItem("a");
    expect(storage.getItem("a")).toBeNull();
  });

  it("writes and removes files in a memory writer", async () => {
    const writer = new MemoryWriter();
    await writer.write("/tmp/a", new Uint8Array([1, 2, 3]));
    expect(writer.files.get("/tmp/a")?.byteLength).toBe(3);
    await writer.remove("/tmp/a");
    expect(writer.files.has("/tmp/a")).toBe(false);
  });

  it("reuses an explicit environment", () => {
    const env = createNodeEnvironment(new MemoryStorage());
    expect(resolveEnvironment(env)).toBe(env);
  });
});
