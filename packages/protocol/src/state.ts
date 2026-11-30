import { z } from "zod";
import type { ChangeType, Resource, StorageAdapter, SyncState } from "./types.js";

const entrySchema = z.object({
  uri: z.string(),
  relativePath: z.string(),
  lastmod: z.string().optional(),
  hash: z.string().optional(),
  length: z.number().optional(),
  change: z.enum(["created", "updated", "deleted"]).optional(),
  changeDatetime: z.string().optional(),
  status: z.enum(["present", "deleted"])
});

const stateSchema = z.object({
  version: z.literal(1),
  sourceUrl: z.string(),
  listUrl: z.string().optional(),
  updatedAt: z.string(),
  entries: z.array(entrySchema)
});

export const STATE_VERSION = 1;

export function createState(sourceUrl: string, listUrl?: string): SyncState & { version: number } {
  const state: SyncState & { version: number } = {
    version: STATE_VERSION,
    sourceUrl,
    updatedAt: new Date().toISOString(),
    entries: []
  };
  if (listUrl !== undefined) state.listUrl = listUrl;
  return state;
}

export function serializeState(state: SyncState & { version: number }): string {
  return JSON.stringify(state, null, 2);
}

export function parseState(text: string): SyncState & { version: number } {
  const parsed = stateSchema.parse(JSON.parse(text));
  return parsed as SyncState & { version: number };
}

export async function loadState(
  storage: StorageAdapter | undefined,
  key: string,
  sourceUrl: string,
  listUrl?: string
): Promise<SyncState & { version: number }> {
  if (!storage) return createState(sourceUrl, listUrl);
  try {
    const raw = await storage.getItem(key);
    if (!raw) return createState(sourceUrl, listUrl);
    const state = parseState(raw);
    state.sourceUrl = sourceUrl;
    if (listUrl !== undefined) state.listUrl = listUrl;
    return state;
  } catch {
    return createState(sourceUrl, listUrl);
  }
}

export async function saveState(storage: StorageAdapter | undefined, key: string, state: SyncState & { version: number }): Promise<void> {
  if (!storage) return;
  state.updatedAt = new Date().toISOString();
  await storage.setItem(key, serializeState(state));
}

export function resourceKey(uri: string): string {
  try {
    const u = new URL(uri);
    return `${u.host}${u.pathname}`;
  } catch {
    return uri;
  }
}

export function relativePathFromUri(uri: string): string {
  const u = new URL(uri);
  const parts = u.pathname.split("/").filter((p) => p.length > 0);
  const decoded = parts.map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  const safe = decoded.map(sanitizePathComponent);
  const fileName = safe.pop() || "index";
  if (u.hostname) safe.unshift(sanitizePathComponent(u.hostname));
  const result = [...safe, fileName].join("/");
  return result || "index";
}

function sanitizePathComponent(value: string): string {
  let out = value.replace(/\\/g, "_").replace(/\0/g, "");
  out = out
    .replace(/[<>:"/|?*]/g, "_")
    .replace(/^\.+/, "")
    .trim();
  out = out.replace(/\s+/g, " ");
  return out.slice(0, 200) || "_";
}

export function safeJoin(base: string, relative: string): string {
  const segments = relative.split("/").filter((s) => s.length > 0 && s !== "." && s !== "..");
  const cleanBase = base.replace(/[\\/]+$/, "");
  return segments.reduce((path, segment) => `${path}/${segment}`, cleanBase);
}

export function shouldSkip(state: SyncState, resource: Resource, overwrite: boolean): boolean {
  if (overwrite) return false;
  const key = resourceKey(resource.uri);
  const existing = state.entries.find((e) => resourceKey(e.uri) === key && e.status === "present");
  if (!existing) return false;
  if (existing.change === "deleted") return false;
  if (resource.metadata.hash && existing.hash && resource.metadata.hash === existing.hash) return true;
  if (resource.lastmod && existing.lastmod && resource.lastmod === existing.lastmod) return true;
  if (!resource.lastmod && !resource.metadata.hash && existing.length !== undefined && resource.metadata.length === existing.length)
    return true;
  return false;
}

export function markDeleted(state: SyncState, uri: string, datetime?: string): void {
  const key = resourceKey(uri);
  const entry = state.entries.find((e) => resourceKey(e.uri) === key);
  if (entry) {
    entry.status = "deleted";
    entry.change = "deleted" as ChangeType;
    if (datetime !== undefined) entry.changeDatetime = datetime;
  } else {
    state.entries.push({
      uri,
      relativePath: relativePathFromUri(uri),
      status: "deleted",
      change: "deleted" as ChangeType,
      ...(datetime !== undefined ? { changeDatetime: datetime } : {})
    });
  }
}
