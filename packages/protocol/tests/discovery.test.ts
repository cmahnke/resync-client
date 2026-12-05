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

  it("discovers capability lists via RFC 9264 Link Set documents", async () => {
    const routes = commonRoutes();
    routes[`${base}/`] = {
      body: fixture("discovery.html"),
      headers: { link: `<${base}/linkset.json>; rel="linkset"; type="application/linkset+json"`, "content-type": "text/html" }
    };
    routes[`${base}/linkset.json`] = {
      body: fixture("linkset.json"),
      headers: { "content-type": "application/linkset+json" }
    };
    const env = environment(routes);
    const result = await discover(`${base}/`, { environment: env, methods: ["linkset"] });
    const linksetCandidates = result.candidates.filter((c) => c.method === "linkset");
    expect(linksetCandidates.map((c) => c.url)).toContain(capabilityListUrl);
    expect(linksetCandidates.map((c) => c.url)).toContain(`${base}/dataset2/capabilitylist.xml`);
    expect(linksetCandidates.every((c) => c.kind === "capability-list")).toBe(true);
    expect(result.probesAttempted).toContain(`${base}/linkset.json`);
  });

  it("follows HTML <link rel=linkset> and application/linkset documents", async () => {
    const routes = commonRoutes();
    routes[`${base}/`] = {
      body: `<html><head><link rel="linkset" href="${base}/linkset.txt"></head><body></body></html>`,
      headers: { "content-type": "text/html" }
    };
    routes[`${base}/linkset.txt`] = {
      body: fixture("linkset-format.txt"),
      headers: { "content-type": "application/linkset" }
    };
    routes[`${base}/dataset1/changelist.xml`] = {
      body: fixture("change-list.xml"),
      headers: xmlHeaders
    };
    const env = environment(routes);
    const result = await discover(`${base}/`, { environment: env, methods: ["linkset"] });
    const urls = result.candidates.filter((c) => c.method === "linkset").map((c) => c.url);
    expect(urls).toContain(`${base}/dataset1/capabilitylist.xml`);
    expect(urls).toContain(`${base}/dataset1/changelist.xml`);
  });

  it("prefers the direct Link header over Link Set discovery for the same URL", async () => {
    const routes = commonRoutes();
    routes[`${base}/`] = {
      body: fixture("discovery.html"),
      headers: {
        link: `<${capabilityListUrl}>; rel="resourcesync", <${base}/linkset.json>; rel="linkset"; type="application/linkset+json"`,
        "content-type": "text/html"
      }
    };
    routes[`${base}/linkset.json`] = {
      body: fixture("linkset.json"),
      headers: { "content-type": "application/linkset+json" }
    };
    const env = environment(routes);
    const result = await discover(`${base}/`, { environment: env, methods: ["http-link-header", "linkset"] });
    const candidate = result.candidates.find((c) => c.url === capabilityListUrl);
    expect(candidate?.method).toBe("http-link-header");
    expect(new Set(result.candidates.map((c) => c.url)).size).toBe(result.candidates.length);
  });

  it("follows Link Set links advertised on probed documents", async () => {
    const routes: Record<string, { body: string; headers?: Record<string, string>; status?: number }> = {
      [`${base}/.well-known/resourcesync`]: {
        body: fixture("source-description.xml"),
        headers: { ...xmlHeaders, link: `<${base}/linkset.json>; rel="linkset"; type="application/linkset+json"` }
      },
      [`${base}/`]: { body: fixture("discovery.html"), headers: { "content-type": "text/html" } },
      [`${base}/linkset.json`]: { body: fixture("linkset.json"), headers: { "content-type": "application/linkset+json" } },
      [capabilityListUrl]: { body: fixture("capability-list.xml"), headers: xmlHeaders },
      [`${base}/dataset2/capabilitylist.xml`]: { body: fixture("capability-list.xml"), headers: xmlHeaders }
    };
    const result = await discover(`${base}/`, { environment: environment(routes), methods: ["well-known", "linkset"] });
    expect(result.probesAttempted).toContain(`${base}/linkset.json`);
    const dataset2 = result.candidates.find((c) => c.url === `${base}/dataset2/capabilitylist.xml`);
    expect(dataset2?.method).toBe("linkset");
    const capability = result.candidates.find((c) => c.url === capabilityListUrl);
    expect(capability?.provenance).toContain("Link Set (RFC 9264)");
  });

  it("records anchor and profile information in Link Set provenance", async () => {
    const routes = commonRoutes();
    routes[`${base}/`] = {
      body: fixture("discovery.html"),
      headers: {
        link: `<${base}/linkset-profile.json>; rel="linkset"; type="application/linkset+json"; profile="${base}/profiles/header"`,
        "content-type": "text/html"
      }
    };
    routes[`${base}/linkset-profile.json`] = {
      body: fixture("linkset-profile.json"),
      headers: { "content-type": "application/linkset+json" }
    };
    const result = await discover(`${base}/`, { environment: environment(routes), methods: ["linkset"] });
    const candidate = result.candidates.find((c) => c.url === capabilityListUrl);
    expect(candidate?.method).toBe("linkset");
    expect(candidate?.provenance).toContain("anchor=https://example.com/");
    expect(candidate?.provenance).toContain(`profile=${base}/profiles/header`);
    expect(candidate?.provenance).toContain("profile=https://example.com/profiles/resourcesync");
  });

  it("honors linksetStrictAnchors for third-party anchors", async () => {
    const buildRoutes = (): Record<string, { body: string; headers?: Record<string, string> }> => ({
      [`${base}/`]: {
        body: "<html><body>home</body></html>",
        headers: { "content-type": "text/html", link: `<${base}/linkset-strict.json>; rel="linkset"; type="application/linkset+json"` }
      },
      [`${base}/linkset-strict.json`]: {
        body: JSON.stringify({
          linkset: [
            { anchor: `${base}/`, resourcesync: [{ href: capabilityListUrl }] },
            { anchor: "https://third-party.example/", resourcelist: [{ href: `${base}/other/resourcelist.xml` }] },
            { resourcelist: [{ href: `${base}/anchorless/resourcelist.xml` }] }
          ]
        }),
        headers: { "content-type": "application/linkset+json" }
      },
      [capabilityListUrl]: { body: fixture("capability-list.xml"), headers: xmlHeaders },
      [`${base}/other/resourcelist.xml`]: { body: fixture("resource-list.xml"), headers: xmlHeaders },
      [`${base}/anchorless/resourcelist.xml`]: { body: fixture("resource-list.xml"), headers: xmlHeaders }
    });
    const permissive = await discover(`${base}/`, { environment: environment(buildRoutes()), methods: ["linkset"] });
    const permissiveUrls = permissive.candidates.filter((c) => c.method === "linkset").map((c) => c.url);
    expect(permissiveUrls).toContain(capabilityListUrl);
    expect(permissiveUrls).toContain(`${base}/other/resourcelist.xml`);
    expect(permissiveUrls).toContain(`${base}/anchorless/resourcelist.xml`);

    const strict = await discover(`${base}/`, {
      environment: environment(buildRoutes()),
      methods: ["linkset"],
      linksetStrictAnchors: true
    });
    const strictUrls = strict.candidates.filter((c) => c.method === "linkset").map((c) => c.url);
    expect(strictUrls).toContain(capabilityListUrl);
    expect(strictUrls).toContain(`${base}/anchorless/resourcelist.xml`);
    expect(strictUrls).not.toContain(`${base}/other/resourcelist.xml`);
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
