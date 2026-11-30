import { fetchText, rewriteSpecHtml, SPEC_TOC_URL, type ResyncEnvironment } from "@projektemacher/resync-protocol";

export interface SpecUi {
  frame: HTMLIFrameElement;
  toc: HTMLElement;
  section: HTMLElement;
  status?: HTMLElement;
}

export async function loadSpecPage(url: string, ui: SpecUi, environment: ResyncEnvironment): Promise<void> {
  try {
    const fetched = await fetchText(url, {
      fetchImpl: environment.fetch,
      maxBytes: 5 * 1024 * 1024
    });
    const rewritten = rewriteSpecHtml(fetched.text, fetched.url);
    ui.frame.srcdoc = rewritten.html;
    ui.toc.replaceChildren();
    ui.section.hidden = false;
    for (const entry of rewritten.links.slice(0, 120)) {
      const button = document.createElement("button");
      button.textContent = entry.title;
      button.title = entry.url;
      button.addEventListener("click", () => void loadSpecPage(entry.url, ui, environment));
      ui.toc.append(button);
    }
    if (ui.status) ui.status.textContent = url;
  } catch (err) {
    if (ui.status) ui.status.textContent = `Failed to load ${url}: ${err instanceof Error ? err.message : String(err)}`;
  }
}

export function installSpecNavigation(ui: SpecUi, environment: ResyncEnvironment): void {
  window.addEventListener("message", (event) => {
    const data = event.data as { type?: string; url?: string } | null;
    if (data?.type === "resync-spec-navigate" && data.url) {
      void loadSpecPage(data.url, ui, environment);
    }
  });
  void loadSpecPage(SPEC_TOC_URL, ui, environment);
}
