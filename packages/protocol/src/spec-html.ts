import * as cheerio from "cheerio";
import { safeResolveUrl } from "./link-header.js";

export interface SpecTocEntry {
  title: string;
  url: string;
  section?: string;
}

export interface RewrittenSpecPage {
  html: string;
  baseUrl: string;
  links: SpecTocEntry[];
}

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

export function parseSpecToc(html: string, baseUrl: string): SpecTocEntry[] {
  const $ = cheerio.load(html);
  const entries: SpecTocEntry[] = [];
  const seen = new Set<string>();
  let currentSection: string | undefined;
  $("h1, h2, h3, h4, li, p").each((_, el) => {
    const tag = (el as { tagName?: string }).tagName?.toLowerCase();
    if (tag === "h2" || tag === "h3") currentSection = $(el).text().trim() || undefined;
    const link = $(el).find("a").first();
    if (link.length === 0) return;
    const title = link.text().replace(/\s+/g, " ").trim();
    const href = link.attr("href");
    if (!title || !href) return;
    const url = safeResolveUrl(href, baseUrl);
    if (seen.has(url)) return;
    seen.add(url);
    entries.push({
      title,
      url,
      ...(currentSection !== undefined ? { section: currentSection } : {})
    });
  });
  $("a").each((_, el) => {
    const title = $(el).text().replace(/\s+/g, " ").trim();
    const href = $(el).attr("href");
    if (!title || !href) return;
    const url = safeResolveUrl(href, baseUrl);
    if (seen.has(url)) return;
    seen.add(url);
    entries.push({ title, url });
  });
  return entries;
}

const NAV_SCRIPT = `<script>
(function () {
  document.addEventListener('click', function (event) {
    var target = event.target;
    while (target && target.tagName !== 'A') target = target.parentElement;
    if (!target) return;
    var href = target.getAttribute('href') || '';
    if (href.indexOf('spec:') !== 0) return;
    event.preventDefault();
    parent.postMessage({ type: 'resync-spec-navigate', url: href.slice(5) }, '*');
  }, true);
})();
</script>`;

export function rewriteSpecHtml(html: string, baseUrl: string): RewrittenSpecPage {
  const $ = cheerio.load(html);
  const links = parseSpecToc(html, baseUrl);
  const absolute = (value: string): string => safeResolveUrl(value, baseUrl);

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    if (href && !href.startsWith("#") && !/^[a-z][a-z0-9+.-]*:/i.test(href)) {
      $(el).attr("href", `spec:${absolute(href)}`);
    }
  });
  for (const selector of ["link[href]", "img[src]", "script[src]", "iframe[src]", "source[src]"]) {
    $(selector).each((_, el) => {
      const attr = $(el).attr("href") !== undefined ? "href" : "src";
      const value = $(el).attr(attr);
      if (value && !value.startsWith("data:") && !value.startsWith("#")) $(el).attr(attr, absolute(value));
    });
  }
  $("base").remove();
  $("body").append(NAV_SCRIPT);
  return { html: $.html(), baseUrl, links };
}
