import type { Project } from '../types';

const DB_NAME = 'voracut_ai_studio_db';
const DB_VERSION = 1;
const STORE_NAME = 'projects';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveProjectToIndexedDb(project: Project): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(project);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadProjectsFromIndexedDb(): Promise<Project[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = (req.result as Project[]) || [];
        list.sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteProjectFromIndexedDb(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function persistProjectEverywhere(project: Project): Promise<Project> {
  const stamped = { ...project, updatedAt: new Date().toISOString() };
  await saveProjectToIndexedDb(stamped);
  try {
    await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(stamped),
    });
  } catch {
    // IndexedDB retains state even if network momentarily fails
  }
  return stamped;
}

export async function loadAllProjectsMerged(): Promise<Project[]> {
  const local = await loadProjectsFromIndexedDb();
  let remote: Project[] = [];
  try {
    const res = await fetch('/api/projects');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.projects)) remote = data.projects;
    }
  } catch {
    // Fallback to IndexedDB
  }

  const map = new Map<string, Project>();
  for (const p of [...local, ...remote]) {
    const prev = map.get(p.id);
    if (!prev || new Date(p.updatedAt).getTime() >= new Date(prev.updatedAt).getTime()) {
      map.set(p.id, p);
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export async function deleteProjectEverywhere(id: string): Promise<void> {
  await deleteProjectFromIndexedDb(id);
  try {
    await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch {
    // Ignore transient network errors
  }
}
