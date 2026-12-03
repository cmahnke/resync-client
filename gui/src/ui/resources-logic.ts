import type { Resource } from "@projektemacher/resync-protocol";

export const PAGE_SIZE = 1000;

export type SortKey = "uri" | "lastmod" | "hash" | "length";

export interface SortState {
  key: SortKey;
  direction: "asc" | "desc";
}

export interface ResourcesUiState {
  sort: SortState | null;
  page: number;
  filterKey: string;
}

export function defaultResourcesState(): ResourcesUiState {
  return { sort: { key: "lastmod", direction: "desc" }, page: 1, filterKey: "" };
}

export function compareResources(a: Resource, b: Resource, sort: SortState): number {
  const direction = sort.direction === "asc" ? 1 : -1;
  switch (sort.key) {
    case "uri":
      return a.uri.localeCompare(b.uri) * direction;
    case "lastmod":
      return (Date.parse(a.lastmod ?? "") - Date.parse(b.lastmod ?? "")) * direction;
    case "hash":
      return (a.metadata.hash ?? "").localeCompare(b.metadata.hash ?? "") * direction;
    case "length":
      return ((a.metadata.length ?? 0) - (b.metadata.length ?? 0)) * direction;
  }
}

export function filterResources(resources: Resource[], needle: string): Resource[] {
  const normalized = needle.trim().toLowerCase();
  if (!normalized) return resources;
  return resources.filter((resource: Resource) => {
    return (
      resource.uri.toLowerCase().includes(normalized) ||
      (resource.lastmod ?? "").toLowerCase().includes(normalized) ||
      (resource.metadata.hash ?? "").toLowerCase().includes(normalized) ||
      (resource.metadata.type ?? "").toLowerCase().includes(normalized)
    );
  });
}

export function sortResources(resources: Resource[], sort: SortState | null): Resource[] {
  if (!sort) return [...resources];
  return [...resources].sort((a, b) => compareResources(a, b, sort));
}

export function paginateResources<T>(
  items: T[],
  page: number,
  pageSize: number = PAGE_SIZE
): {
  page: number;
  pageCount: number;
  startIndex: number;
  endIndex: number;
  items: T[];
} {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(Math.max(1, page), pageCount);
  const startIndex = (safePage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, items.length);
  return { page: safePage, pageCount, startIndex, endIndex, items: items.slice(startIndex, endIndex) };
}
