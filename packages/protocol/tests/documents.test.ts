import { describe, expect, it } from "vitest";
import { buildResourceSets, getCapabilityList, getChangeList, getResourceList, getSourceDescription } from "../src/documents.js";
import { createNodeEnvironment, MemoryStorage } from "../src/environment.js";
import { fixture, makeFetch } from "./helpers.js";

const xml = { "content-type": "application/xml" };

function env(routes: Record<string, { body: string; headers?: Record<string, string> }>) {
  const made = makeFetch(routes);
  return { ...createNodeEnvironment(new MemoryStorage()), fetch: made.fetch };
}

describe("ResourceSync documents", () => {
  it("reads a source description", async () => {
    const result = await getSourceDescription("http://example.com/.well-known/resourcesync", {
      environment: env({
        "http://example.com/.well-known/resourcesync": {
          body: fixture("source-description.xml"),
          headers: xml
        }
      })
    });
    expect(result.document.capability).toBe("description");
    expect(result.capabilityLists).toHaveLength(1);
    expect(result.capabilityLists[0]?.uri).toBe("http://example.com/dataset1/capabilitylist.xml");
    expect(result.up).toBeUndefined();
    expect(result.describedBy).toBe("http://example.com/info-about-source.xml");
  });

  it("reads a capability list including unknown capabilities", async () => {
    const result = await getCapabilityList("http://example.com/dataset1/capabilitylist.xml", {
      environment: env({
        "http://example.com/dataset1/capabilitylist.xml": {
          body: fixture("capability-list.xml"),
          headers: xml
        }
      })
    });
    expect(result.capabilities.map((c) => c.capability)).toEqual(["resourcelist", "resourcedump", "changelist", "custom-capability"]);
    expect(result.up).toBe("http://example.com/resourcesync_description.xml");
  });

  it("reads a capability list with dc:title metadata", async () => {
    const result = await getCapabilityList("http://example.com/dataset1/capabilitylist.xml", {
      environment: env({
        "http://example.com/dataset1/capabilitylist.xml": {
          body: fixture("capability-list-titled.xml"),
          headers: xml
        }
      })
    });
    expect(result.document.title).toBe("9/11 TV");
    expect(result.capabilities.map((c) => c.title)).toEqual(["9/11 TV news broadcasts", "Full archive dump", undefined]);
  });

  it("reads a capability list with dc:title rs:md attributes", async () => {
    const result = await getCapabilityList("http://example.com/dataset1/capabilitylist.xml", {
      environment: env({
        "http://example.com/dataset1/capabilitylist.xml": {
          body: fixture("capability-list-titled-attr.xml"),
          headers: xml
        }
      })
    });
    expect(result.document.title).toBe("Example Archive");
    expect(result.capabilities.map((c) => c.title)).toEqual(["Example Archive", "Example Archive", undefined]);
  });

  it("prefers dc:title for resource set labels", () => {
    const titled = buildResourceSets([{ uri: "http://example.com/capabilitylist.xml", capabilities: [], title: "9/11 TV" }]);
    expect(titled[0]?.label).toBe("9/11 TV");
    expect(titled[0]?.title).toBe("9/11 TV");
    const plain = buildResourceSets([{ uri: "http://example.com/set/capabilitylist.xml", capabilities: [] }]);
    expect(plain[0]?.label).toBe("capabilitylist.xml");
    expect(plain[0]?.title).toBeUndefined();
  });

  it("reads a resource list", async () => {
    const url = "http://example.com/dataset1/resourcelist.xml";
    const result = await getResourceList(url, {
      environment: env({ [url]: { body: fixture("resource-list.xml"), headers: xml } })
    });
    expect(result.resources).toHaveLength(3);
    expect(result.document.at).toBe("2013-01-03T09:00:00Z");
    expect(result.parts).toEqual([url]);
  });

  it("follows resource list index parts with a bound", async () => {
    const routes = {
      "http://example.com/index.xml": { body: fixture("resource-list-index.xml"), headers: xml },
      "http://example.com/resourcelist-part1.xml": {
        body: fixture("resource-part-1.xml"),
        headers: xml
      },
      "http://example.com/resourcelist-part2.xml": {
        body: fixture("resource-part-2.xml"),
        headers: xml
      }
    };
    const full = await getResourceList("http://example.com/index.xml", {
      environment: env(routes)
    });
    expect(full.resources.map((r) => r.uri)).toEqual(["http://example.com/a", "http://example.com/b"]);
    expect(full.truncated).toBe(false);
    const limited = await getResourceList("http://example.com/index.xml", {
      environment: env(routes),
      maxParts: 1
    });
    expect(limited.resources).toHaveLength(1);
    expect(limited.truncated).toBe(true);
  });

  it("reads a change list and its interval", async () => {
    const url = "http://example.com/changelist.xml";
    const result = await getChangeList(url, {
      environment: env({ [url]: { body: fixture("change-list.xml"), headers: xml } })
    });
    expect(result.from).toBe("2013-01-02T00:00:00Z");
    expect(result.until).toBe("2013-01-03T00:00:00Z");
    expect(result.changes.map((c) => c.change)).toEqual(["updated", "deleted", "created"]);
  });

  it("follows a change list index", async () => {
    const routes = {
      "http://example.com/change-index.xml": {
        body: fixture("change-list-index.xml"),
        headers: xml
      },
      "http://example.com/changelist-1.xml": { body: fixture("change-list.xml"), headers: xml },
      "http://example.com/changelist-2.xml": { body: fixture("change-list.xml"), headers: xml }
    };
    const result = await getChangeList("http://example.com/change-index.xml", {
      environment: env(routes)
    });
    expect(result.changes).toHaveLength(6);
    expect(result.until).toBe("2013-01-04T00:00:00Z");
  });
});
