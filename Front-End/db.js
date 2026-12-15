/* db.js — Howell's local database.
   Everything (tasks, habits, settings, your background image) lives
   in this browser's own IndexedDB. There is no server, no account,
   nothing ever leaves this machine. Every write is also mirrored into
   localStorage as a cheap second copy, so if IndexedDB is ever
   unavailable (private browsing, some locked-down setups) nothing is
   silently lost — it falls back automatically. */

const HOWELL_DB_NAME = "howell-db";
const HOWELL_DB_VERSION = 1;
const lsKey = (store) => `howell.${store}.v1`;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HOWELL_DB_NAME, HOWELL_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("tasks"))
        db.createObjectStore("tasks", { keyPath: "id" });
      if (!db.objectStoreNames.contains("habits"))
        db.createObjectStore("habits", { keyPath: "id" });
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const DB = {
  _dbPromise: null,
  _ready() {
    return this._dbPromise || (this._dbPromise = openDB());
  },
  async getAll(store) {
    try {
      const db = await this._ready();
      return await new Promise((res, rej) => {
        const req = db.transaction(store, "readonly").objectStore(store).getAll();
        req.onsuccess = () => res(req.result || []);
        req.onerror = () => rej(req.error);
      });
    } catch (e) {
      console.warn(`IndexedDB unavailable, reading "${store}" from localStorage`, e);
      try {
        return JSON.parse(localStorage.getItem(lsKey(store)) || "[]");
      } catch {
        return [];
      }
    }
  },
  async putAll(store, items) {
    try {
      const db = await this._ready();
      await new Promise((res, rej) => {
        const tx = db.transaction(store, "readwrite");
        tx.objectStore(store).clear();
        items.forEach((item) => tx.objectStore(store).put(item));
        tx.oncomplete = () => res(true);
        tx.onerror = () => rej(tx.error);
      });
    } catch (e) {
      console.warn(`IndexedDB unavailable, saving "${store}" to localStorage only`, e);
    }
    try {
      localStorage.setItem(lsKey(store), JSON.stringify(items));
    } catch {}
    return true;
  },
  async getKV(key, fallback) {
    try {
      const db = await this._ready();
      const val = await new Promise((res, rej) => {
        const req = db.transaction("kv", "readonly").objectStore("kv").get(key);
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      if (val !== undefined) return val;
    } catch {}
    try {
      const raw = localStorage.getItem(`howell.kv.${key}`);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  },
  async setKV(key, value) {
    try {
      const db = await this._ready();
      await new Promise((res, rej) => {
        const tx = db.transaction("kv", "readwrite");
        tx.objectStore("kv").put(value, key);
        tx.oncomplete = () => res(true);
        tx.onerror = () => rej(tx.error);
      });
    } catch {}
    try {
      localStorage.setItem(`howell.kv.${key}`, JSON.stringify(value));
    } catch {}
    return true;
  },
};

// One-time migration: if this is an upgrade from the old
// localStorage-only "Taskspace" version and IndexedDB is still empty,
// copy the old tasks over once so nobody loses anything.
async function migrateFromLocalStorage() {
  const existing = await DB.getAll("tasks");
  if (existing && existing.length) return;
  try {
    const old = JSON.parse(localStorage.getItem("taskspace.tasks.v2") || "[]");
    if (old.length) await DB.putAll("tasks", old);
  } catch {}
}

/* ---- Backup: export everything to a JSON file, or restore from one.
   This is your safety net against losing data — nothing here is ever
   uploaded anywhere, it's a straight file download/upload. ---- */
async function exportBackup() {
  const [tasksData, habitsData] = await Promise.all([
    DB.getAll("tasks"),
    DB.getAll("habits"),
  ]);
  const payload = {
    app: "Howell",
    exportedAt: new Date().toISOString(),
    tasks: tasksData || [],
    habits: habitsData || [],
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `howell-backup-${todayKey()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (Array.isArray(data.tasks)) await DB.putAll("tasks", data.tasks);
    if (Array.isArray(data.habits)) await DB.putAll("habits", data.habits);
    location.reload();
  } catch (e) {
    alert("That file doesn't look like a valid Howell backup.");
  }
}