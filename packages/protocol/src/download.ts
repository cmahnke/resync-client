import * as hashWasm from "hash-wasm";
import pLimit from "p-limit";
import type {
  ChangeType,
  DownloadEvent,
  DownloadOptions,
  DownloadResult,
  FetchLike,
  FetchResponseLike,
  Resource,
  SyncState
} from "./types.js";
import { DownloadError, HashMismatchError, UnsafePathError } from "./errors.js";
import { loadState, markDeleted, relativePathFromUri, resourceKey, safeJoin, saveState, shouldSkip } from "./state.js";
import { DEFAULT_CONCURRENCY, DEFAULT_MAX_BYTES, DEFAULT_TIMEOUT_MS, MemoryWriter, resolveEnvironment } from "./environment.js";
import { isHttpUrl } from "./http.js";

const HASH_ALGORITHMS = ["md5", "sha1", "sha256"] as const;

function extractExpectedHash(resource: Resource): { algorithm: string; digest: string } | undefined {
  const value =
    resource.metadata.hash ??
    resource.metadata.hashes?.["md5"] ??
    resource.metadata.hashes?.["sha1"] ??
    resource.metadata.hashes?.["sha256"];
  if (!value) return undefined;
  const colon = value.indexOf(":");
  if (colon > 0)
    return {
      algorithm: value.slice(0, colon).toLowerCase(),
      digest: value.slice(colon + 1).toLowerCase()
    };
  if (/^[0-9a-f]{32}$/i.test(value)) return { algorithm: "md5", digest: value.toLowerCase() };
  if (/^[0-9a-f]{40}$/i.test(value)) return { algorithm: "sha1", digest: value.toLowerCase() };
  if (/^[0-9a-f]{64}$/i.test(value)) return { algorithm: "sha256", digest: value.toLowerCase() };
  return undefined;
}

async function computeHash(data: Uint8Array, algorithm: string): Promise<string> {
  if (algorithm === "md5") return hashWasm.md5(data);
  if (algorithm === "sha1") return hashWasm.sha1(data);
  if (algorithm === "sha256") return hashWasm.sha256(data);
  throw new Error(`unsupported hash algorithm: ${algorithm}`);
}

function compareChangeType(resource: Resource, allowed?: ChangeType[]): boolean {
  if (!allowed || allowed.length === 0) return true;
  return resource.change !== undefined && allowed.includes(resource.change);
}

function compareSince(resource: Resource, since?: string): boolean {
  if (!since) return true;
  const value = resource.datetime ?? resource.lastmod;
  if (!value) return false;
  const a = Date.parse(value);
  const b = Date.parse(since);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return true;
  return a >= b;
}

function matchesSelectors(resource: Resource, selectors?: DownloadOptions["selectors"]): boolean {
  if (!selectors) return true;
  if (selectors.prefixes && selectors.prefixes.length > 0 && !selectors.prefixes.some((p) => resource.uri.startsWith(p))) return false;
  if (selectors.types && selectors.types.length > 0) {
    const type = resource.metadata.type;
    if (!type || !selectors.types.includes(type)) return false;
  }
  if (!compareChangeType(resource, selectors.change)) return false;
  if (!compareSince(resource, selectors.since)) return false;
  return true;
}

async function bytesFromResponse(res: FetchResponseLike): Promise<Uint8Array> {
  if (res.arrayBuffer) return new Uint8Array(await res.arrayBuffer());
  return new TextEncoder().encode(await res.text());
}

function validateDestinationPath(destination: string, relative: string): string {
  if (relative.includes("..") || relative.includes("\\") || relative.startsWith("/")) throw new UnsafePathError(relative, relative);
  const joined = safeJoin(destination, relative);
  const normalized = joined.replace(/\/+/g, "/");
  if (normalized.split("/").some((p) => p === "..")) throw new UnsafePathError(relative, normalized);
  return normalized;
}

export async function downloadResources(options: DownloadOptions): Promise<DownloadResult> {
  const env = options.environment ?? resolveEnvironment();
  const fetchImpl: FetchLike = options.fetchImpl ?? env.fetch;
  const writer = options.writer ?? env.writer ?? new MemoryWriter();
  const resources = options.resources ?? [];
  const selected = resources.filter((r) => matchesSelectors(r, options.selectors));
  const stateKey = options.stateKey ?? `resync:state:${options.destination}`;
  const state: SyncState & { version: number } = await loadState(env.storage, stateKey, options.destination, options.listUrl);
  const overwrite = options.overwrite ?? false;
  const limit = pLimit(Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY));
  const result: DownloadResult = {
    downloaded: 0,
    skipped: 0,
    deleted: 0,
    failed: 0,
    total: selected.length,
    errors: [],
    files: []
  };
  let completed = 0;
  const emit = (event: Omit<DownloadEvent, "completed" | "total">) => {
    options.onProgress?.({ ...event, completed, total: selected.length });
  };

  const tasks = selected.map((resource) =>
    limit(async () => {
      if (options.signal?.aborted) return;
      const relativePath = relativePathFromUri(resource.uri);
      if (resource.change === "deleted") {
        if (!options.signal?.aborted) {
          try {
            await writer.remove(validateDestinationPath(options.destination, relativePath));
            markDeleted(state, resource.uri, resource.datetime);
            result.deleted++;
            emit({ phase: "done", uri: resource.uri, relativePath, message: "deleted" });
          } catch (err) {
            result.failed++;
            result.errors.push({
              uri: resource.uri,
              message: err instanceof Error ? err.message : String(err)
            });
            emit({
              phase: "error",
              uri: resource.uri,
              relativePath,
              message: err instanceof Error ? err.message : String(err)
            });
          }
          completed++;
        }
        return;
      }
      if (!isHttpUrl(resource.uri)) {
        result.failed++;
        result.errors.push({ uri: resource.uri, message: "invalid resource URL" });
        completed++;
        return;
      }
      const target = validateDestinationPath(options.destination, relativePath);
      if (shouldSkip(state, resource, overwrite)) {
        result.skipped++;
        completed++;
        emit({ phase: "skip", uri: resource.uri, relativePath, message: "already synchronized" });
        return;
      }
      emit({ phase: "start", uri: resource.uri, relativePath });
      try {
        const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        const signals: AbortSignal[] = [];
        if (options.signal) signals.push(options.signal);
        if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") signals.push(AbortSignal.timeout(timeoutMs));
        const signal =
          signals.length > 0 && typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function"
            ? AbortSignal.any(signals)
            : options.signal;
        const res = await fetchImpl(resource.uri, {
          method: "GET",
          redirect: "follow",
          ...(signal ? { signal } : {})
        });
        if (!res.ok) throw new DownloadError(`HTTP ${res.status} ${res.statusText}`, resource.uri);
        const data = await bytesFromResponse(res);
        const maxBytes = options.maxBytesPerResource ?? DEFAULT_MAX_BYTES;
        if (data.byteLength > maxBytes) throw new DownloadError(`resource exceeds ${maxBytes} bytes`, resource.uri);
        emit({
          phase: "download",
          uri: resource.uri,
          relativePath,
          bytes: data.byteLength,
          totalBytes: data.byteLength
        });
        const expected = extractExpectedHash(resource);
        let actualHash: string | undefined;
        if (expected) {
          if (!(HASH_ALGORITHMS as readonly string[]).includes(expected.algorithm)) {
            throw new DownloadError(`unsupported hash algorithm: ${expected.algorithm}`, resource.uri);
          }
          actualHash = await computeHash(data, expected.algorithm);
          emit({
            phase: "verify",
            uri: resource.uri,
            relativePath,
            message: `${expected.algorithm}:${actualHash}`
          });
          if (actualHash !== expected.digest) throw new HashMismatchError(resource.uri, expected.digest, actualHash);
        }
        await writer.write(target, data);
        emit({ phase: "write", uri: resource.uri, relativePath, bytes: data.byteLength });
        const key = resourceKey(resource.uri);
        const existing = state.entries.find((e) => resourceKey(e.uri) === key);
        const entry = {
          uri: resource.uri,
          relativePath,
          status: "present" as const,
          ...(resource.lastmod !== undefined ? { lastmod: resource.lastmod } : {}),
          ...(actualHash !== undefined ? { hash: `${expected?.algorithm}:${actualHash}` } : {}),
          ...(resource.metadata.length !== undefined ? { length: resource.metadata.length } : {}),
          ...(resource.change !== undefined ? { change: resource.change } : {}),
          ...(resource.datetime !== undefined ? { changeDatetime: resource.datetime } : {})
        };
        if (existing) Object.assign(existing, entry);
        else state.entries.push(entry);
        result.downloaded++;
        result.files.push({
          uri: resource.uri,
          relativePath,
          ...(actualHash !== undefined ? { hash: `${expected?.algorithm}:${actualHash}`, verified: true } : {})
        });
        emit({ phase: "done", uri: resource.uri, relativePath, bytes: data.byteLength });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        result.failed++;
        result.errors.push({ uri: resource.uri, message });
        emit({ phase: "error", uri: resource.uri, relativePath, message });
      } finally {
        completed++;
      }
    })
  );

  await Promise.all(tasks);
  state.updatedAt = new Date().toISOString();
  await saveState(env.storage, stateKey, state);
  emit({ phase: "done", uri: "", message: "complete" });
  return result;
}

export { computeHash, extractExpectedHash, validateDestinationPath };
