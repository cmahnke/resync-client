#!/usr/bin/env node
import { Command } from "commander";
import {
  DISCOVERY_METHODS,
  discoverFromSiteUrl,
  downloadResources,
  getCapabilityList,
  getChangeList,
  getResourceList
} from "@projektemacher/resync-protocol";
import type {
  CapabilityEntry,
  DiscoveryMethod,
  DiscoveryResult,
  DownloadEvent,
  Resource,
  ResyncEnvironment
} from "@projektemacher/resync-protocol";
import { createCliEnvironment, createCliWriter } from "./fs.js";

interface GlobalOptions {
  url?: string;
  format?: string;
  methods?: string;
  heuristic?: boolean;
  linksetStrictAnchors?: boolean;
  limit?: string;
  destination?: string;
  overwrite?: boolean;
  concurrency?: string;
  verbose?: boolean;
}

export const program = new Command();
program
  .name("resync-cli")
  .description("Discover and synchronize ResourceSync sources")
  .version("0.1.0")
  .option("-u, --url <url>", "site URL to discover")
  .option("-f, --format <format>", "output format: text or json", "text")
  .option("-m, --methods <methods>", `comma-separated discovery methods: ${DISCOVERY_METHODS.join(", ")} (or "all")`)
  .option("--no-heuristic", "disable heuristic path probing")
  .option("--linkset-strict-anchors", "only accept Link Set (RFC 9264) links whose anchor matches the linking resource")
  .option("-v, --verbose", "print probe details and errors");

function env(): ResyncEnvironment {
  return createCliEnvironment();
}

function targetUrl(options: GlobalOptions, positional?: string): string {
  const url = positional ?? options.url;
  if (!url) {
    console.error("error: provide a site URL via --url or as an argument");
    process.exit(2);
  }
  return url;
}

function discoveryMethods(options: GlobalOptions): DiscoveryMethod[] | undefined {
  if (!options.methods) return undefined;
  const requested = options.methods
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  const known = new Set<string>(DISCOVERY_METHODS);
  const unknown = requested.filter((name) => name !== "all" && !known.has(name));
  if (unknown.length > 0) {
    console.error(`error: unknown discovery method(s): ${unknown.join(", ")}`);
    console.error(`valid methods: ${DISCOVERY_METHODS.join(", ")} (or "all")`);
    process.exit(2);
  }
  if (requested.includes("all")) return [...DISCOVERY_METHODS];
  return requested as DiscoveryMethod[];
}

function optionsFor(options: GlobalOptions) {
  const methods = discoveryMethods(options);
  return {
    environment: env(),
    includeHeuristics: options.heuristic !== false,
    ...(methods ? { methods } : {}),
    ...(options.linksetStrictAnchors ? { linksetStrictAnchors: true } : {})
  };
}

async function findCapability(result: DiscoveryResult, capability: string): Promise<CapabilityEntry | undefined> {
  for (const candidate of result.candidates) {
    if (candidate.kind !== "capability-list") continue;
    try {
      const list = await getCapabilityList(candidate.url, { environment: env() });
      const entry = list.capabilities.find((entry: CapabilityEntry) => entry.capability === capability);
      if (entry) return entry;
    } catch {
      continue;
    }
  }
  return undefined;
}

function json(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

function printDiscovery(result: DiscoveryResult, verbose: boolean): void {
  console.log(`Source: ${result.inputUrl}`);
  console.log(`${result.candidates.length} candidate(s) discovered`);
  for (const candidate of result.candidates) {
    console.log(
      `  ${candidate.score.toString().padStart(3)}  ${candidate.kind.padEnd(18)} ${candidate.method.padEnd(18)} ${candidate.url}`
    );
  }
  if (verbose) {
    for (const probe of result.probesAttempted) console.log(`  probe: ${probe}`);
    for (const error of result.errors) console.error(`  error: ${error}`);
  }
}

program
  .command("discover [url]")
  .description("discover ResourceSync capability and source description URLs")
  .action(async (positional: string | undefined) => {
    const options = program.opts<GlobalOptions>();
    const result = await discoverFromSiteUrl(targetUrl(options, positional), optionsFor(options));
    if (options.format === "json") json(result);
    else printDiscovery(result, !!options.verbose);
  });

program
  .command("list [url]")
  .description("list resources from the discovered Resource List")
  .action(async (positional: string | undefined) => {
    const options = program.opts<GlobalOptions>();
    const result = await discoverFromSiteUrl(targetUrl(options, positional), optionsFor(options));
    const capability = await findCapability(result, "resourcelist");
    if (!capability) {
      console.error("error: no Resource List capability found");
      process.exitCode = 1;
      return;
    }
    const list = await getResourceList(capability.uri, { environment: env() });
    const limit = options.limit ? Number(options.limit) : 100;
    const items = list.resources.slice(0, limit).map((resource: Resource) => ({
      uri: resource.uri,
      lastmod: resource.lastmod,
      hash: resource.metadata.hash,
      length: resource.metadata.length
    }));
    if (options.format === "json") json({ listUrl: capability.uri, total: list.resources.length, items });
    else {
      console.log(`Resource List: ${capability.uri} (${list.resources.length} resources)`);
      for (const item of items) console.log(`  ${item.uri}  ${item.lastmod ?? ""}  ${item.hash ?? ""}`);
    }
  });

program
  .command("changes [url]")
  .description("list recent changes from the discovered Change List")
  .action(async (positional: string | undefined) => {
    const options = program.opts<GlobalOptions>();
    const result = await discoverFromSiteUrl(targetUrl(options, positional), optionsFor(options));
    const capability = await findCapability(result, "changelist");
    if (!capability) {
      console.error("error: no Change List capability found");
      process.exitCode = 1;
      return;
    }
    const list = await getChangeList(capability.uri, { environment: env() });
    const items = list.changes.map((change: Resource) => ({
      uri: change.uri,
      change: change.change,
      datetime: change.datetime,
      lastmod: change.lastmod
    }));
    if (options.format === "json") json({ listUrl: capability.uri, from: list.from, until: list.until, items });
    else {
      console.log(`Change List: ${capability.uri} (${list.changes.length} changes)`);
      for (const item of items) console.log(`  ${item.change?.padEnd(8)} ${item.uri}  ${item.datetime ?? ""}`);
    }
  });

program
  .command("sync [url]")
  .description("download resources and apply deletions")
  .requiredOption("-d, --destination <dir>", "destination directory")
  .option("--overwrite", "overwrite existing files")
  .option("--concurrency <n>", "parallel downloads")
  .action(async (positional: string | undefined, command: Command) => {
    const global = program.opts<GlobalOptions>();
    const local = command.opts<GlobalOptions>();
    const options: GlobalOptions = { ...global, ...local };
    const result = await discoverFromSiteUrl(targetUrl(options, positional), optionsFor(options));
    const resources: Resource[] = [];
    const listEntry = await findCapability(result, "resourcelist");
    if (listEntry) {
      const list = await getResourceList(listEntry.uri, { environment: env() });
      resources.push(...list.resources);
    }
    const changeEntry = await findCapability(result, "changelist");
    if (changeEntry) {
      const changes = await getChangeList(changeEntry.uri, { environment: env() });
      resources.push(...changes.changes.filter((change: Resource) => change.change === "deleted"));
    }
    if (resources.length === 0) {
      console.error("error: no resources found to synchronize");
      process.exitCode = 1;
      return;
    }
    const download = await downloadResources({
      destination: options.destination!,
      resources,
      environment: env(),
      writer: createCliWriter(),
      overwrite: !!options.overwrite,
      concurrency: options.concurrency ? Number(options.concurrency) : undefined,
      stateKey: `resync:cli:${options.destination}`,
      onProgress: (event: DownloadEvent) => {
        if (global.verbose && event.phase !== "done") console.error(`  ${event.phase}: ${event.uri}`);
      }
    });
    if (options.format === "json") json(download);
    else {
      console.log(`downloaded=${download.downloaded} skipped=${download.skipped} deleted=${download.deleted} failed=${download.failed}`);
      for (const error of download.errors) console.error(`  ${error.uri}: ${error.message}`);
    }
  });

export async function run(args: string[] = process.argv): Promise<void> {
  await program.parseAsync(args);
}
