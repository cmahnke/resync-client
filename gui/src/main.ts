import { open } from "@tauri-apps/plugin-dialog";
import {
  buildResourceSets,
  discoverFromSiteUrl,
  getCapabilityList,
  getChangeList,
  getResourceList,
  getSourceDescription,
  type CapabilityEntry,
  type CapabilityList,
  type DiscoveryCandidate,
  type DiscoveryResult,
  type Resource,
  type ResourceSet
} from "@projektemacher/resync-protocol";
import { guiEnvironment, inTauri } from "./environment.js";
import { renderCapabilities } from "./ui/capabilities.js";
import { buildCollectionView, renderCollections, type CollectionView } from "./ui/collections.js";
import { renderCandidates } from "./ui/discovery.js";
import { startDownload } from "./ui/downloads.js";
import { renderChanges, renderResources, showDetail } from "./ui/resources.js";

declare global {
  interface Window {
    __RESYNC_URL__?: string;
  }
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing element #${id}`);
  return node as T;
}

const environment = guiEnvironment();
const urlInput = el<HTMLInputElement>("source-url");
const candidateContainer = el("candidates");
const candidateStatus = el("discovery-status");
const capabilityContainer = el("capabilities");
const collectionsContainer = el("collections");
const resourceContainer = el("resources-table");
const changeContainer = el("changes-table");
const detailContainer = el("resource-detail");
const resourceFilter = el<HTMLInputElement>("resource-filter");
const changeFilter = el<HTMLSelectElement>("change-filter");
const destinationInput = el<HTMLInputElement>("destination");
const overwriteInput = el<HTMLInputElement>("overwrite");
const downloadLog = el("download-log");

let discoveryResult: DiscoveryResult | undefined;
let capabilityList: CapabilityList | undefined;
let resourceSets: ResourceSet[] = [];
let collectionView: CollectionView | undefined;
let resources: Resource[] = [];
let changes: Resource[] = [];
const selectedResources = new Set<string>();

interface CollapsibleSection {
  root: HTMLElement;
  button: HTMLButtonElement;
  bodyIds: string[];
}

function getCollapsibleSections(): CollapsibleSection[] {
  return [...document.querySelectorAll<HTMLElement>("[data-collapsible-section]")].map((root) => {
    const button = root.querySelector<HTMLButtonElement>(".section-toggle");
    if (!button) throw new Error(`missing section toggle in ${root.outerHTML}`);
    return {
      root,
      button,
      bodyIds: (button.getAttribute("aria-controls") ?? "").split(/\s+/).filter(Boolean)
    };
  });
}

function setSectionExpanded(section: CollapsibleSection, expanded: boolean): void {
  section.button.setAttribute("aria-expanded", String(expanded));
  for (const bodyId of section.bodyIds) {
    const body = document.getElementById(bodyId);
    if (body) body.hidden = !expanded;
  }
}

function toggleSection(section: CollapsibleSection): void {
  setSectionExpanded(section, section.button.getAttribute("aria-expanded") !== "true");
}

function getSectionForControl(controlId: string): CollapsibleSection | undefined {
  return getCollapsibleSections().find((section) => section.bodyIds.includes(controlId));
}

function openCollectionsSection(): void {
  const section = getSectionForControl("collections");
  if (section) setSectionExpanded(section, true);
}

function openCapabilitiesSection(): void {
  const section = getSectionForControl("capabilities");
  if (section) setSectionExpanded(section, true);
}

function refreshCollections(filterCollection?: string): void {
  collectionView = buildCollectionView(resourceSets, resources);
  renderCollections(
    collectionsContainer,
    collectionView,
    (set) => {
      openCapabilitiesSection();
      const candidate = discoveryResult?.candidates.find((c) => c.url === set.uri);
      if (candidate) void openCandidate(candidate);
    },
    (href) => {
      resourceFilter.value = filterCollection ?? collectionLabel(href);
      refreshResources();
      activateTab("resources");
    }
  );
  if (collectionView.sets.length > 1 || collectionView.groups.length > 0) openCollectionsSection();
}

function collectionLabel(href: string): string {
  try {
    const url = new URL(href);
    const segments = url.pathname.split("/").filter(Boolean);
    return segments[segments.length - 1] ?? url.hostname;
  } catch {
    return href;
  }
}

function initCollapsibleSections(): void {
  for (const section of getCollapsibleSections()) {
    setSectionExpanded(section, false);
    section.button.addEventListener("click", () => toggleSection(section));
  }
}

function activateTab(name: string): void {
  document.querySelectorAll<HTMLElement>(".tab-panel").forEach((panel) => panel.classList.toggle("active", panel.id === `tab-${name}`));
  document
    .querySelectorAll<HTMLButtonElement>(".tabs button")
    .forEach((button) => button.classList.toggle("active", button.dataset["tab"] === name));
}

document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((button) => {
  button.addEventListener("click", () => activateTab(button.dataset["tab"] ?? "resources"));
});

function refreshResources(): void {
  renderResources(
    resourceContainer,
    resources,
    resourceFilter.value,
    selectedResources,
    (uri, checked) => {
      if (checked) selectedResources.add(uri);
      else selectedResources.delete(uri);
    },
    (resource) => showDetail(detailContainer, resource)
  );
}

resourceFilter.addEventListener("input", refreshResources);
changeFilter.addEventListener("change", () => renderChanges(changeContainer, changes, changeFilter.value));

function showError(container: HTMLElement, err: unknown, prefix: string): void {
  const message = err instanceof Error ? err.message : String(err);
  const detail = document.createElement("div");
  detail.className = "status-error";
  detail.textContent = `${prefix}: ${message}`;
  container.append(detail);
}

async function runDiscovery(url?: string): Promise<void> {
  const target = (url ?? urlInput.value).trim();
  if (!target) return;
  urlInput.value = target;
  candidateStatus.textContent = "Discovering…";
  try {
    discoveryResult = await discoverFromSiteUrl(target, { environment, includeHeuristics: true });
  } catch (err) {
    candidateStatus.replaceChildren();
    showError(candidateStatus, err, "Discovery failed");
    return;
  }
  capabilityList = undefined;
  resourceSets = [];
  collectionView = undefined;
  resources = [];
  changes = [];
  selectedResources.clear();
  renderCandidates(candidateContainer, candidateStatus, discoveryResult, undefined, (candidate) => void openCandidate(candidate));
  renderCapabilities(capabilityContainer, undefined, () => undefined);
  renderCollections(
    collectionsContainer,
    undefined,
    () => undefined,
    () => undefined
  );
  refreshResources();
  renderChanges(changeContainer, [], "");
  resourceSets = buildResourceSets(
    discoveryResult.capabilityLists.map((entry) => ({
      uri: entry.url,
      capabilities: []
    })),
    "capability-list"
  );
  refreshCollections();
  const autoOpen = discoveryResult.candidates.find(
    (candidate) => candidate.kind === "capability-list" || candidate.kind === "resource-list" || candidate.kind === "change-list"
  );
  if (autoOpen) await openCandidate(autoOpen);
}

async function openCandidate(candidate: DiscoveryCandidate): Promise<void> {
  renderCandidates(candidateContainer, candidateStatus, discoveryResult, candidate.url, (next) => void openCandidate(next));
  try {
    if (candidate.kind === "capability-list") {
      capabilityList = await getCapabilityList(candidate.url, { environment });
    } else if (candidate.kind === "source-description") {
      const description = await getSourceDescription(candidate.url, { environment });
      capabilityList = {
        document: description.document,
        capabilities: description.capabilityLists,
        raw: description.raw
      };
    } else if (candidate.kind === "resource-list") {
      capabilityList = {
        document: { kind: "urlset", links: [], raw: {} },
        capabilities: [{ capability: "resourcelist", uri: candidate.url, metadata: {}, links: [] }],
        raw: {}
      };
    } else if (candidate.kind === "change-list") {
      capabilityList = {
        document: { kind: "urlset", links: [], raw: {} },
        capabilities: [{ capability: "changelist", uri: candidate.url, metadata: {}, links: [] }],
        raw: {}
      };
    } else {
      capabilityList = undefined;
    }
  } catch (err) {
    capabilityList = undefined;
    showError(candidateStatus, err, `Failed to open ${candidate.url}`);
    renderCapabilities(capabilityContainer, capabilityList, (entry) => void openCapability(entry));
    return;
  }
  if (capabilityList?.capabilities.length) openCapabilitiesSection();
  renderCapabilities(capabilityContainer, capabilityList, (entry) => void openCapability(entry));
  const firstList = capabilityList?.capabilities.find((entry) => entry.capability === "resourcelist" || entry.capability === "changelist");
  if (firstList) await openCapability(firstList);
}

async function openCapability(entry: CapabilityEntry): Promise<void> {
  try {
    if (entry.capability === "resourcelist") {
      const list = await getResourceList(entry.uri, { environment });
      resources = list.resources;
      refreshResources();
      refreshCollections();
      activateTab("resources");
    } else if (entry.capability === "changelist") {
      const list = await getChangeList(entry.uri, { environment });
      changes = list.changes;
      renderChanges(changeContainer, changes, changeFilter.value);
      activateTab("changes");
    }
  } catch (err) {
    showError(candidateStatus, err, `Failed to load ${entry.capability} from ${entry.uri}`);
  }
}

el<HTMLButtonElement>("discover").addEventListener("click", () => void runDiscovery());
urlInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") void runDiscovery();
});
el<HTMLButtonElement>("download-selected").addEventListener("click", () => {
  void startDownload(
    resources.filter((r) => selectedResources.has(r.uri)),
    destinationInput.value,
    overwriteInput.checked,
    { log: downloadLog, environment }
  );
});
el<HTMLButtonElement>("sync-all").addEventListener("click", () => {
  void startDownload([...resources, ...changes.filter((c) => c.change === "deleted")], destinationInput.value, overwriteInput.checked, {
    log: downloadLog,
    environment
  });
});
el<HTMLButtonElement>("sync-changes").addEventListener("click", () => {
  void startDownload(changes, destinationInput.value, overwriteInput.checked, {
    log: downloadLog,
    environment
  });
});
el<HTMLButtonElement>("choose-destination").addEventListener("click", async () => {
  if (!inTauri) {
    destinationInput.value =
      window.prompt("Destination directory", destinationInput.value || "./resync-downloads") ?? destinationInput.value;
    return;
  }
  const path = await open({ directory: true, multiple: false });
  if (typeof path === "string") destinationInput.value = path;
});

const startupUrl = window.__RESYNC_URL__;
initCollapsibleSections();
if (startupUrl) {
  urlInput.value = startupUrl;
  void runDiscovery(startupUrl);
}
