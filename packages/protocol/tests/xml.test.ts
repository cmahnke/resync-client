import { describe, expect, it } from "vitest";
import { findTitle, findUpLink, parseMetadata, parseResources, parseSitemapDocument, parseSitemapIndexLocs } from "../src/xml.js";
import { XmlParseError } from "../src/errors.js";
import { fixture } from "./helpers.js";

describe("sitemap XML parsing", () => {
  it("parses document metadata and links", () => {
    const doc = parseSitemapDocument(fixture("resource-list.xml"), "http://example.com/dataset1/resourcelist.xml");
    expect(doc.kind).toBe("urlset");
    expect(doc.capability).toBe("resourcelist");
    expect(doc.at).toBe("2013-01-03T09:00:00Z");
    expect(doc.completed).toBe("2013-01-03T09:05:00Z");
    expect(findUpLink(doc)).toBe("http://example.com/dataset1/capabilitylist.xml");
  });

  it("parses resource metadata, fixity and namespace variants", () => {
    const resources = parseResources(fixture("resource-list.xml"), "http://example.com/dataset1/resourcelist.xml");
    expect(resources).toHaveLength(3);
    expect(resources[0]?.uri).toBe("http://example.com/res1");
    expect(resources[0]?.lastmod).toBe("2013-01-02T13:00:00Z");
    expect(resources[0]?.metadata.hash).toBe("md5:1584abdf8ebdc9802ac0c6a7402c03b6");
    expect(resources[0]?.metadata.length).toBe(100);
    expect(resources[1]?.links.map((l) => l.rel)).toContain("duplicate");
    expect(resources[2]?.uri).toBe("http://example.com/relative/res3");
    expect(resources[2]?.metadata.hashes?.sha1).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
  });

  it("parses change metadata", () => {
    const changes = parseResources(fixture("change-list.xml"), "http://example.com/changelist.xml");
    expect(changes.map((c) => c.change)).toEqual(["updated", "deleted", "created"]);
    expect(changes[0]?.datetime).toBe("2013-01-02T13:00:00Z");
  });

  it("parses sitemap index locations", () => {
    const locs = parseSitemapIndexLocs(fixture("resource-list-index.xml"), "http://example.com/index.xml");
    expect(locs).toEqual(["http://example.com/resourcelist-part1.xml", "http://example.com/resourcelist-part2.xml"]);
  });

  it("handles multiple metadata and link elements", () => {
    const doc = parseSitemapDocument(fixture("capability-list.xml"), "http://example.com/capabilitylist.xml");
    expect(doc.links.map((l) => l.rel)).toEqual(["describedby", "up"]);
    expect(doc.title).toBeUndefined();
  });

  it("parses document and entry dc:title elements", () => {
    const doc = parseSitemapDocument(fixture("capability-list-titled.xml"), "http://example.com/capabilitylist.xml");
    expect(doc.title).toBe("9/11 TV");
    const rawEntries = (doc.raw as Record<string, unknown>)["url"] as unknown[];
    expect(findTitle(rawEntries[0])).toBe("9/11 TV news broadcasts");
    expect(findTitle(rawEntries[1])).toBe("Full archive dump");
    expect(findTitle(rawEntries[2])).toBeUndefined();
  });

  it("parses dc:title attributes on rs:md elements", () => {
    const doc = parseSitemapDocument(fixture("capability-list-titled-attr.xml"), "http://example.com/capabilitylist.xml");
    expect(doc.title).toBe("Example Archive");
    const rawEntries = (doc.raw as Record<string, unknown>)["url"] as unknown[];
    expect(findTitle(rawEntries[0])).toBeUndefined();
    expect(rawEntries.every((entry) => findTitle(entry) === undefined)).toBe(true);
  });

  it("prefers dc:title elements over rs:md attributes", () => {
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:rs="http://www.openarchives.org/rs/terms/"
        xmlns:dc="http://purl.org/dc/elements/1.1/">
  <rs:md capability="capabilitylist" dc:title="Attribute title"/>
  <dc:title>Element title</dc:title>
</urlset>`;
    const doc = parseSitemapDocument(text, "http://example.com/capabilitylist.xml");
    expect(doc.title).toBe("Element title");
  });

  it("throws on malformed or unsupported XML", () => {
    expect(() => parseSitemapDocument(fixture("malformed.xml"))).toThrow(XmlParseError);
    expect(() => parseSitemapDocument("<html><body>not a sitemap</body></html>")).toThrow(XmlParseError);
  });

  it("parses raw metadata attributes", () => {
    const meta = parseMetadata({
      "@_capability": "resourcelist",
      "@_at": "2020-01-01",
      "@_length": "12"
    });
    expect(meta.capability).toBe("resourcelist");
    expect(meta.length).toBe(12);
    expect(meta.raw?.["at"]).toBe("2020-01-01");
  });
});
