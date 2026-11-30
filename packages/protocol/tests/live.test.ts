import { describe, expect, it } from "vitest";
import {
  createNodeEnvironment,
  discoverFromSiteUrl,
  getCapabilityList,
  getResourceList,
  getSourceDescription,
  MemoryStorage,
  type CapabilityEntry
} from "../src/index.js";

const enabled = process.env["RESYNC_LIVE_TEST"] === "1";
const url = process.env["RESYNC_LIVE_URL"] ?? "https://projektemacher.org/";

describe.skipIf(!enabled)("live public ResourceSync repository", () => {
  it("discovers a source description and capability list", { timeout: 60_000 }, async () => {
    const environment = createNodeEnvironment(new MemoryStorage());
    const result = await discoverFromSiteUrl(url, {
      environment,
      includeHeuristics: false,
      timeoutMs: 30_000
    });
    expect(result.candidates.length).toBeGreaterThan(0);

    let capabilities: CapabilityEntry[];
    const capabilityListCandidate = result.capabilityLists[0];
    if (capabilityListCandidate) {
      const list = await getCapabilityList(capabilityListCandidate.url, {
        environment,
        timeoutMs: 30_000
      });
      capabilities = list.capabilities;
    } else {
      const descriptionCandidate = result.sourceDescriptions[0];
      expect(descriptionCandidate).toBeDefined();
      const description = await getSourceDescription(descriptionCandidate!.url, {
        environment,
        timeoutMs: 30_000
      });
      capabilities = description.capabilityLists;
    }

    expect(capabilities.length).toBeGreaterThan(0);
    const resourceList = capabilities.find((entry) => entry.capability === "resourcelist");
    expect(resourceList).toBeDefined();

    const resources = await getResourceList(resourceList!.uri, {
      environment,
      timeoutMs: 30_000
    });
    expect(resources.resources.length).toBeGreaterThan(0);
  });
});
