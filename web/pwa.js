"use strict";
// Registers the relative-scoped Service Worker and handles non-disruptive updates.
(() => {
  if (!("serviceWorker" in navigator)) return;
  if (!["http:", "https:"].includes(location.protocol)) return;

  function showUpdateBanner(worker) {
    const banner = document.getElementById("swUpdateBanner");
    const button = document.getElementById("swReloadBtn");
    if (!banner || !button) return;
    banner.hidden = false;
    button.onclick = () => {
      button.disabled = true;
      worker.postMessage({ type: "SKIP_WAITING" });
    };
    navigator.serviceWorker.addEventListener(
      "controllerchange",
      () => {
        location.reload();
      },
      { once: true }
    );
  }

  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js", { scope: "./" })
      .then((reg) => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          showUpdateBanner(reg.waiting);
        }
        reg.addEventListener("updatefound", () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              // Do not force-reload during an active ride; let the rider choose.
              showUpdateBanner(installing);
            }
          });
        });
      })
      .catch(() => {
        const note = document.getElementById("swStatus");
        if (note) note.textContent = "Offline app caching unavailable in this browser context.";
      });
  });
})();
