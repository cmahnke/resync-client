// Tiny ResourceSync fixture source used by scripts/capture-screenshots.sh to
// drive the desktop app into its Changes view: the capability list only
// exposes a change list, so the app auto-opens the Changes tab.
import { createServer } from "node:http";

const port = Number(process.env["FIXTURE_PORT"] ?? 8765);

const description = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:rs="http://www.openarchives.org/rs/terms/">
  <rs:md capability="description"/>
  <url>
    <loc>http://127.0.0.1:${port}/capabilitylist.xml</loc>
    <rs:md capability="capabilitylist"/>
  </url>
</urlset>`;

const capabilityList = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:rs="http://www.openarchives.org/rs/terms/">
  <rs:ln rel="up" href="http://127.0.0.1:${port}/.well-known/resourcesync"/>
  <rs:md capability="capabilitylist"/>
  <url>
    <loc>http://127.0.0.1:${port}/changelist.xml</loc>
    <rs:md capability="changelist"/>
  </url>
</urlset>`;

const changeList = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:rs="http://www.openarchives.org/rs/terms/">
  <rs:ln rel="up" href="http://127.0.0.1:${port}/capabilitylist.xml"/>
  <rs:md capability="changelist" from="2026-11-30T00:00:00Z" until="2026-12-03T00:00:00Z"/>
  <url>
    <loc>https://example.org/pages/welcome</loc>
    <rs:md change="created" datetime="2026-12-01T09:30:00Z" hash="md5:1584abdf8ebdc9802ac0c6a7402c03b6" length="8345" type="text/html"/>
  </url>
  <url>
    <loc>https://example.org/pages/collection-highlights</loc>
    <rs:md change="updated" datetime="2026-12-02T14:05:00Z" hash="md5:9a0364b9e99bb480dd25e5f0d2007339" length="12410" type="text/html"/>
  </url>
  <url>
    <loc>https://example.org/downloads/brochure-2026.pdf</loc>
    <rs:md change="deleted" datetime="2026-12-02T18:40:00Z" type="application/pdf"/>
  </url>
  <url>
    <loc>https://example.org/images/plate-042.jpg</loc>
    <rs:md change="created" datetime="2026-12-03T08:12:00Z" hash="md5:d41d8cd98f00b204e9800998ecf8427e" length="284311" type="image/jpeg"/>
  </url>
</urlset>`;

const routes = {
  "/.well-known/resourcesync": description,
  "/capabilitylist.xml": capabilityList,
  "/changelist.xml": changeList
};

createServer((req, res) => {
  const path = req.url?.split("?")[0] ?? "";
  const body = routes[path];
  console.log(`${req.method} ${path} -> ${body ? 200 : 404}`);
  if (!body) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": "application/xml" });
  res.end(body);
}).listen(port, "127.0.0.1", () => {
  console.log(`fixture source listening on http://127.0.0.1:${port}/`);
});
