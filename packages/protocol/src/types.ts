export type Capability =
  | "description"
  | "capabilitylist"
  | "resourcelist"
  | "resourcedump"
  | "changelist"
  | "changedump"
  | "resourcedump-manifest"
  | "changedump-manifest"
  | (string & {});

export type ChangeType = "created" | "updated" | "deleted";

export type LinkRelation = string;

export interface Link {
  rel: LinkRelation;
  href: string;
  type?: string;
  length?: number;
  lastmod?: string;
  at?: string;
  change?: ChangeType;
  hash?: string;
  path?: string;
  priority?: number;
  encoding?: string;
  hashes?: Record<string, string>;
  raw?: Record<string, string>;
}

export interface DocumentMetadata {
  capability?: Capability;
  at?: string;
  completed?: string;
  from?: string;
  until?: string;
  hash?: string;
  length?: number;
  type?: string;
  change?: ChangeType;
  datetime?: string;
  path?: string;
  priority?: number;
  encoding?: string;
  hashes?: Record<string, string>;
  raw?: Record<string, string>;
}

export interface Resource {
  uri: string;
  lastmod?: string;
  change?: ChangeType;
  datetime?: string;
  collections?: string[];
  metadata: DocumentMetadata;
  links: Link[];
}

export interface SitemapDocument {
  kind: "urlset" | "sitemapindex";
  capability?: Capability;
  title?: string;
  at?: string;
  completed?: string;
  from?: string;
  until?: string;
  links: Link[];
  raw: unknown;
}

export interface ResourceList {
  document: SitemapDocument;
  resources: Resource[];
  parts: string[];
  truncated: boolean;
}

export interface ChangeList {
  document: SitemapDocument;
  changes: Resource[];
  parts: string[];
  from?: string;
  until?: string;
  truncated: boolean;
}

export interface CapabilityEntry {
  capability: Capability;
  uri: string;
  title?: string;
  metadata: DocumentMetadata;
  links: Link[];
}

export interface CapabilityList {
  document: SitemapDocument;
  capabilities: CapabilityEntry[];
  describedBy?: string;
  up?: string;
  raw: unknown;
}

export interface SourceDescription {
  document: SitemapDocument;
  uri?: string;
  capabilityLists: CapabilityEntry[];
  describedBy?: string;
  up?: string;
  raw: unknown;
}

export interface ResourceSet {
  uri: string;
  label: string;
  title?: string;
  capabilities: CapabilityEntry[];
  describedBy?: string;
  up?: string;
  source: "capability-list" | "source-description" | "direct";
}

export function groupResourcesByCollection(resources: Resource[]): Map<string, Resource[]> {
  const groups = new Map<string, Resource[]>();
  for (const resource of resources) {
    for (const collection of resource.collections ?? []) {
      const items = groups.get(collection) ?? [];
      items.push(resource);
      groups.set(collection, items);
    }
  }
  return groups;
}

export type DiscoveryMethod =
  | "well-known"
  | "http-link-header"
  | "html-link"
  | "linkset"
  | "robots-txt"
  | "robots-sitemap"
  | "up-chain"
  | "source-description"
  | "heuristic"
  | "explicit";

export interface DiscoveryCandidate {
  url: string;
  kind: "source-description" | "capability-list" | "resource-list" | "change-list" | "unknown";
  capability?: Capability;
  method: DiscoveryMethod;
  score: number;
  provenance: string[];
  up?: string;
}

export interface DiscoveryResult {
  inputUrl: string;
  origin?: string;
  candidates: DiscoveryCandidate[];
  sourceDescriptions: DiscoveryCandidate[];
  capabilityLists: DiscoveryCandidate[];
  sets: ResourceSet[];
  probesAttempted: string[];
  errors: string[];
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    signal?: AbortSignal;
    redirect?: "follow" | "manual" | "error";
  }
) => Promise<FetchResponseLike>;

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  headers: {
    get(name: string): string | null;
    forEach?: (cb: (value: string, key: string) => void) => void;
  };
  text(): Promise<string>;
  arrayBuffer?(): Promise<ArrayBuffer>;
}

export interface StorageAdapter {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
}

export interface FileWriter {
  write(path: string, data: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface ResyncEnvironment {
  fetch: FetchLike;
  storage?: StorageAdapter;
  writer?: FileWriter;
  now?: () => Date;
}

export interface DownloadOptions {
  destination: string;
  listUrl?: string;
  resources?: Resource[];
  selectors?: {
    prefixes?: string[];
    types?: string[];
    change?: ChangeType[];
    since?: string;
  };
  overwrite?: boolean;
  concurrency?: number;
  fetchImpl?: FetchLike;
  environment?: ResyncEnvironment;
  writer?: FileWriter;
  signal?: AbortSignal;
  onProgress?: (event: DownloadEvent) => void;
  stateKey?: string;
  maxRedirects?: number;
  timeoutMs?: number;
  maxBytesPerResource?: number;
}

export interface DownloadEvent {
  phase: "start" | "download" | "skip" | "verify" | "write" | "done" | "error";
  uri: string;
  relativePath?: string;
  bytes?: number;
  totalBytes?: number;
  message?: string;
  completed: number;
  total: number;
}

export interface DownloadResult {
  downloaded: number;
  skipped: number;
  deleted: number;
  failed: number;
  total: number;
  errors: Array<{ uri: string; message: string }>;
  files: Array<{ uri: string; relativePath: string; hash?: string; verified?: boolean }>;
}

export interface SyncState {
  sourceUrl: string;
  listUrl?: string;
  updatedAt: string;
  entries: Array<{
    uri: string;
    relativePath: string;
    lastmod?: string;
    hash?: string;
    length?: number;
    change?: ChangeType;
    changeDatetime?: string;
    status: "present" | "deleted";
  }>;
}

export interface ProbeEvent {
  url: string;
  method: DiscoveryMethod;
  status: "success" | "not-found" | "error";
  kind?: DiscoveryCandidate["kind"];
  capability?: Capability;
}

export interface DiscoveryOptions {
  environment?: ResyncEnvironment;
  methods?: DiscoveryMethod[];
  probePaths?: string[];
  timeoutMs?: number;
  maxProbes?: number;
  concurrency?: number;
  includeHeuristics?: boolean;
  linksetStrictAnchors?: boolean;
  maxRedirects?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  onProbe?: (event: ProbeEvent) => void;
}
