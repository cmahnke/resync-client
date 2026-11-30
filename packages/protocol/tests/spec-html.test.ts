import { describe, expect, it } from "vitest";
import { extractResourcesyncLinks, parseSpecToc, rewriteSpecHtml } from "../src/spec-html.js";
import { fixture } from "./helpers.js";

const TOC = "https://www.openarchives.org/rs/toc";

describe("specification viewer HTML", () => {
  it("extracts resourcesync discovery links", () => {
    const links = extractResourcesyncLinks(fixture("discovery.html"), "https://example.com/site/");
    expect(links).toEqual(["https://example.com/dataset2/capabilitylist.xml"]);
  });

  it("parses a table of contents", () => {
    const toc = parseSpecToc(fixture("spec-toc.html"), TOC);
    expect(toc.map((e) => e.url)).toContain("https://www.openarchives.org/rs/1.1/resourcesync");
    expect(toc.some((e) => e.section === "Additional Specifications")).toBe(true);
  });

  it("rewrites links for in-app navigation and assets", () => {
    const result = rewriteSpecHtml(fixture("spec-toc.html"), TOC);
    expect(result.html).toContain('href="spec:https://www.openarchives.org/rs/notification"');
    expect(result.html).toContain('src="https://www.openarchives.org/rs/img/logo.png"');
    expect(result.html).toContain("resync-spec-navigate");
    expect(result.links.length).toBeGreaterThan(0);
  });

  it("keeps fragment and data URLs untouched", () => {
    const result = rewriteSpecHtml('<a href="#intro">intro</a><img src="data:image/png;base64,AA"/>', TOC);
    expect(result.html).toContain('href="#intro"');
    expect(result.html).toContain("data:image/png");
  });
});
