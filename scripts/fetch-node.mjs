import { mkdir, copyFile, chmod, rm, writeFile, access } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const version = process.env["NODE_VERSION"] ?? process.version;
const platform = process.platform;
const arch = process.arch;
const targets = {
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
  "linux-x64": "x86_64-unknown-linux-gnu",
  "linux-arm64": "aarch64-unknown-linux-gnu",
  "win32-x64": "x86_64-pc-windows-msvc"
};
const target = targets[`${platform}-${arch}`];
if (!target) {
  console.error(`unsupported platform ${platform}-${arch}`);
  process.exit(1);
}

const archive = `node-${version}-${platform === "darwin" ? "darwin" : platform}-${arch}.tar.gz`;
const url = `https://nodejs.org/dist/${version}/${archive}`;
const work = join(tmpdir(), `resync-node-${process.pid}`);
const output = join(process.cwd(), "gui", "src-tauri", "binaries", `node-${target}`);

await mkdir(work, { recursive: true });
const downloaded = await fetch(url);
if (!downloaded.ok) throw new Error(`failed to download ${url}: ${downloaded.status}`);
const tarball = join(work, archive);
await writeFile(tarball, Buffer.from(await downloaded.arrayBuffer()));

const extracted = join(work, "extracted");
await mkdir(extracted, { recursive: true });
const tar = spawnSync("tar", ["-xzf", tarball, "-C", extracted, "--strip-components=1"], {
  stdio: "inherit"
});
if (tar.status !== 0) process.exit(tar.status ?? 1);

await mkdir(join(process.cwd(), "gui", "src-tauri", "binaries"), { recursive: true });
if (existsSync(output)) {
  console.log(`Bundled Node ${version} already present at ${output}`);
  process.exit(0);
}
await copyFile(join(extracted, "bin", "node"), output);
await chmod(output, 0o755);
await rm(work, { recursive: true, force: true });
console.log(`Bundled Node ${version} at ${output}`);
