import type { FetchLike, FetchResponseLike, FileWriter, ResyncEnvironment, StorageAdapter } from "./types.js";

export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
export const DEFAULT_CONCURRENCY = 4;
export const SPEC_ORIGIN = "https://www.openarchives.org";
export const SPEC_TOC_URL = `${SPEC_ORIGIN}/rs/toc`;
export const RS_NAMESPACE = "http://www.openarchives.org/rs/terms/";
export const SITEMAP_NAMESPACE = "http://www.sitemaps.org/schemas/sitemap/0.9";

export class MemoryStorage implements StorageAdapter {
  private data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

export function adaptResponse(res: Response): FetchResponseLike {
  return {
    ok: res.ok,
    status: res.status,
    statusText: res.statusText,
    url: res.url,
    headers: {
      get: (name: string) => res.headers.get(name),
      forEach: (cb: (value: string, key: string) => void) => {
        res.headers.forEach((value, key) => cb(value, key));
      }
    },
    text: () => res.text(),
    arrayBuffer: () => res.arrayBuffer()
  };
}

export function globalFetch(): FetchLike {
  return async (input: string, init?: Parameters<FetchLike>[1]) => {
    const res = await fetch(input, init as RequestInit);
    return adaptResponse(res);
  };
}

export class MemoryWriter implements FileWriter {
  readonly files = new Map<string, Uint8Array>();
  async write(path: string, data: Uint8Array): Promise<void> {
    this.files.set(path, data);
  }
  async remove(path: string): Promise<void> {
    this.files.delete(path);
  }
}

export function createBrowserEnvironment(storage?: StorageAdapter): ResyncEnvironment {
  const env: ResyncEnvironment = { fetch: globalFetch() };
  if (storage !== undefined) {
    env.storage = storage;
  } else if (typeof localStorage !== "undefined") {
    env.storage = {
      getItem: (k: string) => localStorage.getItem(k),
      setItem: (k: string, v: string) => localStorage.setItem(k, v),
      removeItem: (k: string) => localStorage.removeItem(k)
    };
  } else {
    env.storage = new MemoryStorage();
  }
  return env;
}

export function createNodeEnvironment(storage?: StorageAdapter): ResyncEnvironment {
  const env: ResyncEnvironment = { fetch: globalFetch(), storage: storage ?? new MemoryStorage() };
  return env;
}

export function resolveEnvironment(env?: ResyncEnvironment): ResyncEnvironment {
  if (env) return env;
  if (typeof window !== "undefined" && typeof document !== "undefined") return createBrowserEnvironment();
  return createNodeEnvironment();
}
