// adblock-lite.js - a small Spotify ad blocker for Spicetify.
//
// v0.4.0 - adds a lazy settings panel (profile menu -> "Adblock Lite").
//
// Why this exists
//   The Marketplace "Adblockify" extension works, but it is heavier than an ad
//   blocker needs to be: at every launch it executes every rspack module to
//   find the internal ad clients, waits for those clients before injecting its
//   hide rule (so an ad can paint first), re-runs the full reconfigure
//   (playtime, spoof, disable every manager) on every slot event, and re-applies
//   writes unconditionally.
//
// What this does instead
//   1. Injects one CSS rule as soon as the script runs, using only stable
//      attributes (data-testid, ids, Spotify class names). No hashed classes,
//      no :has(), so it is live before the Home feed renders.
//   2. Waits (bounded, 10 s) for Spicetify.Platform.AdManagers and calls the
//      managers' own disable() hooks once.
//   3. Clears the ad slots once, then subscribes to each slot so an ad that
//      arrives later (track boundaries) is cleared when it is delivered. The
//      slot handler only clears; it never re-runs the full reconfigure.
//   4. Slot list comes from sp://ads/v1/slots (falls back to a static list).
//   5. Premium product-state spoof, negative playtime and feature-flag
//      overrides are each applied once, writing only what differs. A busy flag
//      swallows the echo of our own product-state write.
//   6. After startup, on idle, finds the ads Esperanto clients by scanning
//      module SOURCE text (no execution of unrelated modules), then uses them
//      for clearAllAds and a per-slot settings rewrite.
//   7. Settings panel: built only when opened, so it costs nothing at startup.
//      Every feature above has a toggle (all on by default), a pause-all
//      switch, the installed version and a copyable status report.
//
// What it deliberately does NOT do
//   - no execution of every webpack module, no MutationObserver, no interval
//     (the panel runs one 1 s refresh timer, only while it is open)
//   - no steady-state polling; everything is one-shot or event-driven
//   - no network requests, no file writes
//   - no CSS for other extensions or themes; it only adds its own rule
//   - no :has() rules or hashed class names (costly / stale every build)
//
// NOTE: this changes what Spotify's client believes about your plan (product
// state spoof, playtime, feature flags). That is against Spotify's terms of
// service. Each part can be switched off in the settings panel.
//
// Install:
//   Marketplace -> Extensions -> "Adblock Lite", or copy adblock-lite.js to
//   %APPDATA%\spicetify\Extensions\ and run
//     spicetify config extensions adblock-lite.js
//     spicetify apply
// Uninstall:
//   spicetify config extensions adblock-lite.js-
//   spicetify apply -n
// Remove the Marketplace "Adblockify" extension as well; running both is
// redundant and the settings panel warns when it detects it.
(function AdblockLite() {
  "use strict";
  if (window.__adblockLite) return;

  const VERSION = "0.4.0";
  const STYLE_ID = "adblock-lite-style";
  const PANEL_STYLE_ID = "adblock-lite-panel-style";
  const STORE_KEY = "adblock-lite:state";
  const ESPERANTO_DELAY_MS = 5000;

  // ------------------------------------------------------------ settings
  // All on by default. `live` = applies immediately; otherwise it is read at
  // startup and needs a Spotify reload to change.
  const DEFAULTS = {
    paused: false,
    css: true,
    managers: true,
    slots: true,
    spoof: true,
    playtime: true,
    flags: true,
    esperanto: true,
  };

  const SETTINGS = [
    {
      key: "css", live: true,
      label: "Hide ad elements (CSS)",
      desc: "Hides ad cards, billboards, sponsored units and upgrade buttons with one CSS rule.",
      tech: "Injects one <style> element built from stable data-testid, id and Spotify class selectors, plus a fixed height for the Home header so it does not collapse. No :has() rules and no hashed class names. Skip/like/dislike ad controls are never hidden.",
      risk: "A Spotify rename can make one selector stop matching; the rest keep working.",
    },
    {
      key: "managers", live: false,
      label: "Disable ad managers",
      desc: "Calls Spotify's own disable hook on its ad managers once at startup.",
      tech: "Uses Spicetify.Platform.AdManagers: audio, billboard, leaderboard, sponsored playlist, in-stream API, VTO and embedded ad managers. Also sets isNewAdsNpvEnabled to false. Each manager is handled once.",
      risk: "Low. If Spotify renames a manager it is skipped.",
    },
    {
      key: "slots", live: true,
      label: "Clear and watch ad slots",
      desc: "Clears every ad slot and clears any new ad the moment Spotify delivers it.",
      tech: "Reads the slot list from sp://ads/v1/slots (static fallback), clears each slot once, then subscribes to each slot with a 250 ms cooldown. The handler only clears and retries up to 5 times; it never re-runs the full setup.",
      risk: "Low. This is the main fix for audio ads that arrive between tracks.",
    },
    {
      key: "spoof", live: false,
      label: "Premium product-state spoof",
      desc: "Writes local product-state overrides so the client treats the account as premium.",
      tech: "putOverridesValues({ ads: \"0\", catalogue: \"premium\", product: \"premium\", type: \"premium\" }) once at startup and after a product-state change. A 2 s busy flag ignores the echo of our own write.",
      risk: "Changes how Spotify's client sees your plan. Against Spotify's terms of service.",
    },
    {
      key: "playtime", live: false,
      label: "Negative playtime write",
      desc: "Writes a large negative playtime so ad timers never reach their interval.",
      tech: "Posts -1e11 seconds to sp://ads/v1/testing/playtime (or the Testing client once loaded). Done once per launch.",
      risk: "Writes to a testing endpoint. Against Spotify's terms of service.",
    },
    {
      key: "flags", live: false,
      label: "Feature-flag overrides",
      desc: "Overrides four Spotify flags: upgrade prompts off, in-app messaging off, premium mini player on, Esperanto migration on.",
      tech: "Edits spicetify-exp-features in localStorage and RemoteConfigDebugAPI overrides for enableEsperantoMigration, enableInAppMessaging, hideUpgradeCTA and enablePremiumUserForMiniPlayer. Only values that differ are written.",
      risk: "Flag names can change between Spotify versions; a missing flag is skipped.",
    },
    {
      key: "esperanto", live: false,
      label: "Ad service clients and slot-settings rewrite",
      desc: "After startup, rewrites per-slot ad settings and calls clearAllAds.",
      tech: "On idle, 5 s after startup, scans module source text for spotify.ads.esperanto and executes only the matching modules. With the Settings client it sets each slot's endpoint to localhost, both intervals to 0 and the slot to disabled; with the Slots client it calls clearAllAds.",
      risk: "The most build-sensitive part. If the clients are not found it does nothing.",
    },
  ];

  function loadConfig() {
    const c = Object.assign({}, DEFAULTS);
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      for (const k of Object.keys(DEFAULTS)) if (typeof raw[k] === "boolean") c[k] = raw[k];
    } catch { /* corrupt or blocked storage: use defaults */ }
    return c;
  }
  function saveConfig() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(cfg)); } catch { /* ignore */ }
  }

  const cfg = loadConfig();
  let ranCfg = null; // snapshot of cfg when boot() ran; used for "reload needed"

  // ---------------------------------------------------------------- CSS
  const AD_SELECTORS = [
    // Home feed ad card / slot
    '[data-testid="home-ads-container"]',
    '[data-testid="home-ad-card"]',
    '[data-testid*="home-ad-"]',
    '[data-testid="home-ad-display-asset-fallback"]',
    '[data-testid="home-ad-video-asset"]',
    // Billboard / leaderboard / HPTO / signup
    '[data-testid*="hpto"]',
    '[data-testid="billboard-minimized"]',
    '[data-testid="billboard-image-link"]',
    '[data-testid="signup-bar"]',
    "#leaderboard-ad-element",
    "#view-billboard-ad",
    ".main-leaderboardComponent-container",
    ".sponsor-container",
    // Right-sidebar now-playing display ad
    '[data-testid="embedded-ad"]',
    '[data-testid*="embedded-ad"]',
    '[data-testid="ad-companion-card"]',
    '[data-testid*="ad-companion"]',
    // Video / canvas ad containers (whole units, not player controls)
    '[data-testid="canvas-ad-container"]',
    '[data-testid="canvas-ad-player"]',
    '[data-testid="standalone-video-ad-player"]',
    '[data-testid="video-player-ad-wrapper"]',
    // Sponsored playlist / recommendation units
    '[data-testid="sponsored-playlist-expand-video"]',
    '[data-testid="sponsored-playlist-cover-art-fallback"]',
    '[data-testid="sponsored-recommendation-modal-trigger"]',
    // Leftover ad survey units
    '[data-testid="survey-ad"]',
    '[data-testid="advertisement"]',
    // Premium upsells
    ".main-topBar-UpgradeButton",
    'a[href^="https://www.spotify.com/premium"]',
  ];

  // Never hide these: hiding a skip/control button would trap the user in an
  // ad rather than remove it.
  //   skippable-ad-skip-button, skippable-ad-circle-timer, skippable-ad-delay,
  //   button-like-ad, button-dislike-ad, ad-controls

  // Keeps the Home header from collapsing once the ad above it is hidden.
  const EXTRA_CSS = ".main-home-homeHeader{height:256px !important;}";

  function cssEscape(value) {
    return String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  }

  function premiumSelectors() {
    const out = [];
    try {
      const label = window.Spicetify && Spicetify.Locale && Spicetify.Locale.get("upgrade.tooltip.title");
      if (label) {
        const q = cssEscape(label);
        out.push('button[title="' + q + '"]', 'button[aria-label="' + q + '"]');
      }
    } catch { /* locale may not be up yet; the static selectors still work */ }
    return out;
  }

  function injectCSS() {
    if (!cfg.css || cfg.paused) return;
    if (document.getElementById(STYLE_ID)) return;
    try {
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent =
        AD_SELECTORS.concat(premiumSelectors()).join(",") + "{display:none !important;}" + EXTRA_CSS;
      (document.head || document.documentElement).appendChild(style);
    } catch { /* head may not exist yet; the DOMContentLoaded retry handles it */ }
  }

  function removeCSS() {
    const s = document.getElementById(STYLE_ID);
    if (s) s.remove();
  }

  injectCSS();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", injectCSS, { once: true });
  }

  // ------------------------------------------------------------- state
  const handled = new WeakSet();
  const subscriptions = []; // product-state subscriptions
  const slotSubs = [];      // per-slot subscriptions (cancellable)
  const subscribed = new Set();
  const lastClear = new Map();
  const retries = new Map();
  const stats = { cleared: 0, clearErrors: 0, passes: 0, slotEvents: 0, spoofs: 0 };
  const startedAt = Date.now();
  const MAX_TRIES = 100; // 100 x 100 ms = 10 s, startup only
  const SLOT_COOLDOWN_MS = 250; // clearSlot may re-emit the slot
  const MAX_SLOT_RETRIES = 5;

  let pending = 0;
  let booted = false;
  let productWatched = false;

  // Fallback slot ids from Spotify's own ads enum.
  const AD_SLOT_IDS = [
    "stream",
    "preroll",
    "hpto",
    "leaderboard",
    "embedded-npv",
    "embedded-playlist",
    "embedded-playlist-leavebehind",
    "podcast-preroll",
    "podcast-postroll",
    "podcast-midroll-1",
    "podcast-midroll-2",
    "podcast-midroll-3",
    "podcast-midroll-4",
    "podcast-midroll-5",
    "podcast-creator-sponsorship-1",
    "podcast-creator-sponsorship-2",
  ];

  // ------------------------------------------------------- manager disable
  function disableManager(manager, method) {
    if (!manager || typeof manager !== "object" || handled.has(manager)) return;
    const fn = manager[method || "disable"];
    if (typeof fn !== "function") return;
    handled.add(manager);
    try {
      const out = fn.call(manager);
      if (out && typeof out.catch === "function") out.catch(() => {});
    } catch { /* a manager that is not ready disables nothing */ }
  }

  function connector(A) {
    try { return A.audio && A.audio.inStreamApi && A.audio.inStreamApi.adsCoreConnector; } catch { return null; }
  }

  // ----------------------------------------------------------- slot ids
  let slotIdsPromise = null;
  function getSlotIds() {
    if (slotIdsPromise) return slotIdsPromise;
    slotIdsPromise = (async () => {
      try {
        if (esperanto.slots && typeof esperanto.slots.getSlots === "function") {
          const r = await esperanto.slots.getSlots();
          const ids = (r && r.adSlots || []).map((s) => s.slotId || s.slot_id).filter(Boolean);
          if (ids.length) return ids;
        }
      } catch { /* fall through */ }
      try {
        const r = await Spicetify.CosmosAsync.get("sp://ads/v1/slots");
        const list = Array.isArray(r) ? r : (r && (r.adSlots || r.slots)) || [];
        const ids = list.map((s) => s.slotId || s.slot_id).filter(Boolean);
        if (ids.length) return ids;
      } catch { /* fall through */ }
      return AD_SLOT_IDS;
    })();
    return slotIdsPromise;
  }

  // ------------------------------------------------------ clearing slots
  function clearAdSlots(A, ids) {
    const conn = connector(A);
    if (!conn) return;
    if (stats.passes++) return; // one pass is enough; product-state changes reset it
    for (const id of ids) {
      for (const fn of ["clearSlot", "clearAvailableAds"]) {
        try {
          if (typeof conn[fn] !== "function") continue;
          const out = conn[fn](id);
          if (out && typeof out.then === "function") {
            out.then(() => { stats.cleared++; }, () => { stats.clearErrors++; });
          } else {
            stats.cleared++;
          }
        } catch { stats.clearErrors++; }
      }
      clearAllAds(id);
    }
  }

  function clearAllAds(id) {
    const s = esperanto.slots;
    if (!s || typeof s.clearAllAds !== "function") return;
    try {
      const out = s.clearAllAds({ slotId: id });
      if (out && typeof out.catch === "function") out.catch(() => { stats.clearErrors++; });
    } catch { stats.clearErrors++; }
  }

  // Lightweight per-slot handler: clear only. No reconfigure, no spoof.
  function onSlot(conn, id) {
    if (cfg.paused || !cfg.slots) return;
    stats.slotEvents++;
    const now = performance.now();
    if (now - (lastClear.get(id) || 0) < SLOT_COOLDOWN_MS) return;
    lastClear.set(id, now);
    try {
      if (typeof conn.clearSlot === "function") conn.clearSlot(id);
      clearAllAds(id);
      retries.delete(id);
    } catch {
      stats.clearErrors++;
      const n = (retries.get(id) || 0) + 1;
      retries.set(id, n);
      if (n <= MAX_SLOT_RETRIES) {
        lastClear.delete(id);
        setTimeout(() => onSlot(conn, id), 1000);
      } else {
        retries.delete(id);
      }
    }
  }

  function subscribeSlots(A, ids) {
    const conn = connector(A);
    if (!conn || typeof conn.subscribeToSlot !== "function") return;
    for (const id of ids) {
      if (subscribed.has(id)) continue;
      subscribed.add(id);
      try {
        const sub = conn.subscribeToSlot(id, () => onSlot(conn, id));
        if (sub) slotSubs.push(sub);
      } catch { subscribed.delete(id); }
    }
  }

  function cancelSlotSubs() {
    for (const s of slotSubs) {
      try {
        if (s && typeof s.cancel === "function") s.cancel();
        else if (s && typeof s.unsubscribe === "function") s.unsubscribe();
      } catch { /* ignore */ }
    }
    slotSubs.length = 0;
    subscribed.clear();
  }

  // ----------------------------------------------- product state spoof
  const WANT_STATE = { ads: "0", catalogue: "premium", product: "premium", type: "premium" };
  let spoofBusy = false;

  function productStateApi() {
    try {
      const P = Spicetify.Platform;
      return (P.UserAPI && (P.UserAPI._product_state || P.UserAPI._product_state_service)) ||
        (P.ProductStateAPI && P.ProductStateAPI.productStateApi) || null;
    } catch { return null; }
  }

  async function spoofOnce() {
    if (spoofBusy) return;
    spoofBusy = true;
    try {
      const api = productStateApi();
      if (api && typeof api.putOverridesValues === "function") {
        await api.putOverridesValues({ pairs: WANT_STATE });
        stats.spoofs++;
      }
    } catch { /* ignore */ }
    setTimeout(() => { spoofBusy = false; }, 2000); // swallow our own echo
  }

  let playtimeDone = false;
  async function playtimeOnce() {
    if (playtimeDone) return;
    playtimeDone = true;
    try {
      if (esperanto.testing && typeof esperanto.testing.addPlaytime === "function") {
        await esperanto.testing.addPlaytime({ seconds: -1e11 });
      } else {
        await Spicetify.CosmosAsync.post("sp://ads/v1/testing/playtime", { value: -1e11 });
      }
    } catch { playtimeDone = false; }
  }

  // ------------------------------------------------------ feature flags
  const FLAGS = {
    enableEsperantoMigration: true,
    enableInAppMessaging: false,
    hideUpgradeCTA: true,
    enablePremiumUserForMiniPlayer: true,
  };

  function applyFlags() {
    try {
      const raw = localStorage.getItem("spicetify-exp-features");
      const f = JSON.parse(raw || "{}");
      let dirty = false;
      for (const k of Object.keys(FLAGS)) {
        if (f[k] && typeof f[k].value !== "undefined" && f[k].value !== FLAGS[k]) {
          f[k].value = FLAGS[k];
          dirty = true;
        }
      }
      if (dirty) localStorage.setItem("spicetify-exp-features", JSON.stringify(f));
    } catch { /* ignore */ }

    try {
      const P = Spicetify.Platform;
      const R = P && P.RemoteConfigDebugAPI;
      if (R && R.getProperties && R.setOverride) {
        R.getProperties().then((props) => {
          for (const name of Object.keys(FLAGS)) {
            const value = FLAGS[name];
            const p = props.find((x) => x && x.source === "web" && x.type === "boolean" && x.name === name);
            if (p && p.localValue !== value) {
              R.setOverride({ ref: p, value }, { autoRunOverrideEffects: true });
            }
          }
        }).catch(() => {});
      } else if (R && R.setOverride) {
        for (const name of Object.keys(FLAGS)) {
          R.setOverride({ source: "web", type: "boolean", name }, FLAGS[name]);
        }
      } else if (Spicetify.RemoteConfigResolver && typeof Spicetify.createInternalMap === "function") {
        Spicetify.RemoteConfigResolver.value.setOverrides(Spicetify.createInternalMap(FLAGS));
      }
    } catch { /* ignore */ }
  }

  // -------------------------------------------- lazy Esperanto clients
  // Finds the ads Esperanto service classes by scanning module source text and
  // executing ONLY the modules that mention them (a few dozen, not thousands).
  const esperanto = { loaded: false, slots: null, settings: null, testing: null };
  let esperantoPromise = null;

  function idle(fn) {
    if (typeof requestIdleCallback === "function") requestIdleCallback(fn, { timeout: 4000 });
    else setTimeout(fn, 0);
  }

  function chunkQueue() {
    return window.rspackChunk || window.webpackChunkclient_web || window.rspackChunkclient_web;
  }

  function scanEsperantoModules() {
    const q = chunkQueue();
    if (!q) return [];
    let req;
    try { req = q.push([[Symbol()], {}, (r) => r]); } catch { return []; }
    if (!req || !req.m) return [];
    const out = [];
    for (const id in req.m) {
      try {
        if (!String(req.m[id]).includes("spotify.ads.esperanto")) continue; // text check only
        out.push(req(id));
      } catch { /* module failed to evaluate; skip */ }
    }
    return out;
  }

  function collectCandidates(mods) {
    const found = [];
    for (const m of mods) {
      if (!m) continue;
      if (typeof m === "function" || typeof m === "object") {
        found.push(m);
        try {
          for (const v of Object.values(m)) {
            if (v && (typeof v === "function" || typeof v === "object")) found.push(v);
          }
        } catch { /* exotic export object */ }
      }
    }
    return found;
  }

  function loadEsperanto() {
    if (esperantoPromise) return esperantoPromise;
    esperantoPromise = new Promise((resolve) => {
      idle(() => {
        try {
          const api = productStateApi();
          const transport = api && api.transport;
          const cands = collectCandidates(scanEsperantoModules());
          const byId = (...ids) => cands.find((c) => c && ids.includes(c.SERVICE_ID));
          const make = (Ctor) => { try { return Ctor && transport ? new Ctor(transport) : null; } catch { return null; } };

          esperanto.slots = make(byId("spotify.ads.esperanto.slots.proto.Slots", "spotify.ads.esperanto.proto.Slots"));
          esperanto.testing = make(byId("spotify.ads.esperanto.testing.proto.Testing", "spotify.ads.esperanto.proto.Testing"));

          const existing = cands.find((c) => c && c.settingsClient);
          if (existing) {
            esperanto.settings = existing.settingsClient;
          } else {
            esperanto.settings = make(byId("spotify.ads.esperanto.settings.proto.Settings", "spotify.ads.esperanto.proto.Settings"));
          }
        } catch { /* leave clients null; everything else still works */ }
        esperanto.loaded = true;
        resolve(esperanto);
      });
    });
    return esperantoPromise;
  }

  function usesBigIntTimeInterval() {
    try {
      const [a = 0, b = 0, c = 0] = Spicetify.Platform.version.split(".").map((n) => parseInt(n, 10));
      if (a > 1) return true;
      if (a < 1) return false;
      if (b > 2) return true;
      if (b < 2) return false;
      return c >= 82;
    } catch { return false; }
  }

  // Per-slot settings: endpoint to localhost, intervals 0, slot disabled.
  async function rewriteSlotSettings(ids) {
    const s = esperanto.settings;
    if (!s) return;
    const zero = usesBigIntTimeInterval() ? BigInt(0) : "0";
    for (const id of ids) {
      try {
        await s.updateAdServerEndpoint({ slotIds: [id], url: "http://localhost/no/thanks" });
        await s.updateStreamTimeInterval({ slotId: id, timeInterval: zero });
        await s.updateSlotEnabled({ slotId: id, enabled: false });
        await s.updateDisplayTimeInterval({ slotId: id, timeInterval: zero });
      } catch { /* method missing on this build; move on */ }
    }
  }

  function esperantoPass() {
    loadEsperanto().then(() =>
      getSlotIds().then((ids) => {
        for (const id of ids) clearAllAds(id);
        return rewriteSlotSettings(ids);
      })
    ).catch(() => {});
  }

  // ------------------------------------------------------------- boot
  function slotPass(A) {
    getSlotIds().then((ids) => {
      if (cfg.paused || !cfg.slots) return;
      clearAdSlots(A, ids);
      subscribeSlots(A, ids);
    });
  }

  function boot(A) {
    ranCfg = Object.assign({}, cfg);
    if (cfg.slots) slotPass(A);
    if (cfg.playtime) playtimeOnce();
    if (cfg.spoof) spoofOnce();
    if (cfg.flags) applyFlags();
    if (cfg.esperanto) setTimeout(esperantoPass, ESPERANTO_DELAY_MS);
  }

  function applyManagers() {
    if (cfg.paused) return;
    let A = null;
    try { A = window.Spicetify && Spicetify.Platform && Spicetify.Platform.AdManagers; } catch { A = null; }

    if (!A || !A.audio) {
      if (pending++ < MAX_TRIES) setTimeout(applyManagers, 100);
      return;
    }

    if (cfg.managers) {
      disableManager(A.audio);
      try { A.audio.isNewAdsNpvEnabled = false; } catch { /* ignore */ }
      disableManager(A.billboard);
      disableManager(A.leaderboard, "disableLeaderboard");
      disableManager(A.sponsoredPlaylist);
      disableManager(A.inStreamApi);
      if (A.vto) {
        disableManager(A.vto.manager);
        try { A.vto.isNewAdsNpvEnabled = false; } catch { /* ignore */ }
      }
      if (A.embeddedAd) disableManager(A.embeddedAd.embeddedAdManager);
    }

    if (!booted) {
      booted = true;
      boot(A);
    } else if (cfg.slots) {
      slotPass(A);
    }

    if (!productWatched) {
      productWatched = true;
      watchProductState(A);
    }
  }

  // Re-run when Spotify changes the product state (login, plan change, manager
  // rebuilt). Event-driven. Ignores the initial emit and our own spoof echo.
  function onProductChange() {
    if (cfg.paused) return;
    if (Date.now() - startedAt < 3000) return;
    if (spoofBusy) return;
    stats.passes = 0;
    if (cfg.spoof) spoofOnce();
    applyManagers();
  }

  function watchProductState(A) {
    const api = productStateApi();
    if (api && typeof api.subValues === "function") {
      try {
        const sub = api.subValues({ keys: ["ads", "catalogue", "product", "type"] }, onProductChange);
        if (sub) subscriptions.push(sub);
        return;
      } catch { /* fall back to the connector below */ }
    }
    const conn = connector(A);
    if (!conn || typeof conn.subscribeToProductState !== "function") return;
    for (const key of ["ads", "product"]) {
      try {
        const sub = conn.subscribeToProductState(key, onProductChange);
        if (sub) subscriptions.push(sub);
      } catch { /* key not present on this build */ }
    }
  }

  // Applies a settings change. CSS and slot watching switch live; the rest are
  // read at startup (the panel says so and offers a reload).
  function setOption(key, value) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULTS, key)) return;
    cfg[key] = !!value;
    saveConfig();
    if (key === "css" || key === "paused") {
      if (cfg.css && !cfg.paused) injectCSS(); else removeCSS();
    }
    if (key === "slots" || key === "paused") {
      if (cfg.paused || !cfg.slots) {
        cancelSlotSubs();
      } else {
        pending = 0;
        stats.passes = 0;
        applyManagers();
      }
    }
    if (key === "paused" && !cfg.paused) {
      pending = 0;
      applyManagers();
    }
  }

  function needsReload() {
    if (!booted || !ranCfg) return false;
    if (cfg.paused) return true; // writes already made stay until a reload
    for (const s of SETTINGS) if (!s.live && cfg[s.key] !== ranCfg[s.key]) return true;
    return false;
  }

  // ----------------------------------------------------- settings panel
  // Nothing below runs until the person opens the panel.
  function adblockifyDetected() {
    try { return !!document.querySelector("style.adblockify"); } catch { return false; }
  }

  function managerNames() {
    try {
      const A = Spicetify.Platform && Spicetify.Platform.AdManagers;
      return A ? Object.keys(A) : [];
    } catch { return []; }
  }

  function statusRows() {
    const e = esperanto;
    return [
      ["Installed version", VERSION],
      ["Spotify", (window.Spicetify && Spicetify.Platform && Spicetify.Platform.version) || "unknown"],
      ["Spicetify", (window.Spicetify && Spicetify.version) || "unknown"],
      ["Ad managers found", String(managerNames().length)],
      ["Slots watched", String(subscribed.size)],
      ["Slot events seen", String(stats.slotEvents)],
      ["Slot clears", stats.cleared + " ok, " + stats.clearErrors + " errors"],
      ["Product-state writes", String(stats.spoofs)],
      ["Ad service clients", e.loaded ? ("slots " + yn(e.slots) + ", settings " + yn(e.settings) + ", testing " + yn(e.testing)) : (cfg.esperanto ? "not loaded yet" : "off")],
    ];
  }
  function yn(v) { return v ? "yes" : "no"; }

  function reportText() {
    const lines = ["Adblock Lite " + VERSION];
    for (const [k, v] of statusRows().slice(1)) lines.push(k + ": " + v);
    lines.push("Adblockify detected: " + yn(adblockifyDetected()));
    lines.push("Settings: " + JSON.stringify(cfg));
    lines.push("Managers: " + managerNames().join(", "));
    return lines.join("\n");
  }

  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    } catch { /* fall through */ }
    try {
      const P = Spicetify.Platform;
      if (P && P.ClipboardAPI && P.ClipboardAPI.copy) return P.ClipboardAPI.copy(text);
    } catch { /* ignore */ }
    return Promise.reject(new Error("no clipboard"));
  }

  function h(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function ensurePanelStyle() {
    if (document.getElementById(PANEL_STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = PANEL_STYLE_ID;
    s.textContent =
      ".abl-root{display:flex;flex-direction:column;gap:16px;color:var(--spice-text,#fff);font-size:14px;min-width:min(560px,80vw)}" +
      ".abl-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}" +
      ".abl-ver{font-weight:700;font-size:16px}" +
      ".abl-sub{color:var(--spice-subtext,#b3b3b3);font-size:12px}" +
      ".abl-warn{padding:10px 12px;border-radius:8px;background:rgba(255,170,0,.15);border:1px solid rgba(255,170,0,.5)}" +
      ".abl-card{display:flex;flex-direction:column;gap:12px;padding:12px;border-radius:8px;background:var(--spice-card,rgba(255,255,255,.06))}" +
      ".abl-row{display:flex;gap:12px;align-items:flex-start}" +
      ".abl-row input{margin-top:3px;width:16px;height:16px;flex:none;accent-color:var(--spice-button,#1db954)}" +
      ".abl-row .abl-body{display:flex;flex-direction:column;gap:3px;min-width:0}" +
      ".abl-label{font-weight:600}" +
      ".abl-tag{margin-left:8px;font-size:11px;font-weight:400;color:var(--spice-subtext,#b3b3b3);border:1px solid currentColor;border-radius:10px;padding:0 6px}" +
      ".abl-risk{font-size:12px;color:var(--spice-subtext,#b3b3b3)}" +
      ".abl-root details summary{cursor:pointer;font-size:12px;color:var(--spice-subtext,#b3b3b3)}" +
      ".abl-root details p{margin:6px 0 0;font-size:12px;line-height:1.4}" +
      ".abl-status{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;font-size:12px}" +
      ".abl-status span:nth-child(odd){color:var(--spice-subtext,#b3b3b3)}" +
      ".abl-btns{display:flex;gap:8px;flex-wrap:wrap}" +
      ".abl-btn{cursor:pointer;border:1px solid var(--spice-subtext,#b3b3b3);background:transparent;color:inherit;border-radius:16px;padding:6px 14px;font:inherit}" +
      ".abl-btn:hover{border-color:var(--spice-text,#fff)}" +
      ".abl-btn.abl-primary{background:var(--spice-button,#1db954);border-color:transparent;color:var(--spice-main,#000);font-weight:600}" +
      ".abl-reload{display:none}" +
      ".abl-reload.abl-on{display:block}";
    (document.head || document.documentElement).appendChild(s);
  }

  function buildPanel(root) {
    root.textContent = "";
    const inputs = {};

    // Header with the installed version.
    const head = h("div", "abl-head");
    head.appendChild(h("div", "abl-ver", "Adblock Lite v" + VERSION));
    head.appendChild(h("div", "abl-sub", "Installed version " + VERSION));
    root.appendChild(head);

    if (adblockifyDetected()) {
      root.appendChild(h("div", "abl-warn",
        "Adblockify appears to be running as well. Both do the same job, so remove one of them in Marketplace to avoid duplicate work."));
    }

    const reload = h("div", "abl-warn abl-reload",
      "Some changes only apply after Spotify restarts. Spotify can be reloaded with the button below.");
    root.appendChild(reload);

    // Pause all + settings
    const card = h("div", "abl-card");
    const pauseRow = h("label", "abl-row");
    const pauseIn = document.createElement("input");
    pauseIn.type = "checkbox";
    pauseIn.checked = cfg.paused;
    pauseIn.addEventListener("change", () => { setOption("paused", pauseIn.checked); refresh(); });
    inputs.paused = pauseIn;
    const pauseBody = h("div", "abl-body");
    pauseBody.appendChild(h("span", "abl-label", "Pause all"));
    pauseBody.appendChild(h("span", "abl-risk",
      "Removes the CSS rule and stops watching slots right now. Product-state, playtime and flag writes already made stay until Spotify reloads. Your choices below are kept."));
    pauseRow.appendChild(pauseIn);
    pauseRow.appendChild(pauseBody);
    card.appendChild(pauseRow);
    root.appendChild(card);

    const list = h("div", "abl-card");
    for (const s of SETTINGS) {
      const row = h("label", "abl-row");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = cfg[s.key];
      input.addEventListener("change", () => { setOption(s.key, input.checked); refresh(); });
      inputs[s.key] = input;

      const body = h("div", "abl-body");
      const title = h("span", "abl-label", s.label);
      title.appendChild(h("span", "abl-tag", s.live ? "applies now" : "applies after reload"));
      body.appendChild(title);
      body.appendChild(h("span", null, s.desc));
      body.appendChild(h("span", "abl-risk", s.risk));
      const det = document.createElement("details");
      det.addEventListener("click", (ev) => ev.stopPropagation());
      det.appendChild(h("summary", null, "What this changes technically"));
      det.appendChild(h("p", null, s.tech));
      body.appendChild(det);

      row.appendChild(input);
      row.appendChild(body);
      list.appendChild(row);
    }
    root.appendChild(list);

    // Status
    const statusCard = h("div", "abl-card");
    statusCard.appendChild(h("div", "abl-label", "Status"));
    const status = h("div", "abl-status");
    statusCard.appendChild(status);
    root.appendChild(statusCard);

    // Buttons
    const btns = h("div", "abl-btns");
    const reloadBtn = h("button", "abl-btn abl-primary", "Reload Spotify");
    reloadBtn.type = "button";
    reloadBtn.addEventListener("click", () => { try { location.reload(); } catch { /* ignore */ } });
    const copyBtn = h("button", "abl-btn", "Copy report");
    copyBtn.type = "button";
    copyBtn.addEventListener("click", () => {
      copyText(reportText()).then(
        () => { copyBtn.textContent = "Copied"; setTimeout(() => { copyBtn.textContent = "Copy report"; }, 1500); },
        () => { copyBtn.textContent = "Copy failed"; setTimeout(() => { copyBtn.textContent = "Copy report"; }, 1500); }
      );
    });
    const resetBtn = h("button", "abl-btn", "Reset to defaults");
    resetBtn.type = "button";
    resetBtn.addEventListener("click", () => {
      for (const k of Object.keys(DEFAULTS)) {
        if (cfg[k] !== DEFAULTS[k]) setOption(k, DEFAULTS[k]);
      }
      buildPanel(root);
    });
    btns.appendChild(reloadBtn);
    btns.appendChild(copyBtn);
    btns.appendChild(resetBtn);
    root.appendChild(btns);

    function refresh() {
      status.textContent = "";
      for (const [k, v] of statusRows()) {
        status.appendChild(h("span", null, k));
        status.appendChild(h("span", null, v));
      }
      reload.classList.toggle("abl-on", needsReload());
    }
    refresh();

    // One refresh per second, only while the panel is open.
    const timer = setInterval(() => {
      if (!root.isConnected) { clearInterval(timer); return; }
      refresh();
    }, 1000);
  }

  function openPanel() {
    try {
      const PM = window.Spicetify && Spicetify.PopupModal;
      if (!PM || typeof PM.display !== "function") return;
      ensurePanelStyle();
      const root = h("div", "abl-root");
      buildPanel(root);
      PM.display({ title: "Adblock Lite", content: root, isLarge: true });
    } catch { /* panel is optional; blocking keeps working without it */ }
  }

  function registerMenu(tries) {
    try {
      if (window.Spicetify && Spicetify.Menu && Spicetify.Menu.Item && Spicetify.PopupModal) {
        new Spicetify.Menu.Item("Adblock Lite", false, openPanel).register();
        return;
      }
    } catch { /* retry below */ }
    if (tries < 100) setTimeout(() => registerMenu(tries + 1), 100);
  }
  registerMenu(0);

  // ------------------------------------------------------ shared star prompt
  // Every extension from this repository registers itself here; the first to
  // load owns one timer and draws a single card. Dismissing or starring the
  // card marks all listed extensions as asked. A future extension only needs
  // the registerStarPrompt() call below. A solo install keeps the original
  // single-extension wording; two or more name every installed extension.
  const STAR_CARD_ID = "tenk-star-prompt";
  const STAR_REPO = "https://github.com/10k-Reaper/spicetify-extensions";
  const STAR_BUS = window.__tenkStarBus || (window.__tenkStarBus = { list: [], timer: 0, done: false });

  function starSeen(ext) {
    try { return !!localStorage.getItem(ext.key); } catch { return true; }
  }

  function starNames(names) {
    if (names.length < 2) return names[0] || "";
    return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  function starCardStyle() {
    if (document.getElementById("tenk-star-style")) return;
    const style = document.createElement("style");
    style.id = "tenk-star-style";
    style.textContent = `
#${STAR_CARD_ID} {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 2147483600;
  width: min(340px, calc(100vw - 32px));
  display: flex;
  gap: 10px;
  padding: 16px;
  border-radius: 18px;
  color: #fff;
  background: rgba(18, 18, 24, 0.86);
  backdrop-filter: blur(18px) saturate(1.2);
  -webkit-backdrop-filter: blur(18px) saturate(1.2);
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.5);
  font-family: var(--font-family, inherit);
  opacity: 0;
  transform: translateY(12px);
  transition: opacity 220ms ease, transform 220ms ease;
  pointer-events: none;
}
#${STAR_CARD_ID}.tenk-star-visible {
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}
#${STAR_CARD_ID} .tenk-star-body {
  min-width: 0;
  flex: 1;
}
#${STAR_CARD_ID} .tenk-star-title {
  font-size: 14px;
  font-weight: 800;
}
#${STAR_CARD_ID} .tenk-star-text {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.45;
  color: rgba(255, 255, 255, 0.68);
}
#${STAR_CARD_ID} .tenk-star-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}
#${STAR_CARD_ID} .tenk-star-actions button {
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: 9px;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}
#${STAR_CARD_ID} .tenk-star-later {
  color: rgba(255, 255, 255, 0.72);
  background: rgba(255, 255, 255, 0.08);
}
#${STAR_CARD_ID} .tenk-star-star {
  color: #101014;
  background: #fff;
}
#${STAR_CARD_ID} .tenk-star-close {
  width: 24px;
  height: 24px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 7px;
  color: rgba(255, 255, 255, 0.62);
  background: transparent;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
#${STAR_CARD_ID} .tenk-star-close:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.1);
}
`;
    (document.head || document.documentElement).appendChild(style);
  }

  function showStarCard() {
    STAR_BUS.timer = 0;
    STAR_BUS.done = true;
    try {
      if (document.getElementById(STAR_CARD_ID) || !document.body) return;
      const all = STAR_BUS.list.slice();
      if (!all.length || all.every(starSeen)) return;
      for (const ext of all) { try { localStorage.setItem(ext.key, "1"); } catch { /* ignore */ } }
      starCardStyle();
      const names = all.map((ext) => ext.name);
      const solo = names.length === 1;
      const title = solo ? "Enjoying " + names[0] + "?" : "Enjoying these extensions?";
      const text = solo
        ? "Star the repository to support the project and help others find it."
        : "You have " + starNames(names) + " installed. Star the repository to support the project and help others find it.";
      const card = document.createElement("div");
      card.id = STAR_CARD_ID;
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-label", title);
      card.innerHTML =
        '<div class="tenk-star-body">' +
        '<div class="tenk-star-title"></div>' +
        '<div class="tenk-star-text"></div>' +
        '<div class="tenk-star-actions">' +
        '<button type="button" class="tenk-star-later">Maybe later</button>' +
        '<button type="button" class="tenk-star-star">Star on GitHub</button>' +
        "</div></div>" +
        '<button type="button" class="tenk-star-close" aria-label="Close">&times;</button>';
      card.querySelector(".tenk-star-title").textContent = title;
      card.querySelector(".tenk-star-text").textContent = text;
      document.body.appendChild(card);
      requestAnimationFrame(() => card.classList.add("tenk-star-visible"));
      const close = () => {
        card.classList.remove("tenk-star-visible");
        setTimeout(() => card.remove(), 220);
      };
      card.querySelector(".tenk-star-close").addEventListener("click", close);
      card.querySelector(".tenk-star-later").addEventListener("click", close);
      card.querySelector(".tenk-star-star").addEventListener("click", () => {
        window.open(STAR_REPO, "_blank");
        close();
      });
    } catch { /* the prompt is optional */ }
  }

  function registerStarPrompt(ext) {
    try {
      if (STAR_BUS.done || STAR_BUS.list.some((e) => e.id === ext.id)) return;
      STAR_BUS.list.push(ext);
      if (!STAR_BUS.timer) {
        STAR_BUS.timer = setTimeout(showStarCard, Math.max(0, 3500 - performance.now()));
      }
    } catch { /* the prompt is optional */ }
  }
  registerStarPrompt({ id: "adblock-lite", name: "Adblock Lite", key: "adblock-lite-star-prompt-v1" });

  // -------------------------------------------------------------- start
  try {
    if (window.Spicetify && Spicetify.Events && Spicetify.Events.platformLoaded && Spicetify.Events.platformLoaded.on) {
      Spicetify.Events.platformLoaded.on(applyManagers);
    }
  } catch { /* fall through to the bounded poll in applyManagers */ }
  applyManagers();

  window.__adblockLite = {
    version: VERSION,
    get style() { return document.getElementById(STYLE_ID); },
    get managers() { return managerNames(); },
    get config() { return Object.assign({}, cfg); },
    get stats() { return Object.assign({}, stats, { subscribedSlots: subscribed.size, esperantoLoaded: esperanto.loaded }); },
    get esperanto() {
      return { slots: !!esperanto.slots, settings: !!esperanto.settings, testing: !!esperanto.testing };
    },
    set: setOption,
    openSettings: openPanel,
    apply: applyManagers,
    rewriteSlotSettings: esperantoPass,
  };
})();
