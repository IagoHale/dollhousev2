import { makeId } from './util';
import type { AssetMeta, AssetSidecar, StoredAsset } from './types';

const DB_NAME = 'caixa-assets';
const STORE_NAME = 'assets';
const DB_VERSION = 1;

function openDatabase(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB error'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB error'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB abort'));
  });
}

/**
 * Guarda os arquivos-fonte dos modelos no IndexedDB. A cena salva no
 * localStorage referencia esses arquivos por id, então o mundo sobrevive a
 * recarregamentos da página. Se o navegador bloquear o IndexedDB, cai para um
 * cache em memória para a sessão atual.
 */
export class AssetStore {
  private memory = new Map<string, StoredAsset>();
  private dbPromise: Promise<IDBDatabase | null>;

  constructor() {
    this.dbPromise = openDatabase();
  }

  async put(
    data: ArrayBuffer,
    name: string,
    type: string,
    sidecars: AssetSidecar[] = [],
  ): Promise<AssetMeta> {
    return this.putWithId(makeId('asset'), data, name, type, sidecars);
  }

  async putWithId(
    id: string,
    data: ArrayBuffer,
    name: string,
    type: string,
    sidecars: AssetSidecar[] = [],
  ): Promise<AssetMeta> {
    const record: StoredAsset = {
      id,
      name,
      type,
      data,
      createdAt: Date.now(),
      sidecars: sidecars.length ? sidecars : undefined,
    };
    this.memory.set(record.id, record);

    const db = await this.dbPromise;
    if (db) {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        await transactionDone(tx);
      } catch {
        // O cache em memória mantém a importação funcionando nesta sessão.
      }
    }

    return { id: record.id, name: record.name, type: record.type };
  }

  async get(id: string): Promise<StoredAsset | undefined> {
    const cached = this.memory.get(id);
    if (cached) return cached;

    const db = await this.dbPromise;
    if (!db) return undefined;

    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const result = await requestResult<StoredAsset | undefined>(
        tx.objectStore(STORE_NAME).get(id),
      );
      if (result) this.memory.set(id, result);
      return result;
    } catch {
      return undefined;
    }
  }

  async remove(id: string): Promise<void> {
    this.memory.delete(id);
    const db = await this.dbPromise;
    if (!db) return;
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      await transactionDone(tx);
    } catch {
      // ignora
    }
  }
}
