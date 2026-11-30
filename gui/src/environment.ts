import { join } from "@tauri-apps/api/path";
import { appDataDir } from "@tauri-apps/api/path";
import { mkdir, readTextFile, remove, writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import {
  createBrowserEnvironment,
  createNodeEnvironment,
  type FileWriter,
  type ResyncEnvironment,
  type StorageAdapter
} from "@projektemacher/resync-protocol";

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function statePath(key: string): Promise<string> {
  const dir = await appDataDir();
  return join(dir, "state", `${key.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 160)}.json`);
}

const tauriStorage: StorageAdapter = {
  async getItem(key: string): Promise<string | null> {
    try {
      return await readTextFile(await statePath(key));
    } catch {
      return null;
    }
  },
  async setItem(key: string, value: string): Promise<void> {
    const path = await statePath(key);
    const idx = path.lastIndexOf("/");
    await mkdir(path.slice(0, idx), { recursive: true });
    await writeTextFile(path, value);
  },
  async removeItem(key: string): Promise<void> {
    try {
      await remove(await statePath(key));
    } catch {
      return;
    }
  }
};

export const tauriWriter: FileWriter = {
  async write(path: string, data: Uint8Array): Promise<void> {
    const idx = path.lastIndexOf("/");
    if (idx > 0) await mkdir(path.slice(0, idx), { recursive: true });
    await writeFile(path, data);
  },
  async remove(path: string): Promise<void> {
    try {
      await remove(path);
    } catch {
      return;
    }
  }
};

export function guiEnvironment(): ResyncEnvironment {
  if (!inTauri) {
    if (typeof window !== "undefined") return createBrowserEnvironment();
    return createNodeEnvironment();
  }
  return {
    fetch: tauriFetch as ResyncEnvironment["fetch"],
    storage: tauriStorage,
    writer: tauriWriter
  };
}

export { inTauri };
