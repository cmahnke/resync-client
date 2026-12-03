import { describe, expect, it } from "vitest";
import { discover } from "../src/discovery.js";
import { createNodeEnvironment, MemoryStorage } from "../src/environment.js";
import { fixture, makeFetch } from "./helpers.js";

function environment(routes: Record<string, { body: string; headers?: Record<string, string> }>) {
  const made = makeFetch(routes);
  return { ...createNodeEnvironment(new MemoryStorage()), fetch: made.fetch };
}

describe("multi-set discovery", () => {
  it("discovers every capability list in a multi-set source description", async () => {
    const url = "https://example.com/.well-known/resourcesync";
    const result = await discover("https://example.com/", {
      environment: environment({
        [url]: { body: fixture("source-description-multi.xml"), headers: { "content-type": "application/xml" } },
        "http://example.com/set-a/capabilitylist.xml": {
          body: fixture("capability-list.xml"),
          headers: { "content-type": "application/xml" }
        },
        "http://example.com/set-b/capabilitylist.xml": {
          body: fixture("capability-list.xml"),
          headers: { "content-type": "application/xml" }
        }
      }),
      methods: ["well-known"]
    });
    const capabilityLists = result.capabilityLists.map((candidate) => candidate.url);
    expect(capabilityLists).toContain("http://example.com/set-a/capabilitylist.xml");
    expect(capabilityLists).toContain("http://example.com/set-b/capabilitylist.xml");
    expect(result.capabilityLists.some((candidate) => candidate.method === "source-description")).toBe(true);
  });

  it("uses document dc:title as resource set label", async () => {
    const url = "https://example.com/.well-known/resourcesync";
    const result = await discover("https://example.com/", {
      environment: environment({
        [url]: { body: fixture("source-description.xml"), headers: { "content-type": "application/xml" } },
        "http://example.com/dataset1/capabilitylist.xml": {
          body: fixture("capability-list-titled.xml"),
          headers: { "content-type": "application/xml" }
        }
      }),
      methods: ["well-known"]
    });
    expect(result.sets).toHaveLength(1);
    expect(result.sets[0]?.title).toBe("9/11 TV");
    expect(result.sets[0]?.label).toBe("9/11 TV");
  });
});
