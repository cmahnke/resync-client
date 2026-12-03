import type { Resource, ResourceSet } from "@projektemacher/resync-protocol";

export interface CollectionView {
  sets: ResourceSet[];
  groups: Array<{ href: string; label: string; count: number }>;
}

export function buildCollectionView(sets: ResourceSet[], resources: Resource[]): CollectionView {
  const counts = new Map<string, number>();
  for (const resource of resources) {
    for (const href of resource.collections ?? []) {
      counts.set(href, (counts.get(href) ?? 0) + 1);
    }
  }
  const groups = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([href, count]) => ({ href, label: labelForCollection(href), count }));
  return { sets, groups };
}

function labelForCollection(href: string): string {
  try {
    const url = new URL(href);
    const segments = url.pathname.split("/").filter(Boolean);
    return segments[segments.length - 1] ?? url.hostname;
  } catch {
    return href;
  }
}

export function renderCollections(
  container: HTMLElement,
  view: CollectionView | undefined,
  onOpenSet: (set: ResourceSet) => void,
  onFilterCollection: (href: string) => void,
  onOpenDescribedBy?: (url: string) => void
): void {
  container.replaceChildren();
  if (!view) {
    const empty = document.createElement("div");
    empty.className = "candidate-method";
    empty.textContent = "No collections found.";
    container.append(empty);
    return;
  }

  if (view.sets.length === 0) {
    const empty = document.createElement("div");
    empty.className = "candidate-method";
    empty.textContent = "No resource sets found.";
    container.append(empty);
  }

  if (view.sets.length > 1) {
    const heading = document.createElement("div");
    heading.className = "candidate-method";
    heading.textContent = `${view.sets.length} resource sets`;
    container.append(heading);
  }

  for (const set of view.sets) {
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

  if (view.groups.length > 0) {
    const heading = document.createElement("div");
    heading.className = "candidate-method";
    heading.textContent = "Resource collections";
    container.append(heading);
    for (const group of view.groups) {
      const button = document.createElement("button");
      button.title = group.href;
      const label = document.createElement("div");
      label.textContent = `Collection: ${group.label}`;
      const detail = document.createElement("div");
      detail.className = "candidate-method";
      detail.textContent = `${group.count} resources · click to filter`;
      button.append(label, detail);
      button.addEventListener("click", () => onFilterCollection(group.href));
      container.append(button);
    }
  }
}
