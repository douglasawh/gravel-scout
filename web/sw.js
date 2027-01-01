"use strict";
// Versioned Service Worker with a strict static app-shell allowlist.
// NEVER blanket-cache: API responses, keys, OAuth requests, location data,
// model requests, event queries, and private files are excluded by design.
const CACHE_PREFIX = "gravel-scout-shell-";
const CACHE_NAME = CACHE_PREFIX + "v1";

const SHELL_FILES = [
  "./ride.html",
  "./ride.js",
  "./ride.css",
  "./ride-metrics.js",
  "./offline-ride.js",
  "./pwa.js",
  "./events.js",
  "./route-match.js",
  "./style.css",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
];

// Resolve allowlisted paths relative to the registration scope so the app
// works cleanly when self-hosted at root or under a subdirectory.
const SHELL_URLS = SHELL_FILES.map((path) => new URL(path, self.registration.scope));
const SHELL_PATHNAMES = new Set(SHELL_URLS.map((url) => url.pathname));

const EXCLUDED_PATTERNS = [
  /\/api\//i,
  /oauth/i,
  /ticketmaster/i,
  /open-meteo/i,
  /ridewithgps/i,
  /openstreetmap/i,
  /strava/i,
  /assess/i,
  /token|apikey|key=/i,
  /\.gpx$/i,
  /gravel-pacing/i,
];

function isAllowlistedRequest(request) {
  if (request.method !== "GET") return false;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (url.origin !== self.location.origin) return false;
  if (url.search !== "" || url.hash !== "") return false;
  if (EXCLUDED_PATTERNS.some((re) => re.test(url.pathname))) return false;
  return SHELL_PATHNAMES.has(url.pathname);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_URLS.map((u) => u.href)))
  );
  // Intentionally do NOT call skipWaiting() automatically so updates never
  // disrupt an active ride mid-session.
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  // Pass everything outside the explicit static shell allowlist straight
  // through to the network without reading or writing Cache Storage.
  if (!isAllowlistedRequest(request)) return;

  const normalizedUrl = new URL(request.url);
  normalizedUrl.search = "";
  normalizedUrl.hash = "";

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(normalizedUrl.href);
      if (cached) return cached;
      // Only populate cache if somehow missing and strictly allowlisted.
      const response = await fetch(request);
      if (response && response.ok && response.type === "basic") {
        cache.put(normalizedUrl.href, response.clone());
      }
      return response;
    })
  );
});
