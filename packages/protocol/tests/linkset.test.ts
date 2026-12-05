import { describe, expect, it } from "vitest";
import {
  decodeRfc8187Value,
  loadLinkSet,
  parseLinkSetJson,
  parseLinkSetLinkFormat,
  parseLinkSetResponse,
  RESOURCE_SYNC_LINKSET_RELS
} from "../src/linkset.js";
import { fixture, makeFetch } from "./helpers.js";

const baseUrl = "https://example.com/linkset.json";

describe("RFC 9264 link sets", () => {
  it("parses application/linkset+json documents", () => {
    const links = parseLinkSetJson(fixture("linkset.json"), baseUrl);
    expect(links).toHaveLength(3);
    const resourcesync = links.find((l) => l.rel === "resourcesync");
    expect(resourcesync?.href).toBe("https://example.com/dataset1/capabilitylist.xml");
    expect(resourcesync?.type).toBe("application/xml");
    expect(resourcesync?.anchor).toBe("https://example.com/");
    const capability = links.find((l) => l.rel === "capabilitylist");
    expect(capability?.href).toBe("https://example.com/dataset2/capabilitylist.xml");
    expect(links.some((l) => l.rel === "https://example.com/relations/custom")).toBe(true);
    expect(links.every((l) => l.rel !== "anchor")).toBe(true);
  });

  it("skips link target objects without a usable href", () => {
    const text = JSON.stringify({
      linkset: [
        { anchor: "https://example.com/", resourcesync: [{ href: "" }, { href: "https://example.com/a.xml" }] },
        { resourcesync: "not-an-array" },
        "not-an-object"
      ]
    });
    const links = parseLinkSetJson(text, baseUrl);
    expect(links).toHaveLength(1);
    expect(links[0]?.href).toBe("https://example.com/a.xml");
  });

  it("returns no links for malformed JSON", () => {
    expect(parseLinkSetJson("not json", baseUrl)).toEqual([]);
    expect(parseLinkSetJson("[]", baseUrl)).toEqual([]);
    expect(parseLinkSetJson(JSON.stringify({ other: [] }), baseUrl)).toEqual([]);
  });

  it("parses application/linkset documents in HTTP Link format", () => {
    const links = parseLinkSetLinkFormat(fixture("linkset-format.txt"), baseUrl);
    expect(links).toHaveLength(2);
    expect(links[0]?.rel).toBe("resourcesync");
    expect(links[0]?.href).toBe("https://example.com/dataset1/capabilitylist.xml");
    expect(links[0]?.anchor).toBe("https://example.com/");
    expect(links[0]?.type).toBe("application/xml");
    expect(links[1]?.href).toBe("https://example.com/dataset1/changelist.xml");
    expect(links[1]?.anchor).toBeUndefined();
  });

  it("selects the parser from the response content type", () => {
    const json = fixture("linkset.json");
    const linkFormat = fixture("linkset-format.txt");
    expect(parseLinkSetResponse(json, "application/linkset+json", baseUrl)).toHaveLength(3);
    expect(parseLinkSetResponse(json, "application/json", baseUrl)).toHaveLength(3);
    expect(parseLinkSetResponse(linkFormat, "application/linkset", baseUrl)).toHaveLength(2);
    expect(parseLinkSetResponse(json, null, baseUrl)).toHaveLength(3);
    expect(parseLinkSetResponse(linkFormat, "text/plain", baseUrl)).toHaveLength(2);
  });

  it("loads link sets over HTTP", async () => {
    const made = makeFetch({
      [baseUrl]: { body: fixture("linkset.json"), headers: { "content-type": "application/linkset+json" } }
    });
    const links = await loadLinkSet(baseUrl, { fetchImpl: made.fetch });
    expect(links.map((l) => l.rel)).toContain("resourcesync");
  });

  it("exposes the ResourceSync relation types accepted in link sets", () => {
    expect(RESOURCE_SYNC_LINKSET_RELS.has("resourcesync")).toBe(true);
    expect(RESOURCE_SYNC_LINKSET_RELS.has("capabilitylist")).toBe(true);
    expect(RESOURCE_SYNC_LINKSET_RELS.has("resourcelist")).toBe(true);
    expect(RESOURCE_SYNC_LINKSET_RELS.has("changelist")).toBe(true);
    expect(RESOURCE_SYNC_LINKSET_RELS.has("source-description")).toBe(true);
    expect(RESOURCE_SYNC_LINKSET_RELS.has("author")).toBe(false);
  });

  it("decodes internationalized title* attributes in JSON link sets", () => {
    const text = JSON.stringify({
      linkset: [
        {
          anchor: "https://example.net/bar",
          next: [
            {
              href: "https://example.com/foo",
              "title*": [{ value: "nächstes Kapitel", language: "de" }]
            }
          ]
        }
      ]
    });
    const links = parseLinkSetJson(text, baseUrl);
    expect(links[0]?.title).toBe("nächstes Kapitel");
    expect(links[0]?.titleLang).toBe("de");
  });

  it("prefers plain title over title* in JSON link sets", () => {
    const text = JSON.stringify({
      linkset: [{ resourcesync: [{ href: "https://example.com/a.xml", title: "Plain", "title*": [{ value: "Other" }] }] }]
    });
    const links = parseLinkSetJson(text, baseUrl);
    expect(links[0]?.title).toBe("Plain");
    expect(links[0]?.titleLang).toBeUndefined();
  });

  it("decodes internationalized title* attributes in link-format link sets", () => {
    const links = parseLinkSetLinkFormat(
      `<https://example.com/a.xml>; rel="resourcesync"; title*=UTF-8'de'n%c3%a4chstes%20Kapitel`,
      baseUrl
    );
    expect(links[0]?.title).toBe("nächstes Kapitel");
    expect(links[0]?.titleLang).toBe("de");
    const latin = parseLinkSetLinkFormat(`<https://example.com/b.xml>; rel="resourcesync"; title*=ISO-8859-1'fr'caf%E9`, baseUrl);
    expect(latin[0]?.title).toBe("café");
    expect(latin[0]?.titleLang).toBe("fr");
  });

  it("rejects malformed RFC 8187 values", () => {
    expect(decodeRfc8187Value("plain")).toBeUndefined();
    expect(decodeRfc8187Value("'de'value")).toBeUndefined();
    expect(decodeRfc8187Value("utf-8'value")).toBeUndefined();
    expect(decodeRfc8187Value("x-unknown'de'abc")).toBeUndefined();
  });

  it("keeps profile links from JSON link sets", () => {
    const links = parseLinkSetJson(fixture("linkset-profile.json"), baseUrl);
    const profile = links.find((l) => l.rel === "profile");
    expect(profile?.href).toBe("https://example.com/profiles/resourcesync");
    expect(profile?.anchor).toBe("https://example.com/");
  });

  it("falls back to an alternate link set representation", async () => {
    const made = makeFetch({
      "https://example.com/links": {
        body: "not a linkset",
        headers: {
          "content-type": "application/linkset+json",
          link: '<https://example.com/links.txt>; rel="alternate"; type="application/linkset"'
        }
      },
      "https://example.com/links.txt": { body: fixture("linkset-format.txt"), headers: { "content-type": "application/linkset" } }
    });
    const links = await loadLinkSet("https://example.com/links", { fetchImpl: made.fetch });
    expect(links).toHaveLength(2);
    expect(made.calls).toEqual(["https://example.com/links", "https://example.com/links.txt"]);
  });

  it("ignores non-linkset alternates", async () => {
    const made = makeFetch({
      "https://example.com/links": {
        body: "not a linkset",
        headers: { "content-type": "application/linkset+json", link: '<https://example.com/other>; rel="alternate"; type="text/html"' }
      },
      "https://example.com/other": { body: fixture("linkset-format.txt"), headers: { "content-type": "application/linkset" } }
    });
    const links = await loadLinkSet("https://example.com/links", { fetchImpl: made.fetch });
    expect(links).toEqual([]);
    expect(made.calls).toEqual(["https://example.com/links"]);
  });
});
