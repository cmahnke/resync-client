import type {
  Capability,
  CapabilityEntry,
  DiscoveryCandidate,
  DiscoveryMethod,
  DiscoveryOptions,
  DiscoveryResult,
  ResourceSet,
  SitemapDocument
} from "./types.js";
import { fetchText, isHttpUrl, normalizeUrl, safeParseUrl, type FetchedText } from "./http.js";
import { resolveEnvironment, DEFAULT_MAX_BYTES, DEFAULT_TIMEOUT_MS } from "./environment.js";
import { findDescribedByLink, findUpLink, parseSitemapDocument } from "./xml.js";
import { linkHeaderToLinks, safeResolveUrl } from "./link-header.js";
import { extractLinksetLinks, extractResourcesyncLinks } from "./spec-html.js";
import { loadLinkSet, RESOURCE_SYNC_LINKSET_RELS } from "./linkset.js";
import { buildResourceSets, getCapabilityList, getSourceDescription, parseDocumentEntries } from "./documents.js";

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
  linkset: 87,
  "html-link": 85,
  "robots-txt": 80,
  "robots-sitemap": 75,
  "up-chain": 70,
  "source-description": 92,
  heuristic: 40
};

export const DISCOVERY_METHODS: DiscoveryMethod[] = [
  "well-known",
  "http-link-header",
  "html-link",
  "linkset",
  "robots-txt",
  "robots-sitemap",
  "up-chain",
  "source-description",
  "heuristic",
  "explicit"
];

export const DEFAULT_DISCOVERY_METHODS: DiscoveryMethod[] = [
  "well-known",
  "http-link-header",
  "html-link",
  "linkset",
  "robots-txt",
  "robots-sitemap",
  "heuristic"
];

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
  const methods = options.methods ?? DEFAULT_DISCOVERY_METHODS;
  const origin = originFor(inputUrl);
  const base = baseFor(inputUrl);
  const raw: RawCandidate[] = [];
  const probesAttempted: string[] = [];
  const errors: string[] = [];
  const followedLinkSets = new Set<string>();

  const probe = async (url: string, method: DiscoveryMethod, provenance: string[]): Promise<SitemapDocument | undefined> => {
    probesAttempted.push(url);
    options.onProbe?.({ url, method, status: "success" });
    try {
      const fetched = await fetchText(url, {
        fetchImpl: env.fetch,
        timeoutMs,
        maxBytes,
        signal: options.signal
      });
      const doc = parseSitemapDocument(fetched.text, fetched.url);
      raw.push({ url: fetched.url, method, provenance });
      options.onProbe?.({ url: fetched.url, method, status: "success", kind: kindFor(doc.capability, doc), capability: doc.capability });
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
      if (methods.includes("linkset")) await followLinkSetsFromResponse(fetched, provenance);
      return doc;
    } catch (err) {
      errors.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      options.onProbe?.({ url, method, status: "error" });
      return undefined;
    }
  };

  async function followLinkSet(
    linksetUrl: string,
    contextUrl: string,
    headerProfile: string | undefined,
    provenanceBase: string[]
  ): Promise<void> {
    const key = normalizeUrl(linksetUrl);
    if (followedLinkSets.has(key)) return;
    followedLinkSets.add(key);
    probesAttempted.push(linksetUrl);
    options.onProbe?.({ url: linksetUrl, method: "linkset", status: "success" });
    try {
      const links = await loadLinkSet(linksetUrl, { fetchImpl: env.fetch, timeoutMs, maxBytes, signal: options.signal });
      const profiles = [headerProfile, ...links.filter((l) => l.rel === "profile").map((l) => l.href)]
        .filter((profile): profile is string => !!profile)
        .map((profile) => `profile=${normalizeUrl(profile, linksetUrl)}`);
      for (const link of links) {
        if (!RESOURCE_SYNC_LINKSET_RELS.has(link.rel) || !isHttpUrl(link.href)) continue;
        if (options.linksetStrictAnchors && link.anchor !== undefined && normalizeUrl(link.anchor) !== normalizeUrl(contextUrl)) {
          continue;
        }
        const target = normalizeUrl(link.href);
        const provenance = [...provenanceBase, "Link Set (RFC 9264)", `rel=${link.rel}`];
        if (link.anchor !== undefined) provenance.push(`anchor=${link.anchor}`);
        provenance.push(...profiles);
        raw.push({ url: target, method: "linkset", provenance });
        options.onProbe?.({ url: target, method: "linkset", status: "success", kind: "capability-list" });
      }
    } catch (err) {
      errors.push(`${linksetUrl}: ${err instanceof Error ? err.message : String(err)}`);
      options.onProbe?.({ url: linksetUrl, method: "linkset", status: "error" });
    }
  }

  async function followLinkSetsFromResponse(fetched: FetchedText, provenanceBase: string[]): Promise<void> {
    const headerProvenance = ["HTTP Link header", ...provenanceBase];
    for (const link of linkHeaderToLinks(fetched.headers.get("link"), fetched.url)) {
      if (link.rel === "linkset") await followLinkSet(link.href, fetched.url, link.raw?.["profile"], headerProvenance);
    }
    const contentType = (fetched.headers.get("content-type") ?? "").toLowerCase();
    const looksHtml = contentType.includes("html") || /^\s*<(?:!doctype\s+html|html[\s>])/i.test(fetched.text);
    if (!looksHtml) return;
    const htmlProvenance = ["HTML <link>", ...provenanceBase];
    for (const href of extractLinksetLinks(fetched.text, fetched.url)) {
      await followLinkSet(href, fetched.url, undefined, htmlProvenance);
    }
  }

  const hasSourceAndCapabilityList = (): boolean => {
    const deduped = dedupeCandidates([...raw]);
    const hasSource = deduped.some((candidate) => candidate.method === "well-known" || candidate.method === "source-description");
    const hasCapability = deduped.some((candidate) => candidate.url.includes("capabilitylist"));
    return hasSource && hasCapability;
  };

  if (methods.includes("well-known")) {
    const url = `${origin ?? base.replace(/\/+$/, "")}/.well-known/resourcesync`;
    await probe(url, "well-known", ["well-known URI"]);
    if (
      hasSourceAndCapabilityList() &&
      !methods.includes("http-link-header") &&
      !methods.includes("html-link") &&
      !methods.includes("linkset")
    ) {
      return finalize();
    }
  }

  if (methods.includes("http-link-header") || methods.includes("html-link") || methods.includes("linkset")) {
    probesAttempted.push(base);
    options.onProbe?.({ url: base, method: methods.includes("html-link") ? "html-link" : "http-link-header", status: "success" });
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
        options.onProbe?.({ url: normalizeUrl(href, fetched.url), method: "http-link-header", status: "success", kind: "capability-list" });
      }
      if (methods.includes("html-link")) {
        const htmlLinks = extractResourcesyncLinks(fetched.text, fetched.url);
        for (const href of htmlLinks) {
          raw.push({
            url: normalizeUrl(href, fetched.url),
            method: "html-link",
            provenance: ["HTML <link>"]
          });
          options.onProbe?.({ url: normalizeUrl(href, fetched.url), method: "html-link", status: "success", kind: "capability-list" });
        }
      }
      if (methods.includes("linkset")) await followLinkSetsFromResponse(fetched, []);
    } catch (err) {
      errors.push(`${base}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (methods.includes("robots-txt") || methods.includes("robots-sitemap")) {
    const robotsUrl = `${origin ?? base.replace(/\/+$/, "")}/robots.txt`;
    probesAttempted.push(robotsUrl);
    options.onProbe?.({ url: robotsUrl, method: "robots-txt", status: "success" });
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
        options.onProbe?.({ url: sitemap, method: "robots-sitemap", status: "success" });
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
            if (up) options.onProbe?.({ url: normalizeUrl(up, sitemap), method: "robots-txt", status: "success", kind: "capability-list" });
          } catch {
            errors.push(`${sitemap}: failed to follow up link`);
          }
        }
      }
    } catch (err) {
      errors.push(`${robotsUrl}: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (hasSourceAndCapabilityList()) return finalize();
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

  async function finalize(): Promise<DiscoveryResult> {
    const unique = dedupeCandidates(raw);
    const classified: DiscoveryCandidate[] = [];
    for (const candidate of unique) {
      if (!isHttpUrl(candidate.url)) {
        options.onProbe?.({ url: candidate.url, method: candidate.method, status: "error" });
        continue;
      }
      options.onProbe?.({ url: candidate.url, method: candidate.method, status: "success" });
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
    const capabilityLists = sorted.filter((c) => c.kind === "capability-list");
    const sets = await buildResourceSetsForCandidates(capabilityLists, env, { timeoutMs, maxBytes, signal: options.signal });
    return {
      inputUrl: base,
      ...(origin !== undefined ? { origin } : {}),
      candidates: sorted,
      sourceDescriptions: sorted.filter((c) => c.kind === "source-description"),
      capabilityLists,
      sets,
      probesAttempted,
      errors
    };
  }

  return finalize();
}

async function buildResourceSetsForCandidates(
  capabilityLists: DiscoveryCandidate[],
  env: { fetch: import("./types.js").FetchLike },
  opts: { timeoutMs: number; maxBytes: number; signal?: AbortSignal }
): Promise<ResourceSet[]> {
  const inputs: Array<{ uri: string; capabilities: CapabilityEntry[]; describedBy?: string; up?: string; title?: string }> = [];
  for (const candidate of capabilityLists) {
    try {
      const fetched = await fetchText(candidate.url, {
        fetchImpl: env.fetch,
        timeoutMs: opts.timeoutMs,
        maxBytes: opts.maxBytes,
        ...(opts.signal ? { signal: opts.signal } : {})
      });
      const doc = parseSitemapDocument(fetched.text, fetched.url);
      const entries: CapabilityEntry[] = parseDocumentEntries(doc, fetched.url).map((entry) => ({
        capability: entry.metadata.capability ?? "unknown",
        uri: entry.uri,
        metadata: entry.metadata,
        links: []
      }));
      const describedBy = findDescribedByLink(doc);
      const up = findUpLink(doc);
      inputs.push({
        uri: fetched.url,
        capabilities: entries,
        ...(describedBy !== undefined ? { describedBy } : {}),
        ...(up !== undefined ? { up } : {}),
        ...(doc.title !== undefined ? { title: doc.title } : {})
      });
    } catch {
      inputs.push({ uri: candidate.url, capabilities: [] });
    }
  }
  return buildResourceSets(inputs, "capability-list");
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
