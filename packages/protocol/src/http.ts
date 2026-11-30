import type { FetchLike, FetchResponseLike } from "./types.js";
import { FetchError } from "./errors.js";
import { DEFAULT_MAX_BYTES, DEFAULT_TIMEOUT_MS } from "./environment.js";

export interface FetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  fetchImpl?: FetchLike;
}

export interface FetchedText {
  url: string;
  status: number;
  headers: FetchResponseLike["headers"];
  text: string;
  truncated: boolean;
}

export async function fetchText(url: string, options: FetchOptions = {}): Promise<FetchedText> {
  const fetchImpl = options.fetchImpl;
  if (!fetchImpl) throw new FetchError("no fetch implementation provided", url);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;

  const signals: AbortSignal[] = [];
  if (options.signal) signals.push(options.signal);
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" && timeoutMs > 0) {
    signals.push(AbortSignal.timeout(timeoutMs));
  }
  const signal =
    signals.length > 0 && typeof AbortSignal !== "undefined" && typeof AbortSignal.any === "function"
      ? AbortSignal.any(signals)
      : options.signal;

  let res: FetchResponseLike;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers: { accept: "application/xml,text/xml,text/html,text/plain,*/*", ...options.headers },
      redirect: "follow",
      ...(signal ? { signal } : {})
    });
  } catch (err) {
    throw new FetchError(`network error fetching ${url}: ${err instanceof Error ? err.message : String(err)}`, url, undefined, err);
  }

  if (!res.ok) throw new FetchError(`HTTP ${res.status} ${res.statusText} for ${url}`, url, res.status);

  const fullText = await readWithLimit(res, maxBytes);
  return {
    url: res.url || url,
    status: res.status,
    headers: res.headers,
    text: fullText.text,
    truncated: fullText.truncated
  };
}

async function readWithLimit(res: FetchResponseLike, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  const raw = await res.text();
  if (raw.length <= maxBytes) return { text: raw, truncated: false };
  return { text: raw.slice(0, maxBytes), truncated: true };
}

export function safeParseUrl(url: string, base?: string): URL | null {
  try {
    return new URL(url, base);
  } catch {
    return null;
  }
}

export function isHttpUrl(url: string): boolean {
  const u = safeParseUrl(url);
  return !!u && (u.protocol === "http:" || u.protocol === "https:");
}

export function normalizeUrl(url: string, base?: string): string {
  const u = safeParseUrl(url, base);
  if (!u) return url;
  u.hash = "";
  return u.toString();
}
