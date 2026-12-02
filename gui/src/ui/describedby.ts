import { fetchText, type ResyncEnvironment } from "@projektemacher/resync-protocol";

export interface DescribedByUi {
  panel: HTMLElement;
  title: HTMLElement;
  body: HTMLElement;
  close: HTMLButtonElement;
}

export async function showDescribedBy(url: string, ui: DescribedByUi, environment: ResyncEnvironment, signal?: AbortSignal): Promise<void> {
  ui.panel.hidden = false;
  ui.title.textContent = "Description";
  ui.body.textContent = "";
  const loading = document.createElement("div");
  loading.className = "status";
  loading.textContent = "Loading…";
  ui.body.append(loading);
  try {
    const fetched = await fetchText(url, {
      fetchImpl: environment.fetch,
      maxBytes: 5 * 1024 * 1024,
      ...(signal ? { signal } : {})
    });
    ui.title.textContent = `Description · ${fetched.url}`;
    ui.body.textContent = fetched.text;
    if (fetched.truncated) {
      const note = document.createElement("div");
      note.className = "status";
      note.textContent = "Document truncated for display.";
      ui.body.append(note);
    }
  } catch (err) {
    if (signal?.aborted) {
      ui.body.textContent = "Loading cancelled.";
      return;
    }
    ui.body.textContent = "";
    const detail = document.createElement("div");
    detail.className = "status-error";
    detail.textContent = `Failed to load ${url}: ${err instanceof Error ? err.message : String(err)}`;
    ui.body.append(detail);
  }
}

export function hideDescribedBy(ui: DescribedByUi): void {
  ui.panel.hidden = true;
  ui.body.textContent = "";
}
