import { assertSafeModelFormat } from '../../core/modelsCatalog';
import { sha256Hex } from './vault';

export interface ModelStorageFs {
  writeBytes(filename: string, data: Uint8Array): Promise<void>;
  readBytes(filename: string): Promise<Uint8Array | null>;
  deleteFile(filename: string): Promise<void>;
  listFiles(): Promise<Array<{ name: string; sizeBytes: number }>>;
  clearAll(): Promise<void>;
}

/**
 * In-memory test double matching Origin Private File System (OPFS) semantics.
 */
export class MemoryModelStorageFs implements ModelStorageFs {
  private readonly files = new Map<string, Uint8Array>();

  async writeBytes(filename: string, data: Uint8Array): Promise<void> {
    this.files.set(filename, new Uint8Array(data));
  }

  async readBytes(filename: string): Promise<Uint8Array | null> {
    const entry = this.files.get(filename);
    return entry ? new Uint8Array(entry) : null;
  }

  async deleteFile(filename: string): Promise<void> {
    this.files.delete(filename);
  }

  async listFiles(): Promise<Array<{ name: string; sizeBytes: number }>> {
    return Array.from(this.files.entries()).map(([name, bytes]) => ({
      name,
      sizeBytes: bytes.byteLength,
    }));
  }

  async clearAll(): Promise<void> {
    this.files.clear();
  }
}

/**
 * Browser OPFS backend (`navigator.storage.getDirectory()` -> `auritolk-models/`).
 * Stores verified quantized ONNX/GGUF weights strictly inside the origin-isolated sandbox
 * on iPhone Safari PWA and Android WebView.
 */
export class BrowserOpfsModelStorageFs implements ModelStorageFs {
  private async getModelsDir(): Promise<FileSystemDirectoryHandle> {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
      throw new Error('OPFS unavailable in this browser runtime.');
    }
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle('auritolk-models', { create: true });
  }

  async writeBytes(filename: string, data: Uint8Array): Promise<void> {
    const dir = await this.getModelsDir();
    const handle = await dir.getFileHandle(filename, { create: true });
    const writable = await handle.createWritable();
    const copy = new Uint8Array(new ArrayBuffer(data.byteLength));
    copy.set(data);
    await writable.write(copy);
    await writable.close();
  }

  async readBytes(filename: string): Promise<Uint8Array | null> {
    try {
      const dir = await this.getModelsDir();
      const handle = await dir.getFileHandle(filename);
      const file = await handle.getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch {
      return null;
    }
  }

  async deleteFile(filename: string): Promise<void> {
    try {
      const dir = await this.getModelsDir();
      await dir.removeEntry(filename);
    } catch {
      // File already absent
    }
  }

  async listFiles(): Promise<Array<{ name: string; sizeBytes: number }>> {
    const dir = await this.getModelsDir();
    const out: Array<{ name: string; sizeBytes: number }> = [];
    const iterableDir = dir as FileSystemDirectoryHandle & {
      entries?: () => AsyncIterableIterator<[string, FileSystemHandle]>;
    };
    if (typeof iterableDir.entries === 'function') {
      for await (const [name, handle] of iterableDir.entries()) {
        if (handle.kind === 'file') {
          const file = await (handle as FileSystemFileHandle).getFile();
          out.push({ name, sizeBytes: file.size });
        }
      }
    }
    return out;
  }

  async clearAll(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return;
    try {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry('auritolk-models', { recursive: true });
    } catch {
      // Already clean
    }
  }
}

export class OpfsModelCache {
  private readonly fs: ModelStorageFs;

  constructor(fs?: ModelStorageFs) {
    this.fs = fs ?? new BrowserOpfsModelStorageFs();
  }

  /**
   * Enforces non-executable format + exact SHA-256 verification before committing bytes to OPFS.
   */
  async storeVerifiedModel(
    modelId: string,
    format: string,
    bytes: Uint8Array,
    expectedSha256: string,
  ): Promise<{ filename: string; sha256: string; sizeBytes: number }> {
    assertSafeModelFormat(format);
    if (!/^[a-zA-Z0-9_-]{1,96}$/.test(modelId)) {
      throw new Error('Invalid model identifier.');
    }
    const safeBuf = new Uint8Array(new ArrayBuffer(bytes.byteLength));
    safeBuf.set(bytes);
    const actualSha256 = await sha256Hex(safeBuf);
    if (actualSha256.toLowerCase() !== expectedSha256.trim().toLowerCase()) {
      throw new Error(
        `SHA-256 mismatch for ${modelId}: expected ${expectedSha256}, got ${actualSha256}`,
      );
    }
    const filename = `${modelId}.${format}`;
    await this.fs.writeBytes(filename, safeBuf);
    return { filename, sha256: actualSha256, sizeBytes: safeBuf.byteLength };
  }

  async removeModel(modelId: string, format: string): Promise<void> {
    await this.fs.deleteFile(`${modelId}.${format}`);
  }

  async totalBytes(): Promise<number> {
    const files = await this.fs.listFiles();
    return files.reduce((sum, f) => sum + f.sizeBytes, 0);
  }

  async wipeAllModels(): Promise<{ remainingBytes: number }> {
    await this.fs.clearAll();
    return { remainingBytes: await this.totalBytes() };
  }
}
