import { open } from "@tauri-apps/plugin-dialog";
import {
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
import { hideDescribedBy, showDescribedBy } from "./ui/describedby.js";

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
const discoverForm = el<HTMLFormElement>("discover-form");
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
const busyOverlay = el("busy-overlay");
const busyLabel = el("busy-label");
const busyLog = el("busy-log");
const busyCancel = el<HTMLButtonElement>("busy-cancel");

function appendProbe(event: { url: string; method: string; status: string; kind?: string }): void {
  const line = document.createElement("div");
  line.className = event.status === "error" ? "probe-err" : "probe-ok";
  line.textContent = `${event.status === "error" ? "✗" : "✓"} ${event.method} ${event.kind ? `[${event.kind}] ` : ""}${event.url}`;
  busyLog.append(line);
  busyLog.scrollTop = busyLog.scrollHeight;
}
const describedByPanel = el("describedby-panel");
const describedByTitle = el("describedby-title");
const describedByBody = el("describedby-body");
const describedByClose = el<HTMLButtonElement>("describedby-close");
const describedByUi = { panel: describedByPanel, title: describedByTitle, body: describedByBody, close: describedByClose };

describedByClose.addEventListener("click", () => hideDescribedBy(describedByUi));

async function openDescribedBy(url: string): Promise<void> {
  const section = getSectionForControl("describedby-panel");
  if (section) setSectionExpanded(section, true);
  await showDescribedBy(url, describedByUi, environment);
}

let activeController: AbortController | undefined;

function setBusy(label: string | null, controller?: AbortController): void {
  activeController = controller;
  busyCancel.disabled = !controller;
  if (!inTauri || !label) {
    busyOverlay.hidden = true;
    if (!label) urlInput.focus();
    return;
  }
  busyLabel.textContent = label;
  busyOverlay.hidden = false;
  busyCancel.focus();
  busyLog.scrollTop = busyLog.scrollHeight;
}

busyCancel.addEventListener("click", () => {
  activeController?.abort();
  setBusy(null);
  urlInput.focus();
});

let capabilityList: CapabilityList | undefined;
let lastDiscoveryResult: DiscoveryResult | undefined;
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

function openDiscoverySection(): void {
  const section = getSectionForControl("candidates");
  if (section) setSectionExpanded(section, true);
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
      const candidate = lastDiscoveryResult?.candidates.find((c) => c.url === set.uri);
      if (candidate) void openCandidate(candidate);
    },
    (href) => {
      resourceFilter.value = filterCollection ?? collectionLabel(href);
      refreshResources();
      activateTab("resources");
    },
    (url) => void openDescribedBy(url)
  );
  if (collectionView.sets.length > 1 || collectionView.groups.length > 0) openCollectionsSection();
  else openDiscoverySection();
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

function activateTab(name: string, focus = false): void {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>(".tabs button[role='tab']")];
  const panels = document.querySelectorAll<HTMLElement>(".tab-panel");
  let selectedButton: HTMLButtonElement | undefined;

  for (const panel of panels) {
    const active = panel.id === `tab-${name}`;
    panel.classList.toggle("active", active);
    panel.hidden = !active;
  }

  for (const button of tabs) {
    const active = button.dataset["tab"] === name;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
    button.tabIndex = active ? 0 : -1;
    if (active) selectedButton = button;
  }

  if (focus) selectedButton?.focus();
}

document.querySelectorAll<HTMLButtonElement>(".tabs button[role='tab']").forEach((button) => {
  button.addEventListener("click", () => activateTab(button.dataset["tab"] ?? "resources"));
  button.addEventListener("keydown", (event) => {
    const tabs = [...document.querySelectorAll<HTMLButtonElement>(".tabs button[role='tab']")];
    const index = tabs.indexOf(button);
    if (index < 0) return;

    let nextIndex: number | undefined;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
    if (event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = tabs.length - 1;

    if (nextIndex !== undefined) {
      event.preventDefault();
      const next = tabs[nextIndex];
      if (next) activateTab(next.dataset["tab"] ?? "resources", true);
    }
  });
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
    (resource) => showDetail(detailContainer, resource, (url) => void openDescribedBy(url))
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
  if (!target) {
    candidateStatus.textContent = "Enter a site URL and press Discover.";
    urlInput.focus();
    return;
  }
  urlInput.value = target;
  candidateStatus.textContent = "Discovering…";
  const controller = new AbortController();
  activeController?.abort();
  setBusy("Discovering…", controller);
  busyLog.replaceChildren();
  let discoveryResult: DiscoveryResult | undefined;
  try {
    discoveryResult = await discoverFromSiteUrl(target, {
      environment,
      includeHeuristics: true,
      signal: controller.signal,
      onProbe: (event) => appendProbe(event)
    });
  } catch (err) {
    if (!controller.signal.aborted) {
      candidateStatus.replaceChildren();
      showError(candidateStatus, err, "Discovery failed");
    }
    return;
  } finally {
    if (activeController === controller) setBusy(null);
  }
  if (discoveryResult) lastDiscoveryResult = discoveryResult;
  capabilityList = undefined;
  resourceSets = [];
  collectionView = undefined;
  resources = [];
  changes = [];
  selectedResources.clear();
  renderCandidates(candidateContainer, candidateStatus, lastDiscoveryResult, undefined, (candidate) => void openCandidate(candidate));
  renderCapabilities(capabilityContainer, undefined, () => undefined);
  renderCollections(
    collectionsContainer,
    undefined,
    (set) => {
      openCapabilitiesSection();
      const candidate = lastDiscoveryResult?.candidates.find((c) => c.url === set.uri);
      if (candidate) void openCandidate(candidate);
    },
    () => undefined,
    (url) => void openDescribedBy(url)
  );
  refreshResources();
  renderChanges(changeContainer, [], "");
  resourceSets = discoveryResult.sets?.length ? discoveryResult.sets : [];
  refreshCollections();
  openDiscoverySection();
  const autoOpen = discoveryResult.candidates.find(
    (candidate) => candidate.kind === "capability-list" || candidate.kind === "resource-list" || candidate.kind === "change-list"
  );
  if (autoOpen) await openCandidate(autoOpen);
}

async function openCandidate(candidate: DiscoveryCandidate): Promise<void> {
  renderCandidates(candidateContainer, candidateStatus, lastDiscoveryResult, candidate.url, (next) => void openCandidate(next));
  const controller = new AbortController();
  activeController?.abort();
  setBusy(`Loading ${candidate.kind}…`, controller);
  try {
    if (candidate.kind === "capability-list") {
      capabilityList = await getCapabilityList(candidate.url, { environment, signal: controller.signal });
    } else if (candidate.kind === "source-description") {
      const description = await getSourceDescription(candidate.url, { environment, signal: controller.signal });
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
    if (!controller.signal.aborted) showError(candidateStatus, err, `Failed to open ${candidate.url}`);
    renderCapabilities(
      capabilityContainer,
      capabilityList,
      (entry) => void openCapability(entry),
      (url) => void openDescribedBy(url)
    );
    return;
  } finally {
    if (activeController === controller) setBusy(null);
  }
  if (capabilityList?.capabilities.length) openCapabilitiesSection();
  renderCapabilities(
    capabilityContainer,
    capabilityList,
    (entry) => void openCapability(entry),
    (url) => void openDescribedBy(url)
  );
  const firstList = capabilityList?.capabilities.find((entry) => entry.capability === "resourcelist" || entry.capability === "changelist");
  if (firstList) await openCapability(firstList);
}

async function openCapability(entry: CapabilityEntry): Promise<void> {
  if (entry.capability === "resourcelist") {
    const controller = new AbortController();
    activeController?.abort();
    setBusy("Loading resources…", controller);
    try {
      const list = await getResourceList(entry.uri, { environment, signal: controller.signal });
      resources = list.resources;
      refreshResources();
      refreshCollections();
      activateTab("resources");
    } catch (err) {
      if (!controller.signal.aborted) showError(candidateStatus, err, `Failed to load ${entry.capability} from ${entry.uri}`);
    } finally {
      if (activeController === controller) setBusy(null);
    }
  } else if (entry.capability === "changelist") {
    const controller = new AbortController();
    activeController?.abort();
    setBusy("Loading changes…", controller);
    try {
      const list = await getChangeList(entry.uri, { environment, signal: controller.signal });
      changes = list.changes;
      renderChanges(changeContainer, changes, changeFilter.value);
      activateTab("changes");
    } catch (err) {
      if (!controller.signal.aborted) showError(candidateStatus, err, `Failed to load ${entry.capability} from ${entry.uri}`);
    } finally {
      if (activeController === controller) setBusy(null);
    }
  }
}

discoverForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void runDiscovery();
});
el<HTMLButtonElement>("download-selected").addEventListener("click", () => {
  const controller = new AbortController();
  activeController?.abort();
  setBusy("Downloading…", controller);
  void startDownload(
    resources.filter((r) => selectedResources.has(r.uri)),
    destinationInput.value,
    overwriteInput.checked,
    {
      log: downloadLog,
      environment,
      signal: controller.signal,
      onProgress: (event) => setBusy(event.completed >= event.total ? null : `Downloading… ${event.completed}/${event.total}`, controller)
    }
  ).finally(() => {
    if (activeController === controller) setBusy(null);
  });
});
el<HTMLButtonElement>("show-description").addEventListener("click", () => {
  const url = capabilityList?.describedBy;
  if (url) void openDescribedBy(url);
});
el<HTMLButtonElement>("sync-all").addEventListener("click", () => {
  const controller = new AbortController();
  activeController?.abort();
  setBusy("Syncing…", controller);
  void startDownload([...resources, ...changes.filter((c) => c.change === "deleted")], destinationInput.value, overwriteInput.checked, {
    log: downloadLog,
    environment,
    signal: controller.signal,
    onProgress: (event) => setBusy(event.completed >= event.total ? null : `Syncing… ${event.completed}/${event.total}`, controller)
  }).finally(() => {
    if (activeController === controller) setBusy(null);
  });
});
el<HTMLButtonElement>("sync-changes").addEventListener("click", () => {
  const controller = new AbortController();
  activeController?.abort();
  setBusy("Applying changes…", controller);
  void startDownload(changes, destinationInput.value, overwriteInput.checked, {
    log: downloadLog,
    environment,
    signal: controller.signal,
    onProgress: (event) =>
      setBusy(event.completed >= event.total ? null : `Applying changes… ${event.completed}/${event.total}`, controller)
  }).finally(() => {
    if (activeController === controller) setBusy(null);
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
