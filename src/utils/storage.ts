import { GeneratedClip, VoiceProfile } from '../types';

const DB_NAME = 'sarim-voice-clone-db';
const DB_VERSION = 1;
const VOICES_STORE = 'clonedVoices';
const CLIPS_STORE = 'generatedClips';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(VOICES_STORE)) {
        db.createObjectStore(VOICES_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(CLIPS_STORE)) {
        db.createObjectStore(CLIPS_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function loadClonedVoices(): Promise<VoiceProfile[]> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(VOICES_STORE, 'readonly');
      const store = tx.objectStore(VOICES_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = (req.result as VoiceProfile[]) ?? [];
        resolve(list.sort((a, b) => b.createdAt - a.createdAt));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveClonedVoice(voice: VoiceProfile): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(VOICES_STORE, 'readwrite');
    tx.objectStore(VOICES_STORE).put(voice);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteClonedVoice(id: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(VOICES_STORE, 'readwrite');
    tx.objectStore(VOICES_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadGeneratedClips(): Promise<GeneratedClip[]> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(CLIPS_STORE, 'readonly');
      const store = tx.objectStore(CLIPS_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const list = (req.result as GeneratedClip[]) ?? [];
        resolve(list.sort((a, b) => b.createdAt - a.createdAt));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveGeneratedClip(clip: GeneratedClip): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CLIPS_STORE, 'readwrite');
    tx.objectStore(CLIPS_STORE).put(clip);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteGeneratedClip(id: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CLIPS_STORE, 'readwrite');
    tx.objectStore(CLIPS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
