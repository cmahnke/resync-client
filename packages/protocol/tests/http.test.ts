import { describe, expect, it } from "vitest";
import { FetchError } from "../src/errors.js";
import { fetchText, isHttpUrl, normalizeUrl } from "../src/http.js";
import { makeFetch } from "./helpers.js";

describe("HTTP helpers", () => {
  it("throws on non-2xx responses", async () => {
    const made = makeFetch({
      "https://example.com/x": { status: 500, statusText: "Server Error", body: "oops" }
    });
    await expect(fetchText("https://example.com/x", { fetchImpl: made.fetch })).rejects.toBeInstanceOf(FetchError);
  });

  it("reports truncated documents", async () => {
    const made = makeFetch({ "https://example.com/x": { body: "abcdefghij" } });
    const result = await fetchText("https://example.com/x", { fetchImpl: made.fetch, maxBytes: 4 });
    expect(result.truncated).toBe(true);
    expect(result.text).toBe("abcd");
  });

  it("validates and normalizes URLs", () => {
    expect(isHttpUrl("https://example.com/a")).toBe(true);
    expect(isHttpUrl("file:///etc/passwd")).toBe(false);
    expect(normalizeUrl("../a", "https://example.com/dir/x")).toBe("https://example.com/a");
  });
});
