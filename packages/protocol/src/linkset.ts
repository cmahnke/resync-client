import { fetchText } from "./http.js";
import { parseLinkHeader, safeResolveUrl } from "./link-header.js";

export interface LinkSetLink {
  rel: string;
  href: string;
  anchor?: string;
  type?: string;
  title?: string;
  titleLang?: string;
}

export const RESOURCE_SYNC_LINKSET_RELS: ReadonlySet<string> = new Set([
  "resourcesync",
  "capabilitylist",
  "resourcelist",
  "changelist",
  "source-description"
]);

function percentDecodeToBytes(encoded: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i++) {
    if (encoded[i] === "%" && /^[0-9a-fA-F]{2}$/.test(encoded.slice(i + 1, i + 3))) {
      bytes.push(parseInt(encoded.slice(i + 1, i + 3), 16));
      i += 2;
      continue;
    }
    bytes.push(encoded.charCodeAt(i));
  }
  return Uint8Array.from(bytes);
}

export function decodeRfc8187Value(raw: string): { value: string; language?: string } | undefined {
  const first = raw.indexOf("'");
  const second = first === -1 ? -1 : raw.indexOf("'", first + 1);
  if (first < 1 || second === -1) return undefined;
  const charset = raw.slice(0, first);
  const language = raw.slice(first + 1, second);
  const encoded = raw.slice(second + 1);
  try {
    const value = new TextDecoder(charset).decode(percentDecodeToBytes(encoded));
    return { value, ...(language ? { language } : {}) };
  } catch {
    return undefined;
  }
}

export function parseLinkSetJson(text: string, baseUrl: string): LinkSetLink[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (typeof parsed !== "object" || parsed === null) return [];
  const linkset = (parsed as Record<string, unknown>)["linkset"];
  if (!Array.isArray(linkset)) return [];
  const links: LinkSetLink[] = [];
  for (const context of linkset) {
    if (typeof context !== "object" || context === null || Array.isArray(context)) continue;
    const anchorRaw = (context as Record<string, unknown>)["anchor"];
    const anchor = typeof anchorRaw === "string" && anchorRaw !== "" ? safeResolveUrl(anchorRaw, baseUrl) : undefined;
    for (const [rel, targets] of Object.entries(context as Record<string, unknown>)) {
      if (rel === "anchor") continue;
      if (!Array.isArray(targets)) continue;
      for (const target of targets) {
        if (typeof target !== "object" || target === null || Array.isArray(target)) continue;
        const href = (target as Record<string, unknown>)["href"];
        if (typeof href !== "string" || href === "") continue;
        const link: LinkSetLink = { rel, href: safeResolveUrl(href, baseUrl) };
        if (anchor !== undefined) link.anchor = anchor;
        const type = (target as Record<string, unknown>)["type"];
        if (typeof type === "string" && type !== "") link.type = type;
        const title = (target as Record<string, unknown>)["title"];
        if (typeof title === "string" && title !== "") link.title = title;
        const titleStar = (target as Record<string, unknown>)["title*"];
        if (link.title === undefined && Array.isArray(titleStar)) {
          const first = titleStar.find(
            (entry) => typeof entry === "object" && entry !== null && typeof (entry as Record<string, unknown>)["value"] === "string"
          ) as Record<string, unknown> | undefined;
          if (first) {
            link.title = first["value"] as string;
            const language = first["language"];
            if (typeof language === "string" && language !== "") link.titleLang = language;
          }
        }
        links.push(link);
      }
    }
  }
  return links;
}

export function parseLinkSetLinkFormat(text: string, baseUrl: string): LinkSetLink[] {
  return parseLinkHeader(text).flatMap((entry) => {
    const href = safeResolveUrl(entry.url, baseUrl);
    const anchorRaw = entry.params["anchor"];
    const anchor = anchorRaw ? safeResolveUrl(anchorRaw, baseUrl) : undefined;
    const rels = entry.rel ?? ["related"];
    return rels.map((rel) => {
      const link: LinkSetLink = { rel, href };
      if (anchor !== undefined) link.anchor = anchor;
      if (entry.type !== undefined) link.type = entry.type;
      if (entry.title !== undefined) link.title = entry.title;
      const titleStarRaw = entry.params["title*"];
      if (link.title === undefined && titleStarRaw) {
        const decoded = decodeRfc8187Value(titleStarRaw);
        if (decoded) {
          link.title = decoded.value;
          if (decoded.language) link.titleLang = decoded.language;
        }
      }
      return link;
    });
  });
}

export interface LinkSetFetchOptions {
  fetchImpl?: import("./types.js").FetchLike;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
}

const linkSetMediaType = (type: string | null): "json" | "format" | undefined => {
  const value = (type ?? "").toLowerCase();
  if (value.includes("application/linkset+json") || value.includes("application/json") || value.includes("+json")) return "json";
  if (value.includes("application/linkset")) return "format";
  return undefined;
};

export function parseLinkSetResponse(text: string, contentType: string | null, baseUrl: string): LinkSetLink[] {
  const mediaType = linkSetMediaType(contentType);
  if (mediaType === "json") {
    const links = parseLinkSetJson(text, baseUrl);
    if (links.length > 0) return links;
  }
  if (mediaType === "format") return parseLinkSetLinkFormat(text, baseUrl);
  if (text.trimStart().startsWith("{")) {
    const links = parseLinkSetJson(text, baseUrl);
    if (links.length > 0) return links;
  }
  return parseLinkSetLinkFormat(text, baseUrl);
}

async function fetchLinkSetDocument(
  url: string,
  options: LinkSetFetchOptions
): Promise<{ text: string; contentType: string | null; url: string; linkHeader: string | null }> {
  const fetched = await fetchText(url, {
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    maxBytes: options.maxBytes,
    signal: options.signal
  });
  return {
    text: fetched.text,
    contentType: fetched.headers.get("content-type"),
    url: fetched.url,
    linkHeader: fetched.headers.get("link")
  };
}

export async function loadLinkSet(url: string, options: LinkSetFetchOptions = {}): Promise<LinkSetLink[]> {
  const document = await fetchLinkSetDocument(url, options);
  const links = parseLinkSetResponse(document.text, document.contentType, document.url);
  if (links.length > 0) return links;
  const currentIsJson = linkSetMediaType(document.contentType) === "json";
  const alternates = parseLinkHeader(document.linkHeader).filter((entry) => {
    if (!entry.rel?.includes("alternate")) return false;
    const type = (entry.type ?? "").toLowerCase();
    if (!type.includes("application/linkset")) return false;
    return type.includes("+json") !== currentIsJson;
  });
  for (const alternate of alternates) {
    const alternateUrl = safeResolveUrl(alternate.url, document.url);
    if (alternateUrl === document.url) continue;
    try {
      const alt = await fetchLinkSetDocument(alternateUrl, options);
      const altLinks = parseLinkSetResponse(alt.text, alt.contentType, alt.url);
      if (altLinks.length > 0) return altLinks;
    } catch {
      continue;
    }
  }
  return links;
}
