import { describe, expect, it } from "vitest";
import { linkHeaderToLinks, parseLinkHeader } from "../src/link-header.js";

describe("RFC 8288 Link header", () => {
  it("parses multiple links with quoted parameters", () => {
    const entries = parseLinkHeader(
      '<http://example.com/a>; rel="resourcesync up"; type="application/xml", <http://example.com/b>; rel=alternate; title="A, B"'
    );
    expect(entries).toHaveLength(2);
    expect(entries[0]?.url).toBe("http://example.com/a");
    expect(entries[0]?.rel).toEqual(["resourcesync", "up"]);
    expect(entries[0]?.type).toBe("application/xml");
    expect(entries[1]?.title).toBe("A, B");
  });

  it("returns no entries for empty or malformed headers", () => {
    expect(parseLinkHeader(null)).toEqual([]);
    expect(parseLinkHeader("garbage")).toEqual([]);
  });

  it("resolves relative hrefs and keeps parameters", () => {
    const links = linkHeaderToLinks('</capabilitylist.xml>; rel="resourcesync"', "http://example.com/site/");
    expect(links[0]?.href).toBe("http://example.com/capabilitylist.xml");
    expect(links[0]?.rel).toBe("resourcesync");
  });

  it("parses link-parameters with escaped quotes", () => {
    const entries = parseLinkHeader('<http://example.com/a>; rel="resourcesync"; title="say \\"hi\\", then"');
    expect(entries[0]?.title).toBe('say \\"hi\\", then');
  });
});
