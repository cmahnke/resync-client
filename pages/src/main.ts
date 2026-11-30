import {
  createBrowserEnvironment,
  discoverFromSiteUrl,
  getCapabilityList,
  getChangeList,
  getResourceList,
  type CapabilityEntry,
  type DiscoveryCandidate,
  type DiscoveryResult,
  type Resource
} from "@projektemacher/resync-protocol";

const environment = createBrowserEnvironment();
const form = document.getElementById("inspect-form") as HTMLFormElement;
const input = document.getElementById("site-url") as HTMLInputElement;
const status = document.getElementById("status") as HTMLElement;
const detectionPanel = document.getElementById("detection") as HTMLElement;
const candidatesPanel = document.getElementById("candidates") as HTMLElement;
const capabilitiesPanel = document.getElementById("capabilities") as HTMLElement;
const resourcesPanel = document.getElementById("resources") as HTMLElement;
const changesPanel = document.getElementById("changes") as HTMLElement;

function rows(container: HTMLElement, values: string[]): void {
  container.replaceChildren();
  if (values.length === 0) {
    container.textContent = "Nothing found.";
    return;
  }
  for (const value of values) {
    const row = document.createElement("div");
    row.className = "row";
    row.textContent = value;
    container.append(row);
  }
}

function renderDiscovery(result: DiscoveryResult): void {
  rows(
    candidatesPanel,
    result.candidates.map((candidate: DiscoveryCandidate) => `${candidate.score}  ${candidate.method}  ${candidate.kind}  ${candidate.url}`)
  );
  if (result.errors.length > 0) {
    status.classList.add("error");
    status.textContent = `${result.candidates.length} candidate(s); ${result.errors.length} probe error(s) — browsers may block cross-origin requests, use the desktop app or CLI for full discovery.`;
  }
}

function renderDetection(result: DiscoveryResult, capabilities: CapabilityEntry[]): void {
  const best = result.candidates[0];
  const detected = result.candidates.length > 0;
  const capabilityNames = [...new Set(capabilities.map((entry) => entry.capability))];
  const values: Array<[string, string, string?]> = [
    ["ResourceSync detected", detected ? "Yes" : "No", detected ? "detected" : "not-detected"],
    ["Endpoint URL", best?.url ?? "—"],
    ["Endpoint type", best?.kind ?? "—"],
    ["Discovery method", best?.method ?? "—"],
    ["Capabilities", capabilityNames.join(", ") || "—"],
    ["Candidates found", String(result.candidates.length)],
    ["Probe errors", String(result.errors.length)]
  ];
  detectionPanel.replaceChildren();
  for (const [label, value, className] of values) {
    const term = document.createElement("dt");
    term.textContent = label;
    const description = document.createElement("dd");
    description.textContent = value;
    if (className) description.className = className;
    detectionPanel.append(term, description);
  }
}

async function inspectCapability(entry: CapabilityEntry): Promise<void> {
  if (entry.capability === "resourcelist") {
    const list = await getResourceList(entry.uri, { environment });
    rows(
      resourcesPanel,
      list.resources.map((resource: Resource) => formatResource(resource))
    );
  } else if (entry.capability === "changelist") {
    const list = await getChangeList(entry.uri, { environment });
    rows(
      changesPanel,
      list.changes.map((resource: Resource) => formatResource(resource))
    );
  }
}

function formatResource(resource: Resource): string {
  return `${resource.change ? `[${resource.change}] ` : ""}${resource.uri}  ${resource.lastmod ?? ""}  ${resource.metadata.hash ?? ""}`;
}

async function inspect(): Promise<void> {
  status.classList.remove("error");
  status.textContent = "Discovering…";
  rows(candidatesPanel, []);
  rows(capabilitiesPanel, []);
  rows(resourcesPanel, []);
  rows(changesPanel, []);
  const result = await discoverFromSiteUrl(input.value, { environment, includeHeuristics: true });
  renderDiscovery(result);
  const buttons: HTMLElement[] = [];
  const entries: CapabilityEntry[] = [];
  for (const candidate of result.candidates.filter((candidate: DiscoveryCandidate) => candidate.kind === "capability-list").slice(0, 5)) {
    try {
      const list = await getCapabilityList(candidate.url, { environment });
      entries.push(...list.capabilities);
      for (const entry of list.capabilities) {
        const button = document.createElement("button");
        button.className = "row";
        button.textContent = `${entry.capability} — ${entry.uri}`;
        button.addEventListener("click", () => void inspectCapability(entry));
        buttons.push(button);
      }
    } catch {
      continue;
    }
  }
  rows(capabilitiesPanel, []);
  capabilitiesPanel.append(...buttons);
  renderDetection(result, entries);
  const best = result.candidates[0];
  status.classList.toggle("error", !best);
  status.textContent = best
    ? `ResourceSync endpoint detected: ${best.url}`
    : "No ResourceSync endpoint detected. Browsers may block cross-origin requests; try the CLI or desktop app.";
  if (result.errors.length > 0) {
    status.textContent += ` ${result.errors.length} probe error(s).`;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void inspect();
});
