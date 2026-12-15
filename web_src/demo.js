/* Argent Intake online demo: starts the in-browser database (service worker),
   then boots the normal app. Adds a small banner with a Reset button. */
(function () {
  const domReady = new Promise((r) => document.readyState === "loading" ? document.addEventListener("DOMContentLoaded", r) : r());
  let failed = null;
  const swReady = (async () => {
    if (!("serviceWorker" in navigator)) throw new Error("This browser can't run the demo (service workers are turned off, e.g. in some private windows).");
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    if (!navigator.serviceWorker.controller) {
      await new Promise((res) => {
        navigator.serviceWorker.addEventListener("controllerchange", res, { once: true });
        setTimeout(res, 4000);
      });
    }
    if (!navigator.serviceWorker.controller) { location.reload(); await new Promise(() => {}); }
    // Warm up the database (first visit downloads and prepares it).
    const r = await fetch("/api/settings");
    if (!r.ok) throw new Error("The demo database could not start.");
  })().catch((e) => { failed = e; });

  function overlay(html) {
    let el = document.getElementById("demo-loading");
    if (!el) { el = document.createElement("div"); el.id = "demo-loading"; document.body.appendChild(el); }
    el.innerHTML = html;
    return el;
  }

  window.demoReady = function (fn) {
    domReady.then(async () => {
      const ld = overlay(`<div><div class="seal"><img src="/icon.svg" alt=""></div><b>Argent Intake</b><span>Preparing the demo...</span><i></i></div>`);
      await swReady;
      if (failed) { overlay(`<div><div class="seal"><img src="/icon.svg" alt=""></div><b>Argent Intake demo</b><span>${failed.message}</span></div>`); return; }
      ld.classList.add("done"); setTimeout(() => ld.remove(), 400);
      if (document.querySelector(".app")) banner();
      fn();
    });
  };

  function banner() {
    if (document.querySelector(".demo-banner")) return;
    const b = document.createElement("div");
    b.className = "demo-banner";
    b.innerHTML = `<span><b>Live demo</b> · Fictional example clients, saved only in this browser. Please don't enter real names, Medicare numbers or health information.</span>
      <span class="grow"></span><a href="https://github.com/Dotsong/argentintake" target="_blank" rel="noopener">Get the desktop app</a><button type="button" id="demo-reset">Reset demo</button>`;
    document.querySelector(".main").prepend(b);
    b.querySelector("#demo-reset").onclick = async () => {
      if (!confirm("Reset the demo? This removes your changes and restores the sample data.")) return;
      await fetch("/api/demo/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      location.hash = "#/"; location.reload();
    };
  }
})();
