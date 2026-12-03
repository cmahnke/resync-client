import type { CapabilityEntry, CapabilityList, ResourceSet } from "@projektemacher/resync-protocol";

export function renderCapabilities(
  container: HTMLElement,
  list: CapabilityList | undefined,
  onOpen: (entry: CapabilityEntry) => void,
  onOpenDescribedBy?: (url: string) => void,
  documentDescribedBy?: string
): void {
  container.replaceChildren();
  if (!list) return;
  const documentTitle = list.document.title;
  if (documentTitle) {
    const heading = document.createElement("div");
    heading.className = "capability-title";
    heading.textContent = documentTitle;
    container.append(heading);
  }
  if (list.describedBy) {
    const row = document.createElement("div");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "describedby-button";
    button.textContent = "View description";
    button.title = list.describedBy;
    button.addEventListener("click", () => onOpenDescribedBy?.(list.describedBy!));
    row.append(button);
    container.append(row);
  }
  for (const entry of list.capabilities) {
    const button = document.createElement("button");
    button.title = entry.uri;
    const label = document.createElement("div");
    label.textContent = entry.title ?? entry.capability;
    const uri = document.createElement("div");
    uri.className = "candidate-method";
    uri.textContent = entry.uri;
    button.append(label, uri);
    button.addEventListener("click", () => onOpen(entry));
    container.append(button);
  }
  if (documentDescribedBy && !list.describedBy) {
    const row = document.createElement("div");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "describedby-button";
    button.textContent = "View description";
    button.title = documentDescribedBy;
    button.addEventListener("click", () => onOpenDescribedBy?.(documentDescribedBy));
    row.append(button);
    container.append(row);
  }
}

export function renderSetsWithDescriptions(
  container: HTMLElement,
  sets: ResourceSet[],
  onOpenSet: (set: ResourceSet) => void,
  onOpenDescribedBy?: (url: string) => void
): void {
  container.replaceChildren();
  for (const set of sets) {
    const button = document.createElement("button");
    button.title = set.uri;
    const label = document.createElement("div");
    label.textContent = set.label;
    const detail = document.createElement("div");
    detail.className = "candidate-method";
    const parts = [set.capabilities.length ? `${set.capabilities.length} capabilities` : "no capabilities"];
    if (set.describedBy) parts.push(`describedby ${set.describedBy}`);
    if (set.up) parts.push(`up ${set.up}`);
    detail.textContent = parts.join(" · ");
    button.append(label, detail);
    button.addEventListener("click", () => onOpenSet(set));
    container.append(button);
    if (set.describedBy) {
      const row = document.createElement("div");
      const describedButton = document.createElement("button");
      describedButton.type = "button";
      describedButton.className = "describedby-button";
      describedButton.textContent = "View description";
      describedButton.title = set.describedBy;
      describedButton.addEventListener("click", () => onOpenDescribedBy?.(set.describedBy!));
      row.append(describedButton);
      container.append(row);
    }
  }
}
