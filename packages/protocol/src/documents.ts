import type {
  CapabilityEntry,
  CapabilityList,
  ChangeList,
  DocumentMetadata,
  FetchLike,
  Resource,
  ResourceList,
  ResourceSet,
  SitemapDocument,
  SourceDescription
} from "./types.js";
import { fetchText, normalizeUrl, safeParseUrl } from "./http.js";
import {
  findDescribedByLink,
  findTitle,
  findUpLink,
  parseMetadata,
  parseResourcesFromObject,
  parseSitemapDocument,
  parseSitemapIndexLocsFromObject,
  titleFromMetadata,
  type XmlObject
} from "./xml.js";
import { DEFAULT_MAX_BYTES, DEFAULT_TIMEOUT_MS, resolveEnvironment } from "./environment.js";

export interface DocumentOptions {
  environment?: ReturnType<typeof resolveEnvironment>;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxBytes?: number;
  maxParts?: number;
  signal?: AbortSignal;
}

export interface DocumentEntry {
  uri: string;
  metadata: DocumentMetadata;
  title?: string;
}

export function parseDocumentEntries(doc: SitemapDocument, baseUrl: string): DocumentEntry[] {
  const rawEntries =
    doc.kind === "urlset"
      ? Array.isArray((doc.raw as Record<string, unknown>)?.["url"])
        ? ((doc.raw as Record<string, unknown>)["url"] as unknown[])
        : []
      : [];
  const out: DocumentEntry[] = [];
  for (const entry of rawEntries) {
    if (typeof entry !== "object" || entry === null) continue;
    const obj = entry as Record<string, unknown>;
    const loc = obj["loc"];
    let uri = typeof loc === "string" ? loc : loc && typeof loc === "object" ? String((loc as Record<string, unknown>)["#text"] ?? "") : "";
    if (!uri) continue;
    uri = normalizeUrl(uri, baseUrl);
    const mdCandidate = Object.entries(obj).find(([k]) => k === "rs:md" || k === "md")?.[1];
    const firstMd = Array.isArray(mdCandidate) ? mdCandidate[0] : mdCandidate;
    const metadata = parseMetadata(firstMd);
    const title = findTitle(obj) ?? titleFromMetadata(firstMd);
    out.push({ uri, metadata, ...(title !== undefined ? { title } : {}) });
  }
  return out;
}

async function loadDoc(url: string, options: DocumentOptions): Promise<{ doc: SitemapDocument; finalUrl: string }> {
  const env = options.environment ?? resolveEnvironment();
  const fetched = await fetchText(url, {
    fetchImpl: options.fetchImpl ?? env.fetch,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
    ...(options.signal ? { signal: options.signal } : {})
  });
  return { doc: parseSitemapDocument(fetched.text, fetched.url), finalUrl: fetched.url };
}

function toCapabilityEntry(entry: DocumentEntry): CapabilityEntry {
  const capability = entry.metadata.capability ?? "unknown";
  return { capability, uri: entry.uri, metadata: entry.metadata, links: [], ...(entry.title !== undefined ? { title: entry.title } : {}) };
}

export async function getSourceDescription(url: string, options: DocumentOptions = {}): Promise<SourceDescription> {
  const { doc, finalUrl } = await loadDoc(url, options);
  const capabilityLists = parseDocumentEntries(doc, finalUrl)
    .filter((e) => e.metadata.capability === "capabilitylist")
    .map(toCapabilityEntry);
  const desc: SourceDescription = {
    document: doc,
    uri: finalUrl,
    capabilityLists,
    raw: doc.raw
  };
  const up = findUpLink(doc);
  const describedBy = findDescribedByLink(doc);
  if (up !== undefined) desc.up = up;
  if (describedBy !== undefined) desc.describedBy = describedBy;
  return desc;
}

export async function getCapabilityList(url: string, options: DocumentOptions = {}): Promise<CapabilityList> {
  const { doc, finalUrl } = await loadDoc(url, options);
  const capabilities = parseDocumentEntries(doc, finalUrl).map(toCapabilityEntry);
  const list: CapabilityList = { document: doc, capabilities, raw: doc.raw };
  const up = findUpLink(doc);
  const describedBy = findDescribedByLink(doc);
  if (up !== undefined) list.up = up;
  if (describedBy !== undefined) list.describedBy = describedBy;
  return list;
}

async function collectParts(
  url: string,
  options: DocumentOptions
): Promise<{ parts: string[]; firstDoc: SitemapDocument; truncated: boolean }> {
  const maxParts = Math.max(1, options.maxParts ?? 100);
  const { doc, finalUrl } = await loadDoc(url, options);
  if (doc.kind === "urlset") return { parts: [finalUrl], firstDoc: doc, truncated: false };
  const locs = parseSitemapIndexLocsFromObject(doc.raw as XmlObject, finalUrl);
  const parts = locs.slice(0, maxParts);
  return { parts, firstDoc: doc, truncated: locs.length > parts.length };
}

function labelFor(uri: string): string {
  try {
    const url = new URL(uri);
    const segments = url.pathname.split("/").filter(Boolean);
    return segments[segments.length - 1] ?? url.hostname;
  } catch {
    return uri;
  }
}

export function buildResourceSets(
  capabilityLists: Array<{ uri: string; capabilities: CapabilityEntry[]; describedBy?: string; up?: string; title?: string }>,
  source: ResourceSet["source"] = "capability-list"
): ResourceSet[] {
  return capabilityLists.map((entry) => ({
    uri: entry.uri,
    ...(entry.title !== undefined ? { title: entry.title, label: entry.title } : { label: labelFor(entry.uri) }),
    capabilities: entry.capabilities,
    ...(entry.describedBy !== undefined ? { describedBy: entry.describedBy } : {}),
    ...(entry.up !== undefined ? { up: entry.up } : {}),
    source
  }));
}

export async function getResourceList(url: string, options: DocumentOptions = {}): Promise<ResourceList> {
  const collected = await collectParts(url, options);
  const resources: Resource[] = [];
  for (const part of collected.parts) {
    const { doc, finalUrl } = await loadDoc(part, options);
    resources.push(...parseResourcesFromObject(doc.raw as XmlObject, finalUrl));
  }
  return {
    document: collected.firstDoc,
    resources,
    parts: collected.parts,
    truncated: collected.truncated
  };
}

export async function getChangeList(url: string, options: DocumentOptions = {}): Promise<ChangeList> {
  const collected = await collectParts(url, options);
  const changes: Resource[] = [];
  for (const part of collected.parts) {
    const { doc, finalUrl } = await loadDoc(part, options);
    changes.push(...parseResourcesFromObject(doc.raw as XmlObject, finalUrl));
  }
  const doc = collected.firstDoc;
  const list: ChangeList = {
    document: doc,
    changes,
    parts: collected.parts,
    truncated: collected.truncated
  };
  if (doc.from !== undefined) list.from = doc.from;
  if (doc.until !== undefined) list.until = doc.until;
  return list;
}

export function isResourceSyncUrl(url: string): boolean {
  const u = safeParseUrl(url);
  return !!u && (u.protocol === "http:" || u.protocol === "https:");
}
