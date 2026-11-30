import type { Capability, DiscoveryCandidate, DiscoveryMethod, DiscoveryOptions, DiscoveryResult, SitemapDocument } from "./types.js";
import { fetchText, isHttpUrl, normalizeUrl, safeParseUrl } from "./http.js";
import { resolveEnvironment, DEFAULT_MAX_BYTES, DEFAULT_TIMEOUT_MS } from "./environment.js";
import { findUpLink, parseSitemapDocument } from "./xml.js";
import { linkHeaderToLinks, safeResolveUrl } from "./link-header.js";
import { extractResourcesyncLinks } from "./spec-html.js";
import { getCapabilityList, getSourceDescription, parseDocumentEntries } from "./documents.js";

export const DEFAULT_HEURISTIC_PATHS = [
  "/.well-known/resourcesync",
  "/resourcesync",
  "/resourcesync.xml",
  "/.well-known/resourcesync.xml",
  "/capabilitylist.xml",
  "/rs/capabilitylist.xml",
  "/resourcelist.xml",
  "/rs/resourcelist.xml",
  "/sitemap.xml",
  "/sitemap_index.xml",
  "/rs/",
  "/metadata/",
  "/resourcesync/capabilitylist.xml",
  "/resourcesync/resourcelist.xml"
];

const METHOD_SCORES: Record<DiscoveryMethod, number> = {
  explicit: 100,
  "well-known": 95,
  "http-link-header": 88,
  "html-link": 85,
  "robots-txt": 80,
  "robots-sitemap": 75,
  "up-chain": 70,
  "source-description": 92,
  heuristic: 40
};

interface RawCandidate {
  url: string;
  method: DiscoveryMethod;
  provenance: string[];
}

function dedupeCandidates(raw: RawCandidate[]): RawCandidate[] {
  const seen = new Map<string, RawCandidate>();
  for (const candidate of raw) {
    const key = normalizeUrl(candidate.url);
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, { ...candidate, url: key });
      continue;
    }
    if (METHOD_SCORES[candidate.method] > METHOD_SCORES[existing.method]) {
      seen.set(key, {
        ...candidate,
        url: key,
        provenance: [...existing.provenance, ...candidate.provenance]
      });
    } else {
      existing.provenance.push(...candidate.provenance);
    }
  }
  return [...seen.values()];
}

function baseFor(inputUrl: string): string {
  const u = safeParseUrl(inputUrl);
  if (!u) return inputUrl.replace(/\/+$/, "");
  return u.toString();
}

function originFor(inputUrl: string): string | undefined {
  const u = safeParseUrl(inputUrl);
  return u ? `${u.protocol}//${u.host}` : undefined;
}

function kindFor(capability: Capability | undefined, doc: SitemapDocument): DiscoveryCandidate["kind"] {
  if (capability === "description") return "source-description";
  if (capability === "capabilitylist") return "capability-list";
  if (capability === "resourcelist") return "resource-list";
  if (capability === "changelist") return "change-list";
  if (doc.kind === "urlset" || doc.kind === "sitemapindex") return "unknown";
  return "unknown";
}

export function extractSitemapDirectives(text: string, baseUrl: string): string[] {
  return text
    .split(/Sitemap\s*:/i)
    .slice(1)
    .map((part) => part.trim().split(/\s+/)[0])
    .filter((value): value is string => !!value)
    .map((value) => normalizeUrl(value, baseUrl));
}

export async function discover(inputUrl: string, options: DiscoveryOptions = {}): Promise<DiscoveryResult> {
  const env = options.environment ?? resolveEnvironment();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const methods = options.methods ?? ["well-known", "http-link-header", "html-link", "robots-txt", "robots-sitemap", "heuristic"];
  const origin = originFor(inputUrl);
  const base = baseFor(inputUrl);
  const raw: RawCandidate[] = [];
  const probesAttempted: string[] = [];
  const errors: string[] = [];

  const probe = async (url: string, method: DiscoveryMethod, provenance: string[]): Promise<SitemapDocument | undefined> => {
    probesAttempted.push(url);
    try {
      const fetched = await fetchText(url, {
        fetchImpl: env.fetch,
        timeoutMs,
        maxBytes,
        signal: options.signal
      });
      const doc = parseSitemapDocument(fetched.text, fetched.url);
      raw.push({ url: fetched.url, method, provenance });
      if (doc.capability === "description") {
        for (const entry of parseDocumentEntries(doc, fetched.url)) {
          if (entry.metadata.capability === "capabilitylist") {
            raw.push({
              url: entry.uri,
              method: "source-description",
              provenance: [...provenance, "Source Description"]
            });
          }
        }
      }
      return doc;
    } catch (err) {
      errors.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  };

  if (methods.includes("well-known")) {
    const url = `${origin ?? base.replace(/\/+$/, "")}/.well-known/resourcesync`;
    await probe(url, "well-known", ["well-known URI"]);
  }

  if (methods.includes("http-link-header") || methods.includes("html-link")) {
    probesAttempted.push(base);
    try {
      const fetched = await fetchText(base, {
        fetchImpl: env.fetch,
        timeoutMs,
        maxBytes,
        signal: options.signal
      });
      const declared = methods.includes("http-link-header")
        ? linkHeaderToLinks(fetched.headers.get("link"), fetched.url)
            .filter((l) => l.rel === "resourcesync")
            .map((l) => l.href)
        : [];
      for (const href of declared) {
        raw.push({
          url: normalizeUrl(href, fetched.url),
          method: "http-link-header",
          provenance: ["HTTP Link header"]
        });
      }
      if (methods.includes("html-link")) {
        const htmlLinks = extractResourcesyncLinks(fetched.text, fetched.url);
        for (const href of htmlLinks) {
          raw.push({
            url: normalizeUrl(href, fetched.url),
            method: "html-link",
            provenance: ["HTML <link>"]
          });
        }
      }
    } catch (err) {
      errors.push(`${base}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (methods.includes("robots-txt") || methods.includes("robots-sitemap")) {
    const robotsUrl = `${origin ?? base.replace(/\/+$/, "")}/robots.txt`;
    probesAttempted.push(robotsUrl);
    try {
      const fetched = await fetchText(robotsUrl, {
        fetchImpl: env.fetch,
        timeoutMs,
        maxBytes,
        signal: options.signal
      });
      const sitemaps = extractSitemapDirectives(fetched.text, fetched.url);
      for (const sitemap of sitemaps) {
        raw.push({
          url: sitemap,
          method: "robots-sitemap",
          provenance: ["robots.txt Sitemap directive"]
        });
        if (methods.includes("robots-txt")) {
          try {
            const doc = await probe(sitemap, "robots-sitemap", ["robots.txt Sitemap directive"]);
            const up = doc ? findUpLink(doc) : undefined;
            if (up)
              raw.push({
                url: normalizeUrl(up, sitemap),
                method: "robots-txt",
                provenance: ["robots.txt", "up link"]
              });
          } catch {
            errors.push(`${sitemap}: failed to follow up link`);
          }
        }
      }
    } catch (err) {
      errors.push(`${robotsUrl}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (methods.includes("heuristic") && options.includeHeuristics !== false) {
    const paths = (options.probePaths ?? DEFAULT_HEURISTIC_PATHS).slice(0, options.maxProbes ?? DEFAULT_HEURISTIC_PATHS.length);
    for (const path of paths) {
      const url = `${origin ?? base.replace(/\/+$/, "")}${path.startsWith("/") ? path : `/${path}`}`;
      const doc = await probe(url, "heuristic", ["heuristic path"]);
      if (!doc) continue;
      const up = findUpLink(doc);
      if (up)
        raw.push({
          url: normalizeUrl(up, url),
          method: "up-chain",
          provenance: ["heuristic path", "up link"]
        });
    }
  }

  const unique = dedupeCandidates(raw);
  const classified: DiscoveryCandidate[] = [];
  for (const candidate of unique) {
    if (!isHttpUrl(candidate.url)) continue;
    try {
      const { doc, finalUrl } = await (async () => {
        const fetched = await fetchText(candidate.url, {
          fetchImpl: env.fetch,
          timeoutMs,
          maxBytes,
          signal: options.signal
        });
        return { doc: parseSitemapDocument(fetched.text, fetched.url), finalUrl: fetched.url };
      })();
      const capability = doc.capability;
      classified.push({
        url: finalUrl,
        kind: kindFor(capability, doc),
        ...(capability !== undefined ? { capability } : {}),
        method: candidate.method,
        score: METHOD_SCORES[candidate.method],
        provenance: candidate.provenance
      });
      const up = findUpLink(doc);
      if (up) {
        const upUrl = normalizeUrl(up, finalUrl);
        if (!unique.some((u) => normalizeUrl(u.url) === upUrl)) {
          classified.push({
            url: upUrl,
            kind: "capability-list",
            method: "up-chain",
            score: METHOD_SCORES["up-chain"],
            provenance: [...candidate.provenance, "up link"]
          });
        }
      }
    } catch (err) {
      errors.push(`${candidate.url}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const uniqueClassified = new Map<string, DiscoveryCandidate>();
  for (const candidate of classified) {
    const existing = uniqueClassified.get(candidate.url);
    if (!existing || candidate.score > existing.score) uniqueClassified.set(candidate.url, candidate);
  }
  const sorted = [...uniqueClassified.values()].sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
  return {
    inputUrl: base,
    ...(origin !== undefined ? { origin } : {}),
    candidates: sorted,
    sourceDescriptions: sorted.filter((c) => c.kind === "source-description"),
    capabilityLists: sorted.filter((c) => c.kind === "capability-list"),
    probesAttempted,
    errors
  };
}

export async function discoverFromSiteUrl(inputUrl: string, options: DiscoveryOptions = {}): Promise<DiscoveryResult> {
  const withScheme = /^https?:\/\//i.test(inputUrl) ? inputUrl : `https://${inputUrl}`;
  const url = safeParseUrl(withScheme);
  if (!url) return discover(inputUrl, options);
  const origin = `${url.protocol}//${url.host}`;
  const rootUrl = url.pathname === "/" ? url.toString() : origin + "/";
  return discover(rootUrl, options);
}

export async function fetchCapabilityListFor(
  candidate: DiscoveryCandidate,
  options: DiscoveryOptions = {}
): Promise<Awaited<ReturnType<typeof getCapabilityList>>> {
  const env = options.environment ?? resolveEnvironment();
  return getCapabilityList(candidate.url, {
    environment: env,
    timeoutMs: options.timeoutMs,
    maxBytes: options.maxBytes,
    signal: options.signal
  });
}

export async function fetchSourceDescriptionFor(
  candidate: DiscoveryCandidate,
  options: DiscoveryOptions = {}
): Promise<Awaited<ReturnType<typeof getSourceDescription>>> {
  const env = options.environment ?? resolveEnvironment();
  return getSourceDescription(candidate.url, {
    environment: env,
    timeoutMs: options.timeoutMs,
    maxBytes: options.maxBytes,
    signal: options.signal
  });
}

export function resolveCandidateUrl(href: string, base: string): string {
  return safeResolveUrl(href, base);
}
