import type { Link, Resource } from "@projektemacher/resync-protocol";
import {
  PAGE_SIZE,
  defaultResourcesState,
  filterResources,
  paginateResources,
  sortResources,
  type ResourcesUiState,
  type SortKey
} from "./resources-logic.js";

const uiStateByContainer = new WeakMap<HTMLElement, ResourcesUiState>();

function textTable(headers: string[], rows: string[][]): HTMLTableElement {
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  for (const header of headers) {
    const th = document.createElement("th");
    th.textContent = header;
    headRow.append(th);
  }
  thead.append(headRow);
  const tbody = document.createElement("tbody");
  for (const row of rows) {
    const tr = document.createElement("tr");
    for (const value of row) {
      const td = document.createElement("td");
      td.className = "uri";
      td.textContent = value;
      td.title = value;
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(thead, tbody);
  return table;
}

const SORT_COLUMNS: Array<{ key: SortKey; label: string }> = [
  { key: "uri", label: "URI" },
  { key: "lastmod", label: "Last modified" },
  { key: "hash", label: "Hash" },
  { key: "length", label: "Length" }
];

export function renderResources(
  container: HTMLElement,
  resources: Resource[],
  filter: string,
  selected: Set<string>,
  onToggle: (uri: string, checked: boolean) => void,
  onDetail: (resource: Resource) => void
): Resource[] {
  const state = uiStateByContainer.get(container) ?? defaultResourcesState();
  const needle = filter.trim().toLowerCase();
  if (uiStateByContainer.get(container)?.filterKey !== needle) {
    state.page = 1;
    state.filterKey = needle;
    uiStateByContainer.set(container, state);
  }
  const visible = filterResources(resources, needle);
  const sorted = sortResources(visible, state.sort);
  const { page, pageCount, startIndex, endIndex, items: pageItems } = paginateResources(sorted, state.page);

  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");

  const selectHeader = document.createElement("th");
  selectHeader.textContent = "Select";
  headRow.append(selectHeader);

  for (const column of SORT_COLUMNS) {
    const th = document.createElement("th");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sort-button";
    button.textContent = column.label;
    button.addEventListener("click", () => {
      const nextSort =
        state.sort?.key === column.key
          ? { key: column.key, direction: state.sort.direction === "asc" ? ("desc" as const) : ("asc" as const) }
          : { key: column.key, direction: "asc" as const };
      state.sort = nextSort;
      state.page = 1;
      uiStateByContainer.set(container, state);
      renderResources(container, resources, filter, selected, onToggle, onDetail);
    });
    if (state.sort?.key === column.key) {
      button.textContent = `${column.label} ${state.sort.direction === "asc" ? "▲" : "▼"}`;
      th.setAttribute("aria-sort", state.sort.direction === "asc" ? "ascending" : "descending");
    }
    th.append(button);
    headRow.append(th);
  }
  thead.append(headRow);
  table.append(thead);

  const tbody = document.createElement("tbody");
  for (const resource of pageItems) {
    const tr = document.createElement("tr");
    if (selected.has(resource.uri)) tr.className = "row-selected";

    const selectCell = document.createElement("td");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selected.has(resource.uri);
    checkbox.setAttribute("aria-label", `Select ${resource.uri}`);
    checkbox.addEventListener("change", () => {
      onToggle(resource.uri, checkbox.checked);
      tr.classList.toggle("row-selected", checkbox.checked);
    });
    checkbox.addEventListener("click", (event) => event.stopPropagation());
    selectCell.append(checkbox);
    tr.append(selectCell);

    for (const value of [
      resource.uri,
      resource.lastmod ?? "",
      resource.metadata.hash ?? "",
      resource.metadata.length !== undefined ? String(resource.metadata.length) : ""
    ]) {
      const td = document.createElement("td");
      td.className = "uri";
      td.textContent = value;
      td.title = value;
      tr.append(td);
    }

    tr.addEventListener("click", () => {
      onToggle(resource.uri, !selected.has(resource.uri));
      tr.classList.toggle("row-selected", selected.has(resource.uri));
      onDetail(resource);
    });
    tbody.append(tr);
  }
  table.append(tbody);

  container.replaceChildren(table);

  if (sorted.length > PAGE_SIZE) {
    const pager = document.createElement("div");
    pager.className = "pagination";

    const previous = document.createElement("button");
    previous.type = "button";
    previous.textContent = "Previous";
    previous.disabled = page === 1;
    previous.addEventListener("click", () => {
      state.page = Math.max(1, page - 1);
      uiStateByContainer.set(container, state);
      renderResources(container, resources, filter, selected, onToggle, onDetail);
    });

    const label = document.createElement("span");
    label.textContent = `Page ${page} of ${pageCount} · Showing ${startIndex + 1}-${endIndex} of ${sorted.length} resources`;

    const next = document.createElement("button");
    next.type = "button";
    next.textContent = "Next";
    next.disabled = page === pageCount;
    next.addEventListener("click", () => {
      state.page = Math.min(pageCount, page + 1);
      uiStateByContainer.set(container, state);
      renderResources(container, resources, filter, selected, onToggle, onDetail);
    });

    pager.append(previous, label, next);
    container.append(pager);
  } else if (filter.trim()) {
    const note = document.createElement("div");
    note.className = "status";
    note.textContent = `${sorted.length} resource(s) match.`;
    container.append(note);
  }

  return visible;
}

export function renderChanges(container: HTMLElement, changes: Resource[], filter: string): void {
  const visible = filter ? changes.filter((change: Resource) => change.change === filter) : changes;
  const rows = visible.map((change: Resource) => [change.change ?? "", change.datetime ?? "", change.lastmod ?? "", change.uri]);
  container.replaceChildren(textTable(["Change", "Datetime", "Last modified", "URI"], rows));
}

export function showDetail(container: HTMLElement, resource: Resource): void {
  const lines = [
    `URI: ${resource.uri}`,
    `Last modified: ${resource.lastmod ?? "-"}`,
    `Change: ${resource.change ?? "-"}`,
    `Change datetime: ${resource.datetime ?? "-"}`,
    `Hash: ${resource.metadata.hash ?? "-"}`,
    `Length: ${resource.metadata.length ?? "-"}`,
    `Type: ${resource.metadata.type ?? "-"}`,
    ...resource.links.map((link: Link) => `Link: ${link.rel} -> ${link.href}`)
  ];
  container.textContent = lines.join("\n");
}
