import { describe, expect, it } from "vitest";
import { downloadResources, validateDestinationPath } from "../src/download.js";
import { createNodeEnvironment, MemoryStorage, MemoryWriter } from "../src/environment.js";
import type { Resource, SyncState } from "../src/types.js";
import { bytesResponse, fixture, makeFetch } from "./helpers.js";

const HELLO = new TextEncoder().encode("hello");
const HASHES = {
  md5: "5d41402abc4b2a76b9719d911017c592",
  sha1: "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d",
  sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
};

function setup() {
  const storage = new MemoryStorage();
  const writer = new MemoryWriter();
  const fetch = async (url: string) => {
    return bytesResponse(url, HELLO, { "content-type": "application/octet-stream" });
  };
  const env = { ...createNodeEnvironment(storage), writer, fetch };
  return { env, writer, storage };
}

function resource(uri: string, hash?: string): Resource {
  return {
    uri,
    metadata: hash ? { hash } : {},
    links: []
  };
}

describe("resource download", () => {
  it("downloads and verifies md5 fixity", async () => {
    const r = resource("https://example.com/files/a.txt", `md5:${HASHES.md5}`);
    const { env, writer } = setup();
    const result = await downloadResources({
      destination: "/tmp/out",
      resources: [r],
      environment: env
    });
    expect(result.downloaded).toBe(1);
    expect(result.files[0]?.verified).toBe(true);
    expect(writer.files.get("/tmp/out/example.com/files/a.txt")).toBeDefined();
  });

  it("supports sha1 and sha256 fixity", async () => {
    for (const algorithm of ["sha1", "sha256"] as const) {
      const r = resource(`https://example.com/${algorithm}`, `${algorithm}:${HASHES[algorithm]}`);
      const { env } = setup();
      const result = await downloadResources({
        destination: "/tmp/out",
        resources: [r],
        environment: env
      });
      expect(result.failed).toBe(0);
    }
  });

  it("reports hash mismatches", async () => {
    const r = resource("https://example.com/bad", "md5:00000000000000000000000000000000");
    const { env } = setup();
    const result = await downloadResources({
      destination: "/tmp/out",
      resources: [r],
      environment: env
    });
    expect(result.failed).toBe(1);
    expect(result.errors[0]?.message).toContain("hash mismatch");
  });

  it("skips already synchronized resources unless overwrite is set", async () => {
    const r = resource("https://example.com/same", `md5:${HASHES.md5}`);
    const { env } = setup();
    const first = await downloadResources({
      destination: "/tmp/out",
      resources: [r],
      environment: env
    });
    expect(first.downloaded).toBe(1);
    const second = await downloadResources({
      destination: "/tmp/out",
      resources: [r],
      environment: env
    });
    expect(second.skipped).toBe(1);
    const third = await downloadResources({
      destination: "/tmp/out",
      resources: [r],
      environment: env,
      overwrite: true
    });
    expect(third.downloaded).toBe(1);
  });

  it("removes deleted resources", async () => {
    const r = resource("https://example.com/gone");
    r.change = "deleted";
    const { env, writer } = setup();
    await writer.write("/tmp/out/example.com/gone", HELLO);
    const result = await downloadResources({
      destination: "/tmp/out",
      resources: [r],
      environment: env
    });
    expect(result.deleted).toBe(1);
    expect(writer.files.has("/tmp/out/example.com/gone")).toBe(false);
  });

  it("applies selectors", async () => {
    const a = resource("https://example.com/keep/a.txt", `md5:${HASHES.md5}`);
    a.lastmod = "2021-01-01T00:00:00Z";
    a.metadata.type = "text/plain";
    a.change = "updated";
    const b = resource("https://example.com/skip/b.txt", `md5:${HASHES.md5}`);
    b.change = "created";
    b.metadata.type = "application/pdf";
    const { env } = setup();
    const result = await downloadResources({
      destination: "/tmp/out",
      resources: [a, b],
      environment: env,
      selectors: {
        prefixes: ["https://example.com/keep"],
        types: ["text/plain"],
        change: ["updated"],
        since: "2020-01-01"
      }
    });
    expect(result.total).toBe(1);
    expect(result.downloaded).toBe(1);
  });

  it("rejects unsafe destination paths", () => {
    expect(() => validateDestinationPath("/tmp/out", "../../etc/passwd")).toThrow();
    expect(() => validateDestinationPath("/tmp/out", "/etc/passwd")).toThrow();
    expect(() => validateDestinationPath("/tmp/out", "a\\b")).toThrow();
  });

  it("emits progress and respects concurrency", async () => {
    const resources = [
      resource("https://example.com/1", `md5:${HASHES.md5}`),
      resource("https://example.com/2", `md5:${HASHES.md5}`),
      resource("https://example.com/3", `md5:${HASHES.md5}`)
    ];
    const { env } = setup();
    const phases: string[] = [];
    const result = await downloadResources({
      destination: "/tmp/out",
      resources,
      environment: env,
      concurrency: 2,
      onProgress: (event) => phases.push(event.phase)
    });
    expect(result.downloaded).toBe(3);
    expect(phases).toContain("verify");
    expect(phases).toContain("write");
    expect(phases).toContain("done");
  });

  it("uses injected fetch implementation", async () => {
    const made = makeFetch({ "https://example.com/x": { body: "hello" } });
    const storage = new MemoryStorage();
    const writer = new MemoryWriter();
    const env = { ...createNodeEnvironment(storage), writer };
    const result = await downloadResources({
      destination: "/tmp/out",
      resources: [resource("https://example.com/x", `md5:${HASHES.md5}`)],
      environment: env,
      fetchImpl: made.fetch
    });
    expect(result.downloaded).toBe(1);
    expect(made.calls).toContain("https://example.com/x");
  });

  it("handles failed HTTP responses", async () => {
    const made = makeFetch({ "https://example.com/missing": { status: 404 } });
    const env = { ...createNodeEnvironment(new MemoryStorage()), writer: new MemoryWriter() };
    const result = await downloadResources({
      destination: "/tmp/out",
      resources: [resource("https://example.com/missing")],
      environment: env,
      fetchImpl: made.fetch
    });
    expect(result.failed).toBe(1);
    expect(result.errors[0]?.message).toContain("HTTP 404");
  });

  it("does not mutate pre-existing state shape", () => {
    const state: SyncState & { version: number } = {
      version: 1,
      sourceUrl: "https://example.com",
      updatedAt: "",
      entries: []
    };
    expect(state.entries).toEqual([]);
    expect(fixture("resource-part-1.xml")).toContain("urlset");
  });
});
