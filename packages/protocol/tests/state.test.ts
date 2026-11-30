import { describe, expect, it } from "vitest";
import {
  createState,
  loadState,
  markDeleted,
  parseState,
  relativePathFromUri,
  resourceKey,
  safeJoin,
  saveState,
  serializeState,
  shouldSkip
} from "../src/state.js";
import { MemoryStorage } from "../src/environment.js";

describe("sync state", () => {
  it("round-trips state through storage", async () => {
    const storage = new MemoryStorage();
    const state = createState("https://example.com", "https://example.com/resourcelist.xml");
    state.entries.push({
      uri: "https://example.com/a",
      relativePath: "example.com/a",
      status: "present",
      hash: "md5:abc"
    });
    await saveState(storage, "key", state);
    const loaded = await loadState(storage, "key", "https://example.com");
    expect(loaded.version).toBe(1);
    expect(loaded.entries).toHaveLength(1);
    expect(loaded.listUrl).toBe("https://example.com/resourcelist.xml");
  });

  it("rejects invalid persisted state", () => {
    expect(() => parseState("not json")).toThrow();
    expect(() => parseState(JSON.stringify({ version: 2, entries: [] }))).toThrow();
  });

  it("creates safe relative paths from resource URIs", () => {
    expect(relativePathFromUri("https://example.com/a/b%20c/file.txt")).toBe("example.com/a/b c/file.txt");
    expect(relativePathFromUri("https://example.com/")).toBe("example.com/index");
    expect(safeJoin("/tmp/dest", "../etc/passwd")).toBe("/tmp/dest/etc/passwd");
    expect(resourceKey("https://example.com/a?x=1")).toBe("example.com/a");
  });

  it("detects unchanged resources and deleted entries", () => {
    const state = createState("https://example.com");
    state.entries.push({
      uri: "https://example.com/a",
      relativePath: "example.com/a",
      status: "present",
      hash: "md5:abc"
    });
    const resource = { uri: "https://example.com/a", metadata: { hash: "md5:abc" }, links: [] };
    expect(shouldSkip(state, resource, false)).toBe(true);
    expect(shouldSkip(state, resource, true)).toBe(false);
    markDeleted(state, "https://example.com/a", "2020-01-01");
    expect(state.entries[0]?.status).toBe("deleted");
    expect(shouldSkip(state, resource, false)).toBe(false);
  });

  it("serializes parseable JSON", () => {
    const text = serializeState(createState("https://example.com"));
    expect(parseState(text).sourceUrl).toBe("https://example.com");
  });
});
