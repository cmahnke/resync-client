export class ResyncError extends Error {
  code: string;
  override name: string = "ResyncError";

  constructor(message: string, code: string = "RESYNC_ERROR", cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class DiscoveryError extends ResyncError {
  override name = "DiscoveryError";
  constructor(message: string, cause?: unknown) {
    super(message, "DISCOVERY_ERROR", cause);
  }
}

export class FetchError extends ResyncError {
  override name = "FetchError";
  readonly url: string;
  readonly status?: number;
  constructor(message: string, url: string, status?: number, cause?: unknown) {
    super(message, "FETCH_ERROR", cause);
    this.url = url;
    if (status !== undefined) this.status = status;
  }
}

export class XmlParseError extends ResyncError {
  override name = "XmlParseError";
  readonly source?: string;
  constructor(message: string, source?: string, cause?: unknown) {
    super(message, "XML_PARSE_ERROR", cause);
    if (source !== undefined) this.source = source;
  }
}

export class DownloadError extends ResyncError {
  override name = "DownloadError";
  readonly uri: string;
  constructor(message: string, uri: string, cause?: unknown) {
    super(message, "DOWNLOAD_ERROR", cause);
    this.uri = uri;
  }
}

export class HashMismatchError extends DownloadError {
  override name = "HashMismatchError";
  readonly expected: string;
  readonly actual: string;
  constructor(uri: string, expected: string, actual: string) {
    super(`hash mismatch for ${uri}: expected ${expected} got ${actual}`, uri);
    this.code = "HASH_MISMATCH";
    this.expected = expected;
    this.actual = actual;
  }
}

export class UnsafePathError extends DownloadError {
  override name = "UnsafePathError";
  readonly path: string;
  constructor(uri: string, path: string) {
    super(`unsafe destination path for ${uri}: ${path}`, uri);
    this.code = "UNSAFE_PATH";
    this.path = path;
  }
}
