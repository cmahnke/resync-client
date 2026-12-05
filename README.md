# ResourceSync Client

## Packages

| Package                                                | Description                                                                                                                                  | Published |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| [`@projektemacher/resync-protocol`](packages/protocol) | Browser-safe TypeScript library: discovery, capability/resource/change lists, downloads, sync state, spec-page rewriting. Full Vitest suite. | npm       |
| [`@projektemacher/resync-cli`](packages/cli)           | Commander-based CLI used directly or as the GUI headless sidecar.                                                                            | npm       |
| [`resync-gui`](gui)                                    | Tauri 2 desktop app (vanilla TypeScript frontend, minimal Rust shell).                                                                       | no        |

## Install

Requires Node.js 24+ and Rust 1.78+ (for the Tauri app).

```sh
npm install
npm run build
npm test
```

## CLI

```sh
node packages/cli/dist/bin.js --help
node packages/cli/dist/bin.js discover --url https://example.org/ --format json
node packages/cli/dist/bin.js discover --url https://example.org/ --methods linkset
node packages/cli/dist/bin.js list --url https://example.org/
node packages/cli/dist/bin.js changes --url https://example.org/
node packages/cli/dist/bin.js sync --url https://example.org/ --destination ./downloads
```

Pass `--methods <list>` to select discovery methods (`well-known`, `http-link-header`, `html-link`, `linkset`, `robots-txt`, `robots-sitemap`, `up-chain`, `source-description`, `heuristic`, `explicit`) or `--methods all` for everything; `--no-heuristic` disables heuristic probing and `--linkset-strict-anchors` restricts RFC 9264 Link Set links to those anchored at the linking resource.

The Tauri binary exposes the same commands headlessly:

```sh
cargo run --manifest-path gui/src-tauri/Cargo.toml -- --url https://example.org/ discover
cargo run --manifest-path gui/src-tauri/Cargo.toml -- --url https://example.org/ sync --destination ./downloads
```

`--url X` without a subcommand opens the GUI with that URL prefilled and discovery already running.

## Discovery methods

All surfaces use the same protocol code and combine:

1. `/.well-known/resourcesync` (spec discovery);
2. HTTP `Link: ... rel="resourcesync"` and HTML `<link rel="resourcesync">`;
3. RFC 9264 Link Sets — `rel="linkset"` links in HTTP headers or HTML (followed from the site URL and any discovered document) lead to `application/linkset` / `application/linkset+json` documents, whose `resourcesync` and capability-related links are followed; anchors and `profile` URIs are recorded in the candidate provenance, and `linksetStrictAnchors` (`--linkset-strict-anchors`) restricts links to those anchored at the linking resource;
4. `robots.txt` `Sitemap:` directives plus `up` links;
5. heuristic probing of common paths (`/resourcesync`, `/capabilitylist.xml`, `/resourcelist.xml`, `/sitemap.xml`, `/rs/`, …), validating each candidate via `rs:md` capabilities and `up`/`index` links.

Candidates are deduplicated, validated, and ranked by method reliability. Use `--no-heuristic` or the `methods` API option to restrict discovery to the specification-defined routes.

## GUI

```sh
npm run tauri:dev
npm run tauri:build
```

The development and production entrypoints are also exposed as `npm run gui:dev` and `npm run gui:preview`.

Enter a site URL, choose one of the discovered candidates, then open a Resource List or Change List from the capability tree. Resources and changes can be filtered, selected, and downloaded to a local directory with hash verification and deletion handling. The Specification tab displays the Open Archives specification pages with in-app navigation.

## GitHub Pages site

The project page is a Vite multi-page build: the landing page (`index.html`) plus the web inspector
(`inspector/`). Run locally with `npm run pages:dev`, or build with `npm run pages:build` (base path comes from
`VITE_BASE`, defaulting to `/resync-client/`). It is deployed to GitHub Pages by `.github/workflows/pages.yml` on
pushes to `main`.

Browser CORS rules may block some sources in the inspector; use the CLI or desktop app for unrestricted discovery.

Landing page screenshots live in `public/screenshots/` (`gui-discovery.png`, `gui-resources.png`,
`gui-changes.png`). Capture them with `scripts/capture-screenshots.sh` (macOS: builds and launches the desktop
app, drives it via `--url` startup discovery and timed window captures — a small local fixture source
(`scripts/capture-fixture.mjs`) provides the change list view; requires Screen Recording permission for the
invoking terminal). Missing screenshots degrade gracefully on the page.

Unsigned desktop bundles (macOS DMG, Linux AppImage/deb/rpm) are built by
`.github/workflows/release-binaries.yml` on releases and attached to GitHub Releases.

Generate the protocol API reference with `npm run docs` (output under `docs/api`).

## Development

```sh
npm run typecheck   # all TypeScript workspaces
npm run lint        # ESLint across the repository
npm run format      # Prettier write; use format:check in CI
npm test            # protocol Vitest suite + CLI integration tests
npm run build       # all TypeScript workspaces
npm run tauri:info  # Tauri environment information
npm run tauri:build # release app and bundles
cargo check --manifest-path gui/src-tauri/Cargo.toml
```

To bundle the Node runtime for the headless sidecar, run `npm run bundle:node`. The desktop app falls back to a system `node` when no bundled binary is present.

CI runs these checks in `.github/workflows/ci.yml`. Releases publish `@projektemacher/resync-protocol` and `@projektemacher/resync-cli` to npm via `.github/workflows/publish.yml` (requires the `NPM_TOKEN` secret).

## Scope

Supported: source descriptions, capability lists, resource lists and indexes, change lists and indexes, fixity hashes (md5/sha1/sha256), baseline and incremental sync state, discovery heuristics, specification viewer.

Not supported yet: Resource/Change Dumps, notifications, authentication, auto-updates.
