import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import type { FileWriter, ResyncEnvironment, StorageAdapter } from "@projektemacher/resync-protocol";
import { globalFetch } from "@projektemacher/resync-protocol";

const stateDir = join(homedir(), ".resync-cli");

function safeKey(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 160);
}

const storage: StorageAdapter = {
  async getItem(key: string): Promise<string | null> {
    try {
      return await readFile(join(stateDir, `${safeKey(key)}.json`), "utf8");
    } catch {
      return null;
    }
  },
  async setItem(key: string, value: string): Promise<void> {
    await mkdir(stateDir, { recursive: true });
    await writeFile(join(stateDir, `${safeKey(key)}.json`), value, "utf8");
  },
  async removeItem(key: string): Promise<void> {
    try {
      await unlink(join(stateDir, `${safeKey(key)}.json`));
    } catch {
      return;
    }
  }
};

export function createCliEnvironment(): ResyncEnvironment {
  return { fetch: globalFetch(), storage };
}

export function createCliWriter(): FileWriter {
  return {
    async write(path: string, data: Uint8Array): Promise<void> {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, data);
    },
    async remove(path: string): Promise<void> {
      try {
        await unlink(path);
      } catch {
        return;
      }
    }
  };
}
