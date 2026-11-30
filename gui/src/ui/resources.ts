import type { Link, Resource } from "@projektemacher/resync-protocol";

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

export function renderResources(
  container: HTMLElement,
  resources: Resource[],
  filter: string,
  selected: Set<string>,
  onToggle: (uri: string, checked: boolean) => void,
  onDetail: (resource: Resource) => void
): Resource[] {
  const needle = filter.trim().toLowerCase();
  const visible = resources.filter((resource: Resource) => {
    if (!needle) return true;
    return (
      resource.uri.toLowerCase().includes(needle) ||
      (resource.lastmod ?? "").toLowerCase().includes(needle) ||
      (resource.metadata.hash ?? "").toLowerCase().includes(needle) ||
      (resource.metadata.type ?? "").toLowerCase().includes(needle)
    );
  });
  const rows = visible.map((resource: Resource) => [
    selected.has(resource.uri) ? "[x]" : "[ ]",
    resource.uri,
    resource.lastmod ?? "",
    resource.metadata.hash ?? "",
    resource.metadata.length !== undefined ? String(resource.metadata.length) : ""
  ]);
  const table = textTable(["Select", "URI", "Last modified", "Hash", "Length"], rows);
  table.querySelectorAll("tbody tr").forEach((row, index) => {
    const resource = visible[index];
    if (!resource) return;
    row.addEventListener("click", () => {
      onToggle(resource.uri, !selected.has(resource.uri));
      onDetail(resource);
    });
  });
  container.replaceChildren(table);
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
