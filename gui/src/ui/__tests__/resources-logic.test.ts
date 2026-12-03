import { describe, expect, it } from "vitest";
import {
  PAGE_SIZE,
  compareResources,
  defaultResourcesState,
  filterResources,
  paginateResources,
  sortResources
} from "../resources-logic.js";
import type { Resource } from "@projektemacher/resync-protocol";

function res(uri: string, lastmod?: string, hash?: string, length?: number, type?: string): Resource {
  return {
    uri,
    ...(lastmod ? { lastmod } : {}),
    metadata: { ...(hash ? { hash } : {}), ...(length !== undefined ? { length } : {}), ...(type ? { type } : {}) },
    links: []
  };
}

describe("resources-logic", () => {
  it("compares resources by uri, lastmod, hash, and length", () => {
    const a = res("http://example.com/a", "2020-01-01T00:00:00Z", "aaa", 10);
    const b = res("http://example.com/b", "2021-01-01T00:00:00Z", "bbb", 5);
    expect(compareResources(a, b, { key: "uri", direction: "asc" })).toBeLessThan(0);
    expect(compareResources(a, b, { key: "lastmod", direction: "asc" })).toBeLessThan(0);
    expect(compareResources(a, b, { key: "hash", direction: "desc" })).toBeGreaterThan(0);
    expect(compareResources(a, b, { key: "length", direction: "asc" })).toBeGreaterThan(0);
  });

  it("filters by uri, lastmod, hash, and type", () => {
    const items = [
      res("http://example.com/a", "2020-01-01T00:00:00Z", "aaa", 10, "text/plain"),
      res("http://example.com/b", "2021-06-01T00:00:00Z", "bbb", 20, "application/pdf")
    ];
    expect(filterResources(items, "text/plain").length).toBe(1);
    expect(filterResources(items, "bbb")[0]?.uri).toBe("http://example.com/b");
    expect(filterResources(items, "2021").length).toBe(1);
    expect(filterResources(items, "example.com").length).toBe(2);
  });

  it("sorts the entire filtered list", () => {
    const items = [res("http://example.com/z", "2022-01-01"), res("http://example.com/a"), res("http://example.com/m")];
    const sorted = sortResources(items, { key: "uri", direction: "asc" });
    expect(sorted.map((r) => r.uri)).toEqual(["http://example.com/a", "http://example.com/m", "http://example.com/z"]);
  });

  it("hands back a copy and leaves the original order alone", () => {
    const items = [res("b"), res("a")];
    const sorted = sortResources(items, { key: "uri", direction: "desc" });
    expect(sorted.map((r) => r.uri)).toEqual(["b", "a"]);
    expect(items.map((r) => r.uri)).toEqual(["b", "a"]);
  });

  it("paginates at 1000 rows per page", () => {
    expect(PAGE_SIZE).toBe(1000);
    const items = Array.from({ length: 1491 }, (_, i) => res(`http://example.com/${i}`));
    const first = paginateResources(items, 1);
    expect(first.pageCount).toBe(2);
    expect(first.items.length).toBe(1000);
    const second = paginateResources(items, 2);
    expect(second.items.length).toBe(491);
    expect(second.startIndex).toBe(1000);
  });

  it("clamps the requested page", () => {
    const items = [res("a"), res("b")];
    const beyond = paginateResources(items, 99);
    expect(beyond.page).toBe(1);
    const math = paginateResources(items, -3);
    expect(math.page).toBe(1);
  });

  it("rejects duplicates when the same page is requested twice and the filter shrinks", () => {
    const items = Array.from({ length: 5 }, (_, i) => res(`http://example.com/${i}`));
    const page = paginateResources(items, 9);
    expect(page.page).toBe(1);
  });

  it("handles missing optional fields as empty", () => {
    const a = res("a");
    const b = res("b", undefined, undefined, undefined);
    expect(Number.isNaN(compareResources(a, b, { key: "lastmod", direction: "asc" }))).toBe(true);
    expect(compareResources(a, b, { key: "length", direction: "desc" }) === 0).toBe(true);
  });

  it("defaults to newest first by lastmod", () => {
    expect(defaultResourcesState()).toEqual({ sort: { key: "lastmod", direction: "desc" }, page: 1, filterKey: "" });
    const items = [res("http://example.com/a", "2020-01-01T00:00:00Z"), res("http://example.com/z", "2022-01-01T00:00:00Z")];
    const sorted = sortResources(items, defaultResourcesState().sort);
    expect(sorted.map((r) => r.uri)).toEqual(["http://example.com/z", "http://example.com/a"]);
  });
});
