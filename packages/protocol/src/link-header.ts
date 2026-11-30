import type { Link } from "./types.js";

export interface LinkHeaderEntry {
  url: string;
  rel?: string[];
  title?: string;
  type?: string;
  params: Record<string, string>;
}

export function parseLinkHeader(header: string | null | undefined): LinkHeaderEntry[] {
  if (!header) return [];
  const entries: LinkHeaderEntry[] = [];
  let i = 0;
  const s = header;
  const len = s.length;
  const results: string[] = [];
  let current = "";
  let inQuote = false;
  while (i < len) {
    const ch = s[i]!;
    if (ch === '"' && s[i - 1] !== "\\") {
      inQuote = !inQuote;
      current += ch;
    } else if (ch === "," && !inQuote) {
      results.push(current);
      current = "";
    } else {
      current += ch;
    }
    i++;
  }
  if (current.trim() !== "") results.push(current);

  for (const part of results) {
    const trimmed = part.trim();
    if (trimmed === "") continue;
    const linkMatch = /^<([^>]*)>\s*(.*)$/s.exec(trimmed);
    if (!linkMatch) continue;
    const url = linkMatch[1] ?? "";
    const paramStr = linkMatch[2] ?? "";
    const params: Record<string, string> = {};
    const relList: string[] = [];
    let rest = paramStr;
    while (rest.length > 0) {
      rest = rest.replace(/^\s*;\s*/, "");
      if (rest.length === 0) break;
      const eq = findParamEquals(rest);
      let name: string;
      let value: string;
      if (eq === -1) {
        name = rest.trim();
        value = "";
        rest = "";
      } else {
        name = rest.slice(0, eq).trim();
        const after = rest.slice(eq + 1);
        if (after.startsWith('"')) {
          const end = findClosingQuote(after, 1);
          value = after.slice(1, end);
          rest = after.slice(end + 1);
        } else {
          const semi = after.indexOf(";");
          if (semi === -1) {
            value = after.trim();
            rest = "";
          } else {
            value = after.slice(0, semi).trim();
            rest = after.slice(semi);
          }
        }
      }
      const lname = name.toLowerCase();
      if (lname === "rel") {
        for (const r of value.split(/\s+/)) if (r) relList.push(r.toLowerCase());
      } else if (name) {
        params[lname] = value;
      }
    }
    const entry: LinkHeaderEntry = { url, params };
    if (relList.length > 0) entry.rel = relList;
    if (params["title"] !== undefined) entry.title = params["title"];
    if (params["type"] !== undefined) entry.type = params["type"];
    entries.push(entry);
  }
  return entries;
}

function findParamEquals(s: string): number {
  let inQuote = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === '"' && s[i - 1] !== "\\") inQuote = !inQuote;
    if (ch === "=" && !inQuote) return i;
    if (ch === ";" && !inQuote) return -1;
  }
  return -1;
}

function findClosingQuote(s: string, start: number): number {
  for (let i = start; i < s.length; i++) {
    if (s[i] === '"' && s[i - 1] !== "\\") return i;
  }
  return s.length;
}

export function linkHeaderToLinks(header: string | null | undefined, baseUrl?: string): Link[] {
  return parseLinkHeader(header).flatMap((entry) => {
    const href = baseUrl ? safeResolveUrl(entry.url, baseUrl) : entry.url;
    const rels = entry.rel ?? ["related"];
    return rels.map((rel) => {
      const link: Link = { rel, href, raw: { ...entry.params } };
      if (entry.type !== undefined) link.type = entry.type;
      if (entry.params["length"] !== undefined) {
        const n = Number(entry.params["length"]);
        if (!Number.isNaN(n)) link.length = n;
      }
      return link;
    });
  });
}

export function safeResolveUrl(url: string, base: string): string {
  try {
    return new URL(url, base).toString();
  } catch {
    return url;
  }
}
