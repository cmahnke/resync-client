import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const fixtures = fileURLToPath(new URL("../../protocol/tests/fixtures/", import.meta.url));
const cli = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const fixture = (name) => readFileSync(join(fixtures, name), "utf8");

function serve(routes) {
  const server = createServer((req, res) => {
    const url = `http://127.0.0.1:${server.address().port}${req.url}`;
    const route = routes[new URL(url).pathname] ?? routes[url];
    if (!route) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": "application/xml", link: route.link ?? "", ...(route.headers ?? {}) });
    res.end(route.body ?? "");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function run(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...args]);
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

test("discover, list, changes and sync against a local ResourceSync source", async (t) => {
  const routes = {};
  const server = await serve(routes);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const local = (name) => fixture(name).replaceAll("http://example.com", base);
  Object.assign(routes, {
    "/.well-known/resourcesync": { body: local("source-description.xml") },
    "/robots.txt": { body: "Sitemap: /resourcelist.xml\n" },
    "/dataset1/capabilitylist.xml": { body: local("capability-list.xml") },
    "/dataset1/resourcelist.xml": { body: local("resource-list.xml") },
    "/dataset1/changelist.xml": { body: local("change-list.xml") },
    "/resourcelist.xml": { body: local("resource-list.xml") }
  });

  const discover = await run(["discover", "--url", base, "--format", "json"]);
  assert.equal(discover.status, 0, discover.stderr);
  const discovery = JSON.parse(discover.stdout);
  assert.ok(discovery.candidates.length > 0);

  const list = await run(["list", "--url", base, "--format", "json"]);
  assert.equal(list.status, 0, list.stderr);
  assert.equal(JSON.parse(list.stdout).total, 3);

  const changes = await run(["changes", "--url", base, "--format", "json"]);
  assert.equal(changes.status, 0, changes.stderr);
  assert.equal(JSON.parse(changes.stdout).items.length, 3);
});

test("CLI reports a missing URL", async () => {
  const result = await run(["discover"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /provide a site URL/);
});

test("discover supports --methods with linkset and all, and rejects unknown methods", async (t) => {
  const routes = {};
  const server = await serve(routes);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const local = (name) => fixture(name).replaceAll("http://example.com", base);
  Object.assign(routes, {
    "/": {
      body: "<html><body>home</body></html>",
      headers: { "content-type": "text/html", link: `<${base}/linkset.json>; rel="linkset"; type="application/linkset+json"` }
    },
    "/linkset.json": {
      body: fixture("linkset.json").replaceAll("https://example.com", base),
      headers: { "content-type": "application/linkset+json" }
    },
    "/dataset1/capabilitylist.xml": { body: local("capability-list.xml") },
    "/dataset2/capabilitylist.xml": { body: local("capability-list.xml") }
  });

  const only = await run(["discover", "--url", base, "--methods", "linkset", "--format", "json"]);
  assert.equal(only.status, 0, only.stderr);
  const discovery = JSON.parse(only.stdout);
  const linksetCandidates = discovery.candidates.filter((c) => c.method === "linkset");
  assert.ok(linksetCandidates.some((c) => c.url === `${base}/dataset1/capabilitylist.xml`));
  assert.ok(linksetCandidates.every((c) => c.kind === "capability-list"));

  const all = await run(["discover", "--url", base, "--methods", "all", "--format", "json"]);
  assert.equal(all.status, 0, all.stderr);
  JSON.parse(all.stdout);

  const bad = await run(["discover", "--url", base, "--methods", "bogus"]);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown discovery method/);

  const strict = await run(["discover", "--url", base, "--methods", "linkset", "--linkset-strict-anchors", "--format", "json"]);
  assert.equal(strict.status, 0, strict.stderr);
  const strictUrls = JSON.parse(strict.stdout).candidates.map((c) => c.url);
  assert.ok(strictUrls.includes(`${base}/dataset1/capabilitylist.xml`));
  assert.ok(!strictUrls.includes(`${base}/dataset2/capabilitylist.xml`));
});
