import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { ChangeType, DocumentMetadata, Link, Resource, SitemapDocument } from "./types.js";
import { XmlParseError } from "./errors.js";
import { safeResolveUrl } from "./link-header.js";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: false,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
  isArray: (name: string) => name === "url" || name === "sitemap" || name === "rs:ln" || name === "rs:md" || name === "ln" || name === "md"
});

export type XmlObject = Record<string, unknown>;

function isObject(value: unknown): value is XmlObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function localName(key: string): string {
  const i = key.indexOf(":");
  return i === -1 ? key : key.slice(i + 1);
}

function attrs(obj: unknown): Record<string, string> {
  if (!isObject(obj)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (!key.startsWith("@_")) continue;
    let name = key.slice(2);
    if (name.startsWith("rs:")) name = name.slice(3);
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") out[name] = String(value);
  }
  return out;
}

function childByLocalName(obj: unknown, name: string): unknown[] {
  if (!isObject(obj)) return [];
  const found: unknown[] = [];
  for (const [key, value] of Object.entries(obj)) {
    if (key.startsWith("@_") || key === "?xml") continue;
    if (localName(key) === name) found.push(...asArray(value));
  }
  return found;
}

function textValue(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (isObject(value)) {
    for (const [key, inner] of Object.entries(value)) {
      if (key === "#text") return typeof inner === "string" ? inner : String(inner);
    }
  }
  return undefined;
}

function numberValue(value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function parseMetadata(obj: unknown): DocumentMetadata {
  const a = attrs(obj);
  const meta: DocumentMetadata = { raw: a };
  const capability = a["capability"];
  if (capability !== undefined) meta.capability = capability;
  for (const key of ["at", "completed", "from", "until", "hash", "type", "change", "datetime", "path", "encoding"] as const) {
    const value = a[key];
    if (value !== undefined) {
      if (key === "change") meta.change = value as ChangeType;
      else if (key === "hash") meta.hash = value;
      else meta[key] = value;
    }
  }
  for (const key of ["length", "priority"] as const) {
    const n = numberValue(a[key]);
    if (n !== undefined) meta[key] = n;
  }
  const hashes: Record<string, string> = {};
  for (const [key, value] of Object.entries(a)) {
    if (key.startsWith("hash:")) hashes[key.slice(5)] = value;
    if (key.startsWith("hashes:")) hashes[key.slice(7)] = value;
  }
  if (Object.keys(hashes).length > 0) meta.hashes = hashes;
  return meta;
}

export function parseLinks(obj: unknown, baseUrl?: string): Link[] {
  const links: Link[] = [];
  for (const ln of childByLocalName(obj, "ln")) {
    const a = attrs(ln);
    const href = a["href"];
    if (!href) continue;
    const rel = a["rel"] ?? "related";
    const link: Link = { rel, href: baseUrl ? safeResolveUrl(href, baseUrl) : href, raw: a };
    for (const key of ["type", "lastmod", "at", "hash", "path", "change", "encoding"] as const) {
      const value = a[key];
      if (value === undefined) continue;
      if (key === "change") link.change = value as ChangeType;
      else if (key === "lastmod" || key === "at" || key === "hash" || key === "path" || key === "type" || key === "encoding")
        link[key] = value;
    }
    const length = numberValue(a["length"]);
    if (length !== undefined) link.length = length;
    const priority = numberValue(a["priority"]);
    if (priority !== undefined) link.priority = priority;
    links.push(link);
  }
  return links;
}

function parseRoot(text: string, sourceUrl?: string): { kind: "urlset" | "sitemapindex"; root: XmlObject } {
  const validation = XMLValidator.validate(text);
  if (validation !== true) throw new XmlParseError(`invalid XML in ${sourceUrl ?? "document"}: ${validation.err.msg}`, sourceUrl);
  let parsed: unknown;
  try {
    parsed = parser.parse(text);
  } catch (err) {
    throw new XmlParseError(`failed to parse XML from ${sourceUrl ?? "unknown"}`, sourceUrl, err);
  }
  if (!isObject(parsed)) throw new XmlParseError("XML document is empty", sourceUrl);
  const urlset = childByLocalName(parsed, "urlset")[0];
  if (isObject(urlset)) return { kind: "urlset", root: urlset };
  const index = childByLocalName(parsed, "sitemapindex")[0];
  if (isObject(index)) return { kind: "sitemapindex", root: index };
  throw new XmlParseError(`expected urlset or sitemapindex root in ${sourceUrl ?? "document"}`, sourceUrl);
}

export function findTitle(obj: unknown): string | undefined {
  const title = textValue(childByLocalName(obj, "title")[0]);
  if (title === undefined || title === "") return undefined;
  return title;
}

export function titleFromMetadata(md: unknown): string | undefined {
  const value = attrs(md)["dc:title"];
  if (value === undefined || value === "") return undefined;
  return value;
}

export function parseSitemapDocument(text: string, sourceUrl?: string): SitemapDocument {
  const { kind, root } = parseRoot(text, sourceUrl);
  const md = childByLocalName(root, "md")[0];
  const meta = parseMetadata(md);
  const doc: SitemapDocument = { kind, links: parseLinks(root, sourceUrl), raw: root };
  const title = findTitle(root) ?? titleFromMetadata(md);
  if (title !== undefined) doc.title = title;
  if (meta.capability !== undefined) doc.capability = meta.capability;
  if (meta.at !== undefined) doc.at = meta.at;
  if (meta.completed !== undefined) doc.completed = meta.completed;
  if (meta.from !== undefined) doc.from = meta.from;
  if (meta.until !== undefined) doc.until = meta.until;
  return doc;
}

export function parseResources(text: string, sourceUrl?: string): Resource[] {
  const { root } = parseRoot(text, sourceUrl);
  return parseResourcesFromObject(root, sourceUrl);
}

export function parseResourcesFromObject(root: XmlObject, sourceUrl?: string): Resource[] {
  const resources: Resource[] = [];
  for (const entry of childByLocalName(root, "url")) {
    if (!isObject(entry)) continue;
    const loc = textValue(childByLocalName(entry, "loc")[0]);
    if (!loc) continue;
    const lastmod = textValue(childByLocalName(entry, "lastmod")[0]);
    const md = childByLocalName(entry, "md")[0];
    const meta = parseMetadata(md);
    const resourceLinks = parseLinks(entry, sourceUrl);
    const resource: Resource = {
      uri: sourceUrl ? safeResolveUrl(loc, sourceUrl) : loc,
      metadata: meta,
      links: resourceLinks
    };
    const collections = resourceLinks.filter((link) => link.rel === "collection").map((link) => link.href);
    if (collections.length > 0) resource.collections = [...new Set(collections)];
    if (lastmod !== undefined) resource.lastmod = lastmod;
    if (meta.change !== undefined) resource.change = meta.change;
    if (meta.datetime !== undefined) resource.datetime = meta.datetime;
    resources.push(resource);
  }
  return resources;
}

export function parseSitemapIndexLocs(text: string, sourceUrl?: string): string[] {
  const { root } = parseRoot(text, sourceUrl);
  return parseSitemapIndexLocsFromObject(root, sourceUrl);
}

export function parseSitemapIndexLocsFromObject(root: XmlObject, sourceUrl?: string): string[] {
  const locs: string[] = [];
  for (const entry of childByLocalName(root, "sitemap")) {
    if (!isObject(entry)) continue;
    const loc = textValue(childByLocalName(entry, "loc")[0]);
    if (!loc) continue;
    locs.push(sourceUrl ? safeResolveUrl(loc, sourceUrl) : loc);
  }
  return locs;
}

export function findUpLink(doc: SitemapDocument): string | undefined {
  return doc.links.find((l) => l.rel === "up")?.href;
}

export function findDescribedByLink(doc: SitemapDocument): string | undefined {
  return doc.links.find((l) => l.rel === "describedby")?.href;
}

export function findIndexLink(doc: SitemapDocument): string | undefined {
  return doc.links.find((l) => l.rel === "index")?.href;
}
