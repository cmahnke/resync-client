import { describe, expect, it } from "vitest";
import { extractResourcesyncLinks } from "../src/spec-html.js";
import { fixture } from "./helpers.js";

describe("extractResourcesyncLinks", () => {
  it("collects link elements with rel=resourcesync", () => {
    const links = extractResourcesyncLinks(fixture("discovery.html"), "https://example.com/site/");
    expect(links).toContain("https://example.com/dataset2/capabilitylist.xml");
  });

  it("resolves relative URLs and ignores unrelated links", () => {
    const html = `<html><head>
      <link rel="resourcesync" href="/set/capabilitylist.xml"/>
      <link rel="alternate" href="/alternate"/>
      <link href="/not-this-one"/>
    </head></html>`;
    const links = extractResourcesyncLinks(html, "https://example.com/base/");
    expect(links).toEqual(["https://example.com/set/capabilitylist.xml"]);
  });

  it("honors data-resourcesync attributes", () => {
    const html = `<a data-resourcesync="/x/capabilitylist.xml">x</a>`;
    expect(extractResourcesyncLinks(html, "https://example.com/")).toEqual(["https://example.com/x/capabilitylist.xml"]);
  });

  it("returns an empty list when no hints exist", () => {
    expect(extractResourcesyncLinks("<html><head></head></html>", "https://example.com/")).toEqual([]);
  });
});
