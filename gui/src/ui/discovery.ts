import type { DiscoveryCandidate, DiscoveryResult } from "@projektemacher/resync-protocol";

export function renderCandidates(
  container: HTMLElement,
  status: HTMLElement,
  result: DiscoveryResult | undefined,
  selectedUrl: string | undefined,
  onSelect: (candidate: DiscoveryCandidate) => void
): void {
  container.replaceChildren();
  if (!result) {
    status.textContent = "Enter a site URL and press Discover.";
    return;
  }
  status.replaceChildren();
  status.textContent = `${result.candidates.length} candidate(s), ${result.errors.length} probe error(s)`;
  for (const error of result.errors.slice(0, 5)) {
    const detail = document.createElement("div");
    detail.className = "status-error";
    detail.textContent = error;
    status.append(detail);
  }
  for (const candidate of result.candidates) {
    const button = document.createElement("button");
    button.className = candidate.url === selectedUrl ? "candidate-selected" : "";
    button.title = `${candidate.kind} (${candidate.method}) — ${candidate.url}`;
    const label = document.createElement("div");
    label.textContent = candidate.url;
    const method = document.createElement("div");
    method.className = "candidate-method";
    method.textContent = `${candidate.method} · ${candidate.kind} · score ${candidate.score}`;
    button.append(label, method);
    button.addEventListener("click", () => onSelect(candidate));
    container.append(button);
  }
}
