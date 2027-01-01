"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const button = $("checkOffline");
  const install = $("installRide");
  let prompt;
  let serial = 0;
  let repair = false;

  const installed = () => {
    install.hidden = true;
    $("installHint").hidden = true;
    prompt = null;
  };
  if (matchMedia("(display-mode: standalone)").matches) installed();
  window.addEventListener("appinstalled", installed);
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    prompt = event;
    install.hidden = false;
  });
  install.onclick = async () => {
    const current = prompt;
    install.hidden = true;
    prompt = null;
    if (current) {
      try { await current.prompt(); }
      catch { $("installHint").hidden = false; }
    }
  };

  function show(state, title, note, action = "Check") {
    $("offlineCheck").dataset.state = state;
    $("offlineTitle").textContent = title;
    $("swStatus").textContent = note;
    button.textContent = action;
    repair = action === "Repair";
    button.disabled = state === "checking";
  }

  function checkShell(worker, restore) {
    return new Promise(resolve => {
      const channel = new MessageChannel();
      const done = value => {
        clearTimeout(timer);
        channel.port1.close();
        resolve(value);
      };
      const timer = setTimeout(() => done(null), restore ? 20000 : 5000);
      channel.port1.onmessage = event => done(event.data.ready);
      worker.postMessage({type: "CHECK_SHELL", repair: restore}, [channel.port2]);
    });
  }

  function offerUpdate(worker) {
    $("swUpdateBanner").hidden = false;
    $("swReloadBtn").onclick = () => {
      $("swReloadBtn").disabled = true;
      navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), {once:true});
      worker.postMessage({type: "SKIP_WAITING"});
    };
  }

  let pending;
  async function registration() {
    const sw = navigator.serviceWorker;
    const options = {scope: "./"};
    const reg = await sw.getRegistration("./");
    // An installed worker can check its own cache even with the server stopped.
    if (reg?.active && reg.scope === new URL("./", location.href).href) {
      if (navigator.onLine) reg.update().catch(() => {});
      return reg;
    }
    return sw.register("./sw.js", options);
  }

  async function check(restore = false) {
    if (location.protocol === "file:") {
      show("blocked", "Start the Ride Mode server", "Run python3 ride_server.py and open http://localhost:8741/ride.html. Direct file previews cannot load Ride Mode.");
      button.hidden = true;
      $("preparePanel").hidden = true;
      return;
    }
    const run = ++serial;
    if (!window.isSecureContext || !navigator.serviceWorker || !/^https?:$/.test(location.protocol)) {
      show("blocked", "Offline access unavailable", "Use HTTPS or localhost in a browser with service workers enabled.");
      return;
    }
    show("checking", restore ? "Repairing app files…" : "Checking offline access…", "Keep this page open.");
    try {
      pending ??= registration();
      const reg = await pending;
      if (run !== serial) return;
      const monitor = () => {
        if (reg.waiting) offerUpdate(reg.waiting);
        const worker = reg.installing || (!reg.active && reg.waiting);
        if (worker) worker.onstatechange = () => {
          if (worker.state === "installed" && reg.active) offerUpdate(worker);
          if (worker.state === "activated" || worker.state === "redundant") check();
        };
      };
      reg.onupdatefound = monitor;
      monitor();
      if (!reg.active) {
        if (!reg.installing && !reg.waiting) throw Error("Install failed");
        // A first activation can complete between state reads.
        navigator.serviceWorker.ready.then(() => { if (run === serial) check(); });
        setTimeout(() => {
          if (run === serial) {
            serial++;
            pending = null;
            show("blocked", "Setup incomplete", "Reconnect to the server and check again.");
          }
        }, 20000);
        return;
      }
      const [ready, saved] = await Promise.all([
        checkShell(reg.active, restore), offlineRideStore.loadPreparedRide()
      ]);
      if (run !== serial) return;
      if (ready === null) {
        show("blocked", "App update needed", "Reconnect and close all Ride Mode tabs, then reopen the app.");
      } else if (!ready) {
        show("blocked", "App files missing", "Reconnect to the original server and tap Repair.", "Repair");
      } else if (saved.status !== "saved") {
        show(saved.status === "empty" ? "empty" : "blocked", "App cached · no saved ride",
          saved.status === "empty" ? "Load and save your GPX below." : saved.message);
      } else if (!saved.ride.savedAt || saved.ride.savedAt !== $("storageStatusBanner").dataset.savedAt) {
        show("blocked", "Saved ride changed", "Reopen Ride Mode to check the saved route.");
      } else {
        show("ready", "Ready offline", "App files and saved ride verified.");
      }
    } catch {
      if (run !== serial) return;
      pending = null;
      show("blocked", "Offline access unverified", "Reconnect and check again. Allow site storage in this browser.");
    }
  }

  button.onclick = () => check(repair);
  window.addEventListener("ride-storage-change", () => check());
  window.addEventListener("online", () => check());
  window.addEventListener("offline", () => check());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) check();
  });
  check();
})();
