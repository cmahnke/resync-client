import { describe, expect, it } from "vitest";
import { parseResources } from "../src/xml.js";
import { groupResourcesByCollection, type Resource } from "../src/index.js";
import { buildResourceSets, getSourceDescription } from "../src/documents.js";
import { createNodeEnvironment, MemoryStorage } from "../src/environment.js";
import { fixture, makeFetch } from "./helpers.js";

function environment(routes: Record<string, { body: string; headers?: Record<string, string> }>) {
  const made = makeFetch(routes);
  return { ...createNodeEnvironment(new MemoryStorage()), fetch: made.fetch };
}

describe("ResourceSync collections and sets", () => {
  it("parses native rel=collection links", () => {
    const resources = parseResources(fixture("resource-list-collections.xml"), "http://example.com/list.xml");
    expect(resources[0]?.collections).toEqual(["http://example.com/collection-set-a"]);
    expect(resources[1]?.collections).toEqual(["http://example.com/collection-set-a", "http://example.com/collection-set-b"]);
    expect(resources[2]?.collections).toBeUndefined();
  });

  it("groups resources by collection href", () => {
    const resources: Resource[] = [
      { uri: "http://example.com/a", collections: ["http://example.com/set-a"], metadata: {}, links: [] },
      { uri: "http://example.com/b", collections: ["http://example.com/set-a", "http://example.com/set-b"], metadata: {}, links: [] },
      { uri: "http://example.com/c", metadata: {}, links: [] }
    ];
    const groups = groupResourcesByCollection(resources);
    expect(groups.get("http://example.com/set-a")?.map((r) => r.uri)).toEqual(["http://example.com/a", "http://example.com/b"]);
    expect(groups.get("http://example.com/set-b")?.length).toBe(1);
  });

  it("deduplicates identical collection hrefs on one resource", () => {
    const resources = parseResources(
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:rs="http://www.openarchives.org/rs/terms/">
        <rs:md capability="resourcelist"/>
        <url>
          <loc>http://example.com/a</loc>
          <rs:ln rel="collection" href="http://example.com/dup"/>
          <rs:ln rel="collection" href="http://example.com/dup"/>
        </url>
      </urlset>`,
      "http://example.com/list.xml"
    );
    expect(resources[0]?.collections).toEqual(["http://example.com/dup"]);
  });

  it("falls back to hostname for root-path set labels and raw URIs", () => {
    const sets = buildResourceSets(
      [
        { uri: "https://example.com/", capabilities: [] },
        { uri: "not a url target", capabilities: [] }
      ],
      "direct"
    );
    expect(sets[0]?.label).toBe("example.com");
    expect(sets[1]?.label).toBe("not a url target");
    expect(sets[1]?.source).toBe("direct");
  });

  it("carries describedby and up through to the set", () => {
    const sets = buildResourceSets(
      [
        {
          uri: "http://example.com/a/capabilitylist.xml",
          capabilities: [],
          describedBy: "http://example.com/a/description.xml",
          up: "http://example.com/up.xml"
        }
      ],
      "capability-list"
    );
    expect(sets[0]?.describedBy).toBe("http://example.com/a/description.xml");
    expect(sets[0]?.up).toBe("http://example.com/up.xml");
    expect(sets[0]?.capabilities).toEqual([]);
  });

  it("lists multiple capability lists as resource sets", async () => {
    const url = "http://example.com/.well-known/resourcesync";
    const desc = await getSourceDescription(url, {
      environment: environment({ [url]: { body: fixture("source-description-multi.xml") } })
    });
    expect(desc.capabilityLists.map((entry) => entry.uri)).toEqual([
      "http://example.com/set-a/capabilitylist.xml",
      "http://example.com/set-b/capabilitylist.xml"
    ]);
    const sets = buildResourceSets(
      desc.capabilityLists.map((entry) => ({
        uri: entry.uri,
        capabilities: [entry],
        describedBy: entry.metadata.capability ? entry.uri : undefined
      })),
      "source-description"
    );
    expect(sets.map((set) => set.label)).toEqual(["capabilitylist.xml", "capabilitylist.xml"]);
    expect(sets[0]?.source).toBe("source-description");
  });
});
