import type { CapabilityEntry, CapabilityList } from "@projektemacher/resync-protocol";

export function renderCapabilities(
  container: HTMLElement,
  list: CapabilityList | undefined,
  onOpen: (entry: CapabilityEntry) => void
): void {
  container.replaceChildren();
  if (!list) return;
  for (const entry of list.capabilities) {
    const button = document.createElement("button");
    button.title = entry.uri;
    const label = document.createElement("div");
    label.textContent = entry.capability;
    const uri = document.createElement("div");
    uri.className = "candidate-method";
    uri.textContent = entry.uri;
    button.append(label, uri);
    button.addEventListener("click", () => onOpen(entry));
    container.append(button);
  }
}
