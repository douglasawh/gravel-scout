"use strict";
// Separate IndexedDB store for offline Ride Mode.
// Deliberately isolated from web/storage.js (localStorage "gravel-v1").
// Actual ride progress stays in memory by default; crash recovery is opt-in.
const offlineRideStore = (() => {
  const DB_NAME = "gravel-scout-offline-ride-v1";
  const DB_VERSION = 1;
  const STORE_NAME = "rides";
  const ACTIVE_KEY = "active";
  const PROGRESS_KEY = "progress";

  function validatePreparedRide(record) {
    if (!record || record.format !== "scout-offline-ride-1") {
      throw Error("Prepared ride format is invalid.");
    }
    if (!Array.isArray(record.points) || record.points.length < 2) {
      throw Error("Prepared ride needs at least 2 valid track points.");
    }
    for (const pt of record.points) {
      if (
        !pt ||
        !Number.isFinite(pt.lat) ||
        !Number.isFinite(pt.lon) ||
        Math.abs(pt.lat) > 90 ||
        Math.abs(pt.lon) > 180
      ) {
        throw Error("Prepared ride contains invalid coordinates.");
      }
    }
    if (!Number.isFinite(record.totalKm) || record.totalKm <= 0) {
      throw Error("Prepared ride distance is invalid.");
    }
    const p = record.pacing;
    if (!p || p.format !== "scout-pacing-1") {
      throw Error("Prepared ride pacing data is invalid.");
    }
    if (!Number.isFinite(p.speed) || p.speed < 1 || p.speed > 150) {
      throw Error("Prepared ride speed must be between 1 and 150 km/h.");
    }
    if (p.goal !== null && !(Number.isFinite(p.goal) && p.goal >= 1 && p.goal <= 10080)) {
      throw Error("Prepared ride goal must be 1–10,080 minutes or null.");
    }
    if (!Array.isArray(p.splits) || p.splits.length > 250) {
      throw Error("Prepared ride checkpoints are invalid.");
    }
    const routeName =
      typeof record.routeName === "string" && record.routeName.trim()
        ? record.routeName.trim().slice(0, 120)
        : "Prepared route";
    const allowedEventStatuses = ["unavailable", "offline", "stale", "loaded_manual"];
    const eventStatus = allowedEventStatuses.includes(record.eventStatus)
      ? record.eventStatus
      : "unavailable";
    return {
      format: "scout-offline-ride-1",
      routeName,
      savedAt: typeof record.savedAt === "string" ? record.savedAt : null,
      points: record.points.map((pt) => ({ lat: pt.lat, lon: pt.lon })),
      totalKm: record.totalKm,
      track: typeof record.track === "string" ? record.track : "",
      pacing: {
        format: "scout-pacing-1",
        track: typeof p.track === "string" ? p.track : "",
        speed: p.speed,
        goal: p.goal,
        splits: p.splits.map((s) => ({
          km: s.km,
          minutes: s.minutes,
          speed: s.speed,
        })),
      },
      eventStatus,
      eventCheckedAt:
        typeof record.eventCheckedAt === "string" ? record.eventCheckedAt : null,
    };
  }

  function isAvailable() {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!isAvailable()) {
        reject(Error("Offline device storage (IndexedDB) is unavailable in this browser."));
        return;
      }
      let request;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(err);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || Error("Could not open offline ride storage."));
      request.onblocked = () => reject(Error("Offline ride storage is blocked by another open tab."));
    });
  }

  async function withStore(mode, fn) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        let result;
        const req = fn(store);
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => reject(req.error || Error("Offline storage request failed."));
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error || Error("Offline storage transaction failed."));
        tx.onabort = () => reject(tx.error || Error("Offline storage transaction aborted."));
      });
    } finally {
      db.close();
    }
  }

  async function savePreparedRide(record) {
    const clean = validatePreparedRide(record);
    await withStore("readwrite", (store) => {
      // A replacement route must never restore the previous ride's progress.
      store.delete(PROGRESS_KEY);
      return store.put(clean, ACTIVE_KEY);
    });
    return clean;
  }

  async function loadPreparedRide() {
    if (!isAvailable()) {
      return { status: "unavailable", ride: null, message: "Offline storage (IndexedDB) is unavailable in this browser." };
    }
    try {
      const raw = await withStore("readonly", (store) => store.get(ACTIVE_KEY));
      if (!raw) {
        return { status: "empty", ride: null, message: "No prepared ride saved on this device." };
      }
      const ride = validatePreparedRide(raw);
      return { status: "saved", ride, message: "Prepared ride loaded from device storage." };
    } catch (err) {
      return {
        status: "incomplete",
        ride: null,
        message: "Saved ride is incomplete or unreadable. Re-prepare using your GPX and pacing JSON.",
        error: err?.message || String(err),
      };
    }
  }

  async function forgetRide() {
    if (!isAvailable()) return;
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        store.delete(ACTIVE_KEY);
        store.delete(PROGRESS_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || Error("Failed to clear offline ride storage."));
      });
    } finally {
      db.close();
    }
  }

  // Opt-in crash recovery only; never called unless the user enables the toggle.
  async function saveRecoveryProgress(progress) {
    if (!isAvailable()) return false;
    await withStore("readwrite", (store) => store.put(progress, PROGRESS_KEY));
    return true;
  }

  async function loadRecoveryProgress() {
    if (!isAvailable()) return null;
    try {
      return (await withStore("readonly", (store) => store.get(PROGRESS_KEY))) || null;
    } catch {
      return null;
    }
  }

  async function clearRecoveryProgress() {
    if (!isAvailable()) return;
    await withStore("readwrite", (store) => store.delete(PROGRESS_KEY));
  }

  return {
    DB_NAME,
    validatePreparedRide,
    isAvailable,
    savePreparedRide,
    loadPreparedRide,
    forgetRide,
    saveRecoveryProgress,
    loadRecoveryProgress,
    clearRecoveryProgress,
  };
})();

if (typeof module !== "undefined") module.exports = offlineRideStore;
