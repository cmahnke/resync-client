import * as cheerio from "cheerio";
import { safeResolveUrl } from "./link-header.js";

export function extractResourcesyncLinks(html: string, baseUrl: string): string[] {
  const $ = cheerio.load(html);
  const hrefs = new Set<string>();
  $("link").each((_, el) => {
    const rel = ($(el).attr("rel") ?? "").toLowerCase().split(/\s+/);
    if (!rel.includes("resourcesync")) return;
    const href = $(el).attr("href");
    if (href) hrefs.add(safeResolveUrl(href, baseUrl));
  });
  $("[data-resourcesync]").each((_, el) => {
    const href = $(el).attr("href") ?? $(el).attr("data-resourcesync");
    if (href) hrefs.add(safeResolveUrl(href, baseUrl));
  });
  return [...hrefs];
}

export function extractLinksetLinks(html: string, baseUrl: string): string[] {
  const $ = cheerio.load(html);
  const hrefs = new Set<string>();
  $("link").each((_, el) => {
    const rel = ($(el).attr("rel") ?? "").toLowerCase().split(/\s+/);
    if (!rel.includes("linkset")) return;
    const href = $(el).attr("href");
    if (href) hrefs.add(safeResolveUrl(href, baseUrl));
  });
  return [...hrefs];
}
