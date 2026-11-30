import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { FetchLike, FetchResponseLike } from "../src/types.js";

export function fixture(name: string): string {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), "utf8");
}

export interface Route {
  body?: string;
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
}

export function makeFetch(routes: Record<string, Route>): { fetch: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetch: FetchLike = async (input, init) => {
    calls.push(String(input));
    if (init?.signal?.aborted) throw new Error("aborted");
    const route = routes[String(input)];
    if (!route) {
      return response(String(input), 404, "Not Found", "missing", {});
    }
    return response(String(input), route.status ?? 200, route.statusText ?? "OK", route.body ?? "", route.headers ?? {});
  };
  return { fetch, calls };
}

function response(url: string, status: number, statusText: string, body: string, headers: Record<string, string>): FetchResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    url,
    headers: {
      get: (name: string) => {
        const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
        return key ? headers[key]! : null;
      },
      forEach: (cb) => Object.entries(headers).forEach(([k, v]) => cb(v, k))
    },
    text: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body).buffer
  };
}

export function bytesResponse(url: string, bytes: Uint8Array, headers: Record<string, string> = {}): FetchResponseLike {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    url,
    headers: {
      get: (name: string) => {
        const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
        return key ? headers[key]! : null;
      }
    },
    text: async () => new TextDecoder().decode(bytes),
    arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer
  };
}
