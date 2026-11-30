import { downloadResources, type DownloadEvent, type Resource, type ResyncEnvironment } from "@projektemacher/resync-protocol";
import { tauriWriter } from "../environment.js";

export interface DownloadUiOptions {
  log: HTMLElement;
  environment: ResyncEnvironment;
}

export async function startDownload(
  resources: Resource[],
  destination: string,
  overwrite: boolean,
  options: DownloadUiOptions
): Promise<void> {
  if (!destination) {
    options.log.textContent = "Set a destination directory first.\n";
    return;
  }
  if (resources.length === 0) {
    options.log.textContent = "No resources selected.\n";
    return;
  }
  options.log.textContent = "";
  const append = (event: DownloadEvent) => {
    const line = `[${event.completed}/${event.total}] ${event.phase} ${event.uri}${event.relativePath ? ` -> ${event.relativePath}` : ""}${event.message ? ` (${event.message})` : ""}\n`;
    options.log.textContent += line;
    options.log.scrollTop = options.log.scrollHeight;
  };
  const result = await downloadResources({
    destination,
    resources,
    environment: options.environment,
    writer: tauriWriter,
    overwrite,
    onProgress: append,
    stateKey: `resync:gui:${destination}`
  });
  append({
    phase: "done",
    uri: "",
    message: `downloaded=${result.downloaded} skipped=${result.skipped} deleted=${result.deleted} failed=${result.failed}`,
    completed: result.total,
    total: result.total
  });
}
