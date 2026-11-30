import { describe, expect, it } from "vitest";
import { discover, discoverFromSiteUrl, DEFAULT_HEURISTIC_PATHS, extractSitemapDirectives } from "../src/discovery.js";
import { createNodeEnvironment, MemoryStorage } from "../src/environment.js";
import { fixture, makeFetch } from "./helpers.js";

const base = "https://example.com";
const capabilityListUrl = `${base}/dataset1/capabilitylist.xml`;
const xmlHeaders = { "content-type": "application/xml" };

function environment(routes: Record<string, { body?: string; status?: number; headers?: Record<string, string> }>) {
  const made = makeFetch(routes);
  return { ...createNodeEnvironment(new MemoryStorage()), fetch: made.fetch };
}

function commonRoutes(): Record<string, { body: string; headers?: Record<string, string>; status?: number }> {
  return {
    [`${base}/.well-known/resourcesync`]: {
      body: fixture("source-description.xml"),
      headers: xmlHeaders
    },
    [`${base}/robots.txt`]: { body: fixture("robots.txt") },
    [`${base}/sitemap.xml`]: { body: fixture("resource-list.xml"), headers: xmlHeaders },
    [`${base}/`]: {
      body: fixture("discovery.html"),
      headers: { link: `<${capabilityListUrl}>; rel="resourcesync"`, "content-type": "text/html" }
    },
    [capabilityListUrl]: { body: fixture("capability-list.xml"), headers: xmlHeaders },
    [`${base}/dataset2/capabilitylist.xml`]: {
      body: fixture("capability-list.xml"),
      headers: xmlHeaders
    },
    [`${base}/resourcesync_description.xml`]: {
      body: fixture("source-description.xml"),
      headers: xmlHeaders
    }
  };
}

describe("ResourceSync discovery", () => {
  it("finds the well-known source description", async () => {
    const env = environment(commonRoutes());
    const result = await discover(`${base}/`, { environment: env });
    expect(result.sourceDescriptions.length).toBeGreaterThan(0);
    expect(result.sourceDescriptions[0]?.method).toBe("well-known");
    expect(result.inputUrl).toBe(`${base}/`);
    expect(result.origin).toBe(base);
  });

  it("finds capability lists from HTTP Link headers and HTML links", async () => {
    const env = environment(commonRoutes());
    const result = await discover(`${base}/`, {
      environment: env,
      methods: ["http-link-header", "html-link"]
    });
    const methods = result.capabilityLists.map((c) => c.method);
    expect(methods).toContain("http-link-header");
    expect(methods).toContain("html-link");
  });

  it("follows robots.txt Sitemap directives and up links", async () => {
    const routes = commonRoutes();
    routes[`${base}/dataset1/resourcelist.xml`] = {
      body: fixture("resource-list.xml"),
      headers: xmlHeaders
    };
    routes[`${base}/dataset1/capabilitylist.xml`] = {
      body: fixture("capability-list.xml"),
      headers: xmlHeaders
    };
    const env = environment(routes);
    const result = await discover(`${base}/`, {
      environment: env,
      methods: ["robots-txt", "robots-sitemap"]
    });
    expect(result.candidates.some((c) => c.method === "robots-sitemap")).toBe(true);
    expect(result.candidates.some((c) => c.url.includes("resourcelist.xml"))).toBe(true);
  });

  it("probes heuristic paths and validates them", async () => {
    const routes: Record<string, { body: string; headers?: Record<string, string>; status?: number }> = {};
    routes[`${base}/capabilitylist.xml`] = {
      body: fixture("capability-list.xml"),
      headers: xmlHeaders
    };
    routes[`${base}/not-resourcesync`] = { body: "<html><body>not resourcesync</body></html>" };
    const env = environment(routes);
    const result = await discover(`${base}/`, {
      environment: env,
      methods: ["heuristic"],
      probePaths: ["/capabilitylist.xml", "/not-resourcesync"]
    });
    expect(result.candidates.some((c) => c.method === "heuristic" && c.kind === "capability-list")).toBe(true);
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.probesAttempted).toContain(`${base}/capabilitylist.xml`);
    expect(DEFAULT_HEURISTIC_PATHS).toContain("/.well-known/resourcesync");
  });

  it("deduplicates candidates and ranks well-known first", async () => {
    const env = environment(commonRoutes());
    const result = await discover(`${base}/`, { environment: env });
    const urls = result.candidates.map((c) => c.url);
    expect(new Set(urls).size).toBe(urls.length);
    const scores = result.candidates.map((c) => c.score);
    expect([...scores].sort((a, b) => b - a)).toEqual(scores);
  });

  it("splits concatenated Sitemap directives on one robots.txt line", () => {
    const text = "Sitemap: https://example.com/sitemap.xmlSitemap: https://example.com/resourcelist.xml\n";
    expect(extractSitemapDirectives(text, "https://example.com/")).toEqual([
      "https://example.com/sitemap.xml",
      "https://example.com/resourcelist.xml"
    ]);
  });

  it("adds capability lists declared by the well-known source description", async () => {
    const httpBase = "http://example.com";
    const env = environment({
      [`${httpBase}/.well-known/resourcesync`]: {
        body: fixture("source-description.xml"),
        headers: xmlHeaders
      },
      [`${httpBase}/dataset1/capabilitylist.xml`]: {
        body: fixture("capability-list.xml"),
        headers: xmlHeaders
      }
    });
    const result = await discover(`${httpBase}/`, {
      environment: env,
      methods: ["well-known"]
    });
    expect(result.capabilityLists.map((c) => c.method)).toContain("source-description");
    expect(result.capabilityLists[0]?.url).toBe(`${httpBase}/dataset1/capabilitylist.xml`);
  });

  it("continues when individual probes fail", async () => {
    const env = environment({
      [`${base}/.well-known/resourcesync`]: { status: 500, body: "error" }
    });
    const result = await discover(`${base}/`, {
      environment: env,
      methods: ["well-known", "html-link"]
    });
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.candidates).toEqual([]);
  });

  it("accepts a site URL without scheme", async () => {
    const env = environment(commonRoutes());
    const result = await discoverFromSiteUrl("example.com", { environment: env });
    expect(result.inputUrl).toBe(`${base}/`);
  });
});
