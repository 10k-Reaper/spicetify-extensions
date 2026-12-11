// marketplace-favorites.js - star items in Spicetify Marketplace and sort by favorites.
//
// v0.3.0
//
// What it does
//   - Adds a star button to the top-right corner of every Marketplace card
//     (Extensions, Themes, Snippets, Apps, Installed).
//   - Adds "Favorites first" to Marketplace's sort dropdown. Favorited cards
//     move to the front using CSS `order`, so Marketplace's own React tree is
//     never reordered or rewritten.
//   - Saves favorites locally (localStorage), can export and import them as a
//     JSON file, and, only after you confirm once, backs them up to private
//     playlists in your Spotify account so they survive a reinstall or a new PC.
//     Backup uses Spotify's internal RootlistAPI and PlaylistAPI, because the
//     public Web API returns 429 "Failed to fetch" from the current desktop
//     client. Backup playlists live in a "z Marketplace Favorites" folder so
//     they sit at the bottom of the library.
//
// How the account backup works
//   Spotify gives extensions no real cloud storage, so favorites are stored as
//   short hash codes in the DESCRIPTION of private playlists named
//   "Marketplace Favorites backup 1", "... 2", and so on (about 29 favorites per
//   playlist). The playlists contain no tracks and live in a folder named
//   "z Marketplace Favorites". Restoring matches those codes against the cards
//   you see, so a restored favorite lights up when its card appears. Local and
//   backup are merged three-way, so removing a favorite on one machine is not
//   undone by a stale copy on another.
//
// Performance
//   - Nothing observes the page unless you are on the Marketplace route.
//   - One MutationObserver, scoped to the main view. It processes only the
//     cards that were added or changed, in small animation-frame batches, so a
//     Marketplace sort or a page of new cards never triggers a full rescan.
//   - A card whose title has not changed reuses its cached key; no author or
//     URL parsing on ordinary renders.
//   - The sort-menu watcher polls for 1.5 s after a click on the sort control
//     only, and stops as soon as the menu is found.
//   - No network requests until you open Marketplace (read-only lookup) or
//     change a favorite with backup turned on. No polling.
//
// Not done on purpose
//   - No edits to Marketplace's own files and no hooks into its React state.
//   - No backup playlist is created without your confirmation.
//
// Install:
//   Marketplace -> Extensions -> "Marketplace Favorites", or copy this file to
//   %APPDATA%\spicetify\Extensions\ and run
//     spicetify config extensions marketplace-favorites.js
//     spicetify apply
// Uninstall:
//   spicetify config extensions marketplace-favorites.js-
//   spicetify apply -n
(function MarketplaceFavorites() {
  "use strict";
  if (window.__mpFav) return;

  const VERSION = "0.3.0";
  const STORE_KEY = "marketplace-favorites:v1";
  const STYLE_ID = "mpfav-style";
  const PANEL_STYLE_ID = "mpfav-panel-style";
  const API = "https://api.spotify.com/v1";
  const BACKUP_NAME = /^Marketplace Favorites backup (\d+)$/;
  const BACKUP_FOLDER = "z Marketplace Favorites";
  const BACKUP_PREFIX = "mpfav1:";
  const IDS_PER_PLAYLIST = 29; // 7-char hash + comma, kept well under 300 chars
  const SORT_LABEL = "\u2605 Favorites first";

  // Selector table, taken from a real Marketplace card:
  //   div.main-card-card.marketplace-card--extension
  //     a.main-cardHeader-link > div.main-cardHeader-text   (title)
  //     div.marketplace-card__authors > a.marketplace-card__author
  // If a Marketplace update renames something, fix it here and run
  // __mpFav.diagnose() in DevTools to check.
  const SEL = {
    card: ['div.main-card-card[class*="marketplace-card--"]', "div.marketplace-card", ".main-card-card"],
    heading: [".main-cardHeader-text", ".marketplace-card__heading", "h3"],
    author: [".marketplace-card__authors", ".marketplace-card__author"],
    viewRoot: [".main-view-container", "main"],
  };
  const CARD_SEL = SEL.card.join(",");

  // ------------------------------------------------------------- helpers
  function first(root, list) {
    for (const s of list) {
      try { const e = root.querySelector(s); if (e) return e; } catch { /* bad selector */ }
    }
    return null;
  }
  function norm(s) { return String(s || "").replace(/\s+/g, " ").trim(); }

  // FNV-1a 32-bit, base36, 7 chars. Only the hash is ever stored remotely.
  function fnv(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(36).padStart(7, "0");
  }

  function h(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // -------------------------------------------------------------- store
  let st = { v: 1, ids: {}, base: [], backup: null, lastSync: 0 };
  const diag = { cards: 0, lastError: "", syncs: 0, lastSyncMsg: "never", menuInjected: 0, scans: 0 };

  function loadState() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
      if (raw && raw.v === 1) {
        st = {
          v: 1,
          ids: raw.ids && typeof raw.ids === "object" ? raw.ids : {},
          base: Array.isArray(raw.base) ? raw.base : [],
          backup: raw.backup === true || raw.backup === false ? raw.backup : null,
          lastSync: +raw.lastSync || 0,
        };
      }
    } catch { /* corrupt or blocked storage: start empty */ }
  }
  let saveTimer = 0;
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(st)); } catch { /* ignore */ }
  }
  function saveSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = 0; save(); }, 500);
  }
  loadState();

  const count = () => Object.keys(st.ids).length;
  const isFav = (hash) => Object.prototype.hasOwnProperty.call(st.ids, hash);

  // -------------------------------------------------------------- CSS
  function injectCSS() {
    if (document.getElementById(STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent =
      ".main-card-card[data-mpfav-key]{position:relative!important}" +
      ".mpfav-star{position:absolute;top:8px;right:8px;z-index:5;width:32px;height:32px;display:flex;align-items:center;justify-content:center;" +
      "border:0;border-radius:50%;padding:0;cursor:pointer;background:rgba(0,0,0,.5);color:#fff;opacity:.8}" +
      ".mpfav-star:hover{opacity:1;filter:brightness(1.25)}" +
      ".mpfav-star svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linejoin:round;pointer-events:none}" +
      '.mpfav-star[aria-pressed="true"]{color:#ffc933;opacity:1}' +
      '.mpfav-star[aria-pressed="true"] svg{fill:currentColor}' +
      'html[data-mpfav-sort="1"] [data-mpfav="1"]{order:-1}' +
      ".mpfav-toast{position:fixed;left:50%;bottom:110px;transform:translateX(-50%);z-index:99999;padding:8px 16px;border-radius:20px;" +
      "background:var(--spice-card,#282828);color:var(--spice-text,#fff);font-size:13px;box-shadow:0 4px 16px rgba(0,0,0,.5);pointer-events:none}";
    (document.head || document.documentElement).appendChild(s);
  }

  const STAR_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>';

  // --------------------------------------------------------- route + scan
  function route() {
    try { return Spicetify.Platform.History.location.pathname || ""; } catch { return location.pathname || ""; }
  }
  const onMarketplace = () => route().indexOf("/marketplace") === 0;

  let mo = null;
  let drainRaf = 0;
  const cardQueue = new Set();
  const CARD_CHUNK = 80;
  let sortFirst = false;
  let chaseToken = 0;
  let chaseMsg = "";
  const chasedTabs = new Set();
  let toastEl = null;
  let toastTimer = 0;

  // Visible feedback while the favorites chase runs (the panel is not open then).
  function showToast(text, hideAfterMs) {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = 0; }
    if (!text) { if (toastEl) toastEl.remove(); toastEl = null; return; }
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "mpfav-toast";
      (document.body || document.documentElement).appendChild(toastEl);
    }
    toastEl.textContent = text;
    if (hideAfterMs) toastTimer = setTimeout(() => showToast(""), hideAfterMs);
  }
  let visited = false;

  function queryCards() {
    for (const s of SEL.card) {
      let list;
      try { list = document.querySelectorAll(s); } catch { continue; }
      if (list.length) return list;
    }
    return [];
  }

  function cardKey(card) {
    const head = first(card, SEL.heading);
    if (!head) return null;
    const title = norm(head.textContent);
    if (!title) return null;
    // Author from link targets (locale-independent), falling back to text.
    let author = "";
    const a = first(card, SEL.author);
    if (a) {
      const links = a.querySelectorAll("a[href]");
      if (links.length) {
        author = Array.prototype.map.call(links, (l) => {
          try { return new URL(l.href).pathname.replace(/\/+$/, "").split("/").pop().toLowerCase(); } catch { return ""; }
        }).filter(Boolean).sort().join(",");
      } else {
        author = norm(a.textContent).toLowerCase();
      }
    }
    return { key: title.toLowerCase() + "|" + author, title };
  }

  // The star itself keeps its layout inline with !important: a stylesheet rule
  // alone was overridden on some builds and left the star in the card flow.
  const STAR_STYLE = {
    position: "absolute", top: "8px", right: "8px", left: "auto", bottom: "auto",
    margin: "0", "z-index": "5", width: "32px", height: "32px", "min-width": "32px",
    transform: "none",
  };

  function makeStar() {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mpfav-star";
    b.innerHTML = STAR_SVG;
    for (const k of Object.keys(STAR_STYLE)) b.style.setProperty(k, STAR_STYLE[k], "important");
    return b;
  }

  // The star is positioned against the card. The stylesheet rule above uses
  // !important; the old code also read getComputedStyle(card) for every card on
  // first sight, which forced a style recalculation 496 times when Marketplace
  // opened. No DOM read is needed here anymore.
  function processCard(card) {
    let star = null;
    for (const c of card.children) if (c.classList && c.classList.contains("mpfav-star")) { star = c; break; }
    const head = first(card, SEL.heading);
    const liveTitle = head ? norm(head.textContent) : "";
    let hash = card.dataset.mpfavKey || "";
    let title = card.dataset.mpfavTitle || "";
    if (!liveTitle) {
      if (star) star.remove();
      delete card.dataset.mpfavKey;
      delete card.dataset.mpfavTitle;
      delete card.dataset.mpfav;
      return;
    }
    // Ordinary re-renders keep the same card node and title: reuse the cached
    // key instead of re-reading the author links and re-hashing the title.
    if (!star || !hash || title !== liveTitle) {
      const k = cardKey(card);
      if (!k) {
        if (star) star.remove();
        delete card.dataset.mpfavKey;
        delete card.dataset.mpfavTitle;
        delete card.dataset.mpfav;
        return;
      }
      hash = fnv(k.key);
      title = k.title;
      if (!star) {
        star = makeStar();
        card.style.setProperty("position", "relative", "important");
        card.appendChild(star);
      }
      if (card.dataset.mpfavKey !== hash) card.dataset.mpfavKey = hash;
      if (card.dataset.mpfavTitle !== title) card.dataset.mpfavTitle = title;
    }

    const on = isFav(hash);
    if (on) {
      const rec = st.ids[hash];
      const tm = /marketplace-card--([a-z]+)/.exec(card.className || "");
      let dirty = false;
      if (!rec.n) { rec.n = title; dirty = true; }
      if (tm && rec.ty !== tm[1]) { rec.ty = tm[1]; dirty = true; }
      if (dirty) saveSoon();
    }
    const pressed = on ? "true" : "false";
    if (star.getAttribute("aria-pressed") !== pressed) {
      star.setAttribute("aria-pressed", pressed);
      star.title = on ? "Remove from favorites" : "Add to favorites";
      star.setAttribute("aria-label", star.title);
    }
    const flag = on ? "1" : "0";
    if (card.dataset.mpfav !== flag) card.dataset.mpfav = flag;
  }

  function isCardNode(n) {
    try { return n.nodeType === 1 && n.matches(CARD_SEL); } catch { return false; }
  }

  function enqueueCard(card) {
    if (card && card.isConnected) cardQueue.add(card);
  }

  function enqueueTree(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.classList && (node.classList.contains("mpfav-star") || node.classList.contains("mpfav-toast"))) return;
    if (isCardNode(node)) enqueueCard(node);
    let list;
    try { list = node.querySelectorAll(CARD_SEL); } catch { return; }
    for (const c of list) enqueueCard(c);
  }

  function enqueueAll() {
    for (const c of queryCards()) enqueueCard(c);
    scheduleDrain();
  }

  function scheduleDrain() {
    if (drainRaf) return;
    drainRaf = requestAnimationFrame(drain);
  }

  function drain() {
    drainRaf = 0;
    if (!onMarketplace()) { cardQueue.clear(); return; }
    diag.scans++;
    let n = 0;
    while (cardQueue.size && n < CARD_CHUNK) {
      const card = cardQueue.values().next().value;
      cardQueue.delete(card);
      if (!card.isConnected) continue;
      processCard(card);
      n++;
    }
    if (cardQueue.size) scheduleDrain();
    else if (sortFirst) chase();
  }

  // MutationObserver only queues the cards that appeared. Sorting or loading a
  // page no longer re-walks every card already on screen.
  function onMutations(records) {
    if (!onMarketplace()) { stopWatching(); return; }
    for (const rec of records) {
      for (const n of rec.addedNodes) enqueueTree(n);
    }
    if (cardQueue.size) scheduleDrain();
  }

  function startWatching() {
    injectCSS();
    if (!mo) {
      const root = first(document, SEL.viewRoot) || document.body;
      mo = new MutationObserver(onMutations);
      mo.observe(root, { childList: true, subtree: true });
    }
    if (!visited) { visited = true; firstVisit(); }
    enqueueAll();
  }

  function stopWatching() {
    if (mo) { mo.disconnect(); mo = null; }
    if (drainRaf) { cancelAnimationFrame(drainRaf); drainRaf = 0; }
    cardQueue.clear();
    if (sortFirst) setSortFirst(false); // sort label resets with Marketplace
  }

  function onRoute() {
    if (onMarketplace()) startWatching(); else stopWatching();
  }

  // ------------------------------------------------------------ toggling
  function toggle(card, hash, title) {
    if (isFav(hash)) delete st.ids[hash];
    else st.ids[hash] = { n: title || "", t: Date.now() };
    saveSoon();
    if (card) processCard(card);
    refreshPanel();
    if (st.backup === true) scheduleBackup();
    else if (st.backup === null) askBackupOnce();
  }

  function onPointer(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const star = t.closest(".mpfav-star");
    if (star) {
      e.stopPropagation();
      e.preventDefault();
      if (e.type === "click") {
        const card = star.parentElement;
        if (card && card.dataset.mpfavKey) toggle(card, card.dataset.mpfavKey, card.dataset.mpfavTitle || "");
      }
      return;
    }
    if (e.type === "pointerdown" && onMarketplace()) {
      const root = t.closest(".marketplace-header__left .Dropdown-root");
      if (root) startMenuWatch(t.closest(".Dropdown-control") || root.querySelector(".Dropdown-control") || root, root);
    }
  }
  for (const type of ["pointerdown", "mousedown", "mouseup", "click"]) {
    document.addEventListener(type, onPointer, true);
  }

  // ------------------------------------------------------ sort dropdown
  let menuPoll = 0;
  let menuUntil = 0;
  let sortTrigger = null;
  let originalLabel = "";

  function stopMenuWatch() {
    if (menuPoll) { cancelAnimationFrame(menuPoll); menuPoll = 0; }
  }

  // Poll only while the sort menu is expected. The old body-wide
  // MutationObserver fired on every DOM change (including a Marketplace sort
  // rendering 496 cards) and was not coalesced.
  function startMenuWatch(trigger, root) {
    stopMenuWatch();
    const text = norm(trigger.textContent);
    if (!text || text.length > 40) return;
    menuUntil = performance.now() + 1500;
    const tick = () => {
      menuPoll = 0;
      if (!onMarketplace() || performance.now() > menuUntil) return;
      if (tryInject(trigger, text, root)) return;
      menuPoll = requestAnimationFrame(tick);
    };
    menuPoll = requestAnimationFrame(tick);
  }

  function menuItems(menu) {
    return Array.prototype.slice.call(menu.querySelectorAll('.Dropdown-option,[role="option"]'));
  }

  function setNodeText(root, text) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let done = false;
    const nodes = [];
    while (w.nextNode()) nodes.push(w.currentNode);
    for (const n of nodes) {
      if (!norm(n.data)) continue;
      if (!done) { n.data = text; done = true; } else { n.data = ""; }
    }
    return done;
  }

  function setTriggerLabel(trigger, text) {
    if (!trigger) return;
    if (!originalLabel) originalLabel = norm(trigger.textContent);
    setNodeText(trigger, text);
  }

  // Marketplace's sort box is react-dropdown:
  //   .Dropdown-root > .Dropdown-control (trigger) + .Dropdown-menu (only while
  //   open) > .Dropdown-option[role=option]. Only the sort-by box (header left)
  //   is touched, never the colour-scheme box (header right).
  // Returns true once the item is injected or the watch should stop.
  function tryInject(trigger, triggerText, root) {
    if (!root || !root.closest(".marketplace-header__left")) return true;
    const menu = root.querySelector(".Dropdown-menu");
    if (!menu) return false;
    if (menu.dataset.mpfavDone) return true;
    const items = menuItems(menu);
    if (items.length < 3) return false;
    const labels = items.map((i) => norm(i.textContent));
    const shown = triggerText === "Favorites first" || labels.indexOf(triggerText) >= 0;
    if (!shown) return false;
    menu.dataset.mpfavDone = "1";
    injectSortItem(menu, items, labels, trigger, triggerText);
    stopMenuWatch();
    return true;
  }

  function injectSortItem(menu, items, labels, trigger, triggerText) {
    let idx = labels.findIndex((l) => l !== triggerText);
    if (idx < 0) idx = 0;
    const firstItem = items[0];
    const clone = items[idx].cloneNode(true);
    clone.dataset.mpfavItem = "1";
    clone.classList.remove("is-selected");
    clone.removeAttribute("aria-selected");
    if (sortFirst) clone.classList.add("is-selected");
    if (!setNodeText(clone, SORT_LABEL)) clone.textContent = SORT_LABEL;
    // The clone has no React handlers, so these listeners are the only ones.
    clone.addEventListener("mousedown", (ev) => { ev.stopPropagation(); ev.preventDefault(); }, true);
    clone.addEventListener("click", (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      sortTrigger = trigger;
      setSortFirst(true);
      setTriggerLabel(trigger, "Favorites first");
      closeMenu();
    }, true);
    firstItem.parentNode.insertBefore(clone, firstItem);

    // react-dropdown selects on mousedown and unmounts the menu, so listen
    // there. Choosing any real option turns the favorites mode off again.
    items.forEach((it, i) => {
      const off = () => {
        if (!sortFirst) return;
        setSortFirst(false);
        const label = labels[i];
        setTimeout(() => setTriggerLabel(trigger, label), 0);
      };
      it.addEventListener("mousedown", off, true);
      it.addEventListener("click", off, true);
    });
    diag.menuInjected++;
  }

  function closeMenu() {
    try {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));
      document.body.click();
    } catch { /* ignore */ }
  }

  function setSortFirst(on) {
    sortFirst = !!on;
    const root = document.documentElement;
    if (sortFirst) root.setAttribute("data-mpfav-sort", "1"); else root.removeAttribute("data-mpfav-sort");
    if (!sortFirst && sortTrigger && originalLabel) {
      setTriggerLabel(sortTrigger, originalLabel);
    }
    chaseToken++; // cancels a running chase
    chasedTabs.clear();
    chaseMsg = "";
    if (sortFirst) setTimeout(chase, 100);
    else showToast("");
    refreshPanel();
  }

  // ------------------------------------------------ load cards for favorites
  // Marketplace loads cards a page at a time, so a favorite on a page that has
  // not loaded yet cannot be moved to the front. While "Favorites first" is on,
  // press Marketplace's own "Load more" button until every favorite of the
  // current tab has appeared (or the list ends, or the page cap is hit).
  const TAB_TYPES = { Extensions: "extension", Themes: "theme", Snippets: "snippet", Apps: "app" };
  const MAX_CHASE_LOADS = 20;

  function currentTab() {
    const g = document.querySelector(".marketplace-grid");
    return g ? g.getAttribute("data-tab") || "" : "";
  }

  function missingFavorites(type) {
    const seen = new Set();
    for (const c of queryCards()) if (c.dataset.mpfavKey) seen.add(c.dataset.mpfavKey);
    const missing = [];
    for (const k of Object.keys(st.ids)) if (st.ids[k].ty === type && !seen.has(k)) missing.push(k);
    return missing;
  }

  function waitFor(fn, timeout) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      (function tick() {
        const v = fn();
        if (v) return resolve(v);
        if (Date.now() - t0 > timeout) return resolve(null);
        setTimeout(tick, 100);
      })();
    });
  }

  function queueIdle() { return !cardQueue.size && !drainRaf; }
  function waitQueue(timeout) { return waitFor(queueIdle, timeout || 2000); }

  async function chase() {
    if (!sortFirst || !onMarketplace()) return;
    const tab = currentTab();
    const type = TAB_TYPES[tab];
    if (!type || chasedTabs.has(tab)) return;
    chasedTabs.add(tab);
    const token = ++chaseToken;
    const live = () => token === chaseToken && sortFirst && onMarketplace() && currentTab() === tab;
    let loads = 0;
    let stuck = 0;
    let final = "";
    while (live() && loads < MAX_CHASE_LOADS) {
      // Let the incremental scanner finish the cards that are already present
      // before deciding a favorite is missing.
      await waitQueue(2000);
      if (!live()) return;
      const missing = missingFavorites(type);
      if (!missing.length) break;
      chaseMsg = "Loading more cards to find " + missing.length + " favorite" + (missing.length === 1 ? "" : "s") + "\u2026";
      showToast(chaseMsg);
      refreshPanel();
      const btn = await waitFor(() => document.querySelector(".marketplace-footer button"), 5000);
      if (!live()) return;
      if (!btn) { final = missing.length + " favorite" + (missing.length === 1 ? "" : "s") + " not found in this list"; break; }
      const before = queryCards().length;
      btn.click();
      loads++;
      const grew = await waitFor(() => queryCards().length > before, 8000);
      if (grew) await waitQueue(2000);
      if (!grew) { if (++stuck >= 2) { final = "Marketplace did not load more cards"; break; } } else stuck = 0;
    }
    if (!live()) return;
    await waitQueue(2000);
    const left = missingFavorites(type).length;
    if (!final && left && loads >= MAX_CHASE_LOADS) final = "Stopped after " + MAX_CHASE_LOADS + " pages (" + left + " not found)";
    if (!final && loads > 0) final = "All favorites loaded";
    chaseMsg = final;
    showToast(final, final ? 3500 : 0);
    refreshPanel();
  }

  // -------------------------------------------------------- account backup
  const API_HEAD = { me: "" };
  let syncing = false;
  let syncQueued = false;
  let syncRetryAt = 0;
  let syncRetryTimer = 0;
  let syncRetries = 0;
  let lastRateLimitRetryAfter = 0;
  let backupTimer = 0;
  let asked = false;

  function fmtErr(e) {
    if (!e) return "unknown error";
    if (typeof e === "string") return e;
    const parts = [];
    const code = e.status || e.code || (e.error && e.error.status);
    if (code) parts.push("HTTP " + code);
    if (e.message) parts.push(e.message);
    else if (e.error) parts.push(typeof e.error === "string" ? e.error : JSON.stringify(e.error));
    if (e.body) parts.push(typeof e.body === "string" ? e.body : JSON.stringify(e.body));
    if (!parts.length) { try { parts.push(JSON.stringify(e)); } catch { parts.push(String(e)); } }
    return parts.join(": ").slice(0, 300);
  }

  function httpError(tag, e) {
    const err = new Error(tag + " -> " + fmtErr(e));
    const code = Number((e && (e.status || e.code || (e.error && e.error.status))) || 0);
    err.status = code;
    err.body = e && (e.body || e);
    err.headers = e && e.headers;
    return err;
  }

  function isErrorResponse(r) {
    if (!r || typeof r !== "object") return false;
    const code = Number(r.code || r.status || (r.error && r.error.status) || 0);
    if (code >= 400) return true;
    return !!(r.error && (typeof r.error !== "string" || r.error.length));
  }

  function headerValue(headers, name) {
    if (!headers) return "";
    try {
      if (typeof headers.get === "function") return headers.get(name) || "";
      const k = Object.keys(headers).find((x) => x.toLowerCase() === name);
      return k ? headers[k] : "";
    } catch { return ""; }
  }

  function retryDelay(e, i) {
    const ra = Number(headerValue(e && e.headers, "retry-after"));
    if (ra > 0) return Math.min(120000, ra * 1000);
    return [3000, 8000, 20000][Math.min(i, 2)];
  }

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  function canRetry(method, err, i, attempts) {
    if (i + 1 >= attempts) return false;
    if (err.status === 429) {
      // Capture retry-after for sync-level backoff
      const ra = Number(headerValue(err.headers, "retry-after"));
      if (ra > 0) lastRateLimitRetryAfter = Math.min(120000, ra * 1000);
      return true;
    }
    // A POST is retried only on 429: retrying a network failure could create a
    // second playlist.
    return method !== "POST" && (err.status >= 500 || err.status === 0);
  }

  async function call(method, path, body) {
    const C = Spicetify.CosmosAsync;
    const tag = method + " " + path.split("?")[0];
    // More attempts for rate-limited calls (429). Other errors keep 3 attempts.
    const maxAttempts = 8;
    let last = null;
    for (let i = 0; i < maxAttempts; i++) {
      let r;
      try {
        r = method === "GET" ? await C.get(API + path)
          : method === "POST" ? await C.post(API + path, body)
          : await C.put(API + path, body);
      } catch (e) {
        last = httpError(tag, e);
        if (!canRetry(method, last, i, maxAttempts)) throw last;
        await sleep(retryDelay(last, i));
        continue;
      }
      if (isErrorResponse(r)) {
        last = httpError(tag, r);
        if (!canRetry(method, last, i, maxAttempts)) throw last;
        await sleep(retryDelay(last, i));
        continue;
      }
      return r;
    }
    throw last || httpError(tag, { message: "unknown error" });
  }

  // Spotify's public Web API is not usable from this client build: every
  // request to api.spotify.com (including GET /me) comes back
  // 429 "Failed to fetch". The client's own internal API works, so account
  // backup uses Spicetify.Platform.RootlistAPI / PlaylistAPI. The Web API stays
  // as a fallback for older clients where those internals do not exist.
  function platformApis() {
    const P = window.Spicetify && Spicetify.Platform;
    const root = P && P.RootlistAPI;
    const pl = P && P.PlaylistAPI;
    if (!root || typeof root.getContents !== "function" || typeof root.createPlaylist !== "function") return null;
    if (typeof root.createFolder !== "function") return null;
    if (!pl || typeof pl.updateDetails !== "function") return null;
    return { root, pl };
  }

  // Spicetify resolves the Platform APIs shortly after the client boots. A
  // sync can start before that, so give the internals a moment to appear
  // instead of falling through to the Web API and its 429s.
  async function platformApi() {
    let api = platformApis();
    if (api) return api;
    const P = window.Spicetify && Spicetify.Platform;
    // Only the real client's Registry resolves these APIs late; without it
    // there is nothing to wait for and the Web API fallback applies.
    if (!P || !P.Registry) return null;
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
      api = platformApis();
      if (api) return api;
    }
    return null;
  }

  function backupMethod() {
    return platformApis() ? "Spotify internal API" : "Web API";
  }

  async function me() {
    if (API_HEAD.me) return API_HEAD.me;
    const r = await call("GET", "/me");
    API_HEAD.me = r.id;
    return r.id;
  }

  let backupCache = { at: 0, uid: "", lists: null };
  const BACKUP_CACHE_MS = 30000;
  let backupFolderUri = "";

  function backupFromName(name, uri, desc) {
    const m = BACKUP_NAME.exec(name || "");
    if (!m) return null;
    const id = String(uri || "").split(":").pop();
    if (!uri || !id) return null;
    return { id, uri, n: +m[1], desc: typeof desc === "string" ? desc : "" };
  }

  function findBackupFolder(items) {
    for (const p of items || []) {
      if (p && p.type === "folder" && p.name === BACKUP_FOLDER) return p.uri || "";
    }
    return "";
  }

  async function createBackupFolder(api) {
    const r = await api.root.createFolder(BACKUP_FOLDER, {});
    const uri = typeof r === "string" ? r : (r && r.uri) || "";
    if (uri) backupFolderUri = uri;
    return uri;
  }

  // Used when creating a playlist. Sync normally calls findBackups first, which
  // has already located or created the folder.
  async function ensureBackupFolder(api) {
    if (backupFolderUri) return backupFolderUri;
    const tree = await api.root.getContents({});
    backupFolderUri = findBackupFolder(tree && tree.items);
    return backupFolderUri || await createBackupFolder(api);
  }

  async function findBackupsPlatform(api, force) {
    if (!force && backupCache.lists && backupCache.uid === "platform" && Date.now() - backupCache.at < BACKUP_CACHE_MS) {
      return backupCache.lists.slice();
    }
    const tree = await api.root.getContents({});
    const rootItems = (tree && tree.items) || [];
    backupFolderUri = findBackupFolder(rootItems);
    const found = [];
    const walk = (items, inFolder) => {
      for (const p of items || []) {
        if (!p) continue;
        if (p.type === "folder") {
          walk(p.items, true);
          continue;
        }
        if (p.type === "playlist" && p.isOwnedBySelf) {
          const rec = backupFromName(p.name, p.uri, p.description);
          if (rec) { rec.inFolder = inFolder; found.push(rec); }
        }
      }
    };
    walk(rootItems, false);
    found.sort((a, b) => a.n - b.n);

    // Keep the backups together in a folder at the bottom of the library. The
    // folder is only created after the person has agreed to account backup.
    if (st.backup === true) {
      if (!backupFolderUri) backupFolderUri = await createBackupFolder(api);
      if (backupFolderUri && typeof api.root.move === "function") {
        for (const p of found) {
          if (p.inFolder) continue;
          try {
            await api.root.move([{ uri: p.uri }], { after: { uri: backupFolderUri } });
            p.inFolder = true;
          } catch { /* leave it at the root; the backup still works */ }
        }
      }
    }

    for (const p of found) {
      // A never-synced baseline plus an empty description is safe to treat as an
      // empty backup (Spotify may drop the description at creation).
      if (p.desc === "" && st.base.length === 0) p.desc = BACKUP_PREFIX;
      // Never read an unreadable backup as "empty": that would wipe favorites.
      if (p.desc.indexOf(BACKUP_PREFIX) !== 0) {
        throw new Error("Backup playlist " + p.n + " exists but its description could not be read. Nothing was changed.");
      }
    }
    backupCache = { at: Date.now(), uid: "platform", lists: found };
    return found;
  }

  async function findBackupsHttp(force) {
    const uid = await me();
    if (!force && backupCache.lists && backupCache.uid === uid && Date.now() - backupCache.at < BACKUP_CACHE_MS) {
      return backupCache.lists.slice();
    }
    const found = [];
    for (let off = 0; off < 1000; off += 50) {
      const r = await call("GET", "/me/playlists?limit=50&offset=" + off);
      const items = (r && r.items) || [];
      for (const p of items) {
        if (!p) continue;
        if (p.owner && p.owner.id && p.owner.id !== uid) continue;
        const rec = backupFromName(p.name, "spotify:playlist:" + p.id, p.description);
        if (rec) found.push(rec);
      }
      if (items.length < 50) break;
    }
    found.sort((a, b) => a.n - b.n);
    for (const p of found) {
      if (p.desc.indexOf(BACKUP_PREFIX) !== 0) {
        const r = await call("GET", "/playlists/" + p.id + "?fields=description");
        p.desc = (r && r.description) || "";
      }
      if (p.desc === "" && st.base.length === 0) p.desc = BACKUP_PREFIX;
      if (p.desc.indexOf(BACKUP_PREFIX) !== 0) {
        throw new Error("Backup playlist " + p.n + " exists but its description could not be read. Nothing was changed.");
      }
    }
    backupCache = { at: Date.now(), uid, lists: found };
    return found;
  }

  async function findBackups(force) {
    const api = await platformApi();
    return api ? findBackupsPlatform(api, force) : findBackupsHttp(force);
  }

  function parseRemote(lists) {
    const out = new Set();
    for (const p of lists) {
      for (const id of p.desc.slice(BACKUP_PREFIX.length).split(",")) if (/^[0-9a-z]{7}$/.test(id)) out.add(id);
    }
    return out;
  }

  function preview(r) {
    try { return (typeof r === "string" ? r : JSON.stringify(r)).slice(0, 200); } catch { return String(r).slice(0, 200); }
  }

  function playlistIdFrom(r) {
    if (!r) return "";
    if (typeof r === "string") { try { r = JSON.parse(r); } catch { return ""; } }
    let o = r;
    if (r.body != null) {
      if (typeof r.body === "string") { try { o = JSON.parse(r.body); } catch { o = r; } }
      else if (typeof r.body === "object") o = r.body;
    }
    if (o && o.id) return o.id;
    for (const v of [o && o.uri, o && o.href, r.uri, r.href]) {
      const m = /playlist[:/]([A-Za-z0-9]+)/.exec(v || "");
      if (m) return m[1];
    }
    return "";
  }

  // Spotify dropped POST /users/{id}/playlists in favour of POST /me/playlists.
  // On this client build even that returns 429, so the playlist is created
  // through RootlistAPI first. Both branches return { id, uri }.
  async function createPlaylist(n) {
    const api = await platformApi();
    const name = "Marketplace Favorites backup " + n;
    if (api) {
      // Keep backup playlists in one folder at the bottom of the library.
      const folderUri = await ensureBackupFolder(api);
      const where = folderUri ? { after: { uri: folderUri } } : {};
      // RootlistAPI.createPlaylist(name, options) destructures `options`
      // without a guard, so omitting it throws and the client swallows the
      // error, returning null. Always pass an object.
      const r = await api.root.createPlaylist(name, where);
      const uri = typeof r === "string" ? r : (r && (r.uri || (r.id && "spotify:playlist:" + r.id))) || "";
      let id = playlistIdFrom(r);
      if (!id && uri) id = String(uri).split(":").pop();
      if (id) {
        backupCache.at = 0;
        return { id, uri: uri || "spotify:playlist:" + id };
      }
      // createPlaylist returned null/empty — poll getContents a few times.
      for (let attempt = 0; attempt < 6; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const hit = (await findBackups(true)).find((p) => p.n === n);
        if (hit) return { id: hit.id, uri: hit.uri };
      }
      throw new Error("Spotify did not return the new backup playlist (createPlaylist returned " + (r ?? "null") + ").");
    }
    const body = { name, public: false, description: BACKUP_PREFIX };
    const r = await call("POST", "/me/playlists", body);
    let id = playlistIdFrom(r);
    if (!id) {
      const hit = (await findBackups(true)).find((p) => p.n === n);
      if (hit) return { id: hit.id, uri: hit.uri };
    }
    if (!id) throw new Error("Playlist create returned no id. Response: " + preview(r));
    backupCache.at = 0;
    return { id, uri: "spotify:playlist:" + id };
  }

  async function writeRemote(lists, ids) {
    const api = await platformApi();
    const chunks = [];
    for (let i = 0; i < ids.length; i += IDS_PER_PLAYLIST) chunks.push(ids.slice(i, i + IDS_PER_PLAYLIST));
    const total = Math.max(chunks.length, lists.length);
    for (let i = 0; i < total; i++) {
      const desc = BACKUP_PREFIX + (chunks[i] || []).join(",");
      const have = lists[i];
      if (have && have.desc === desc) continue;
      // Create the playlist before writing, then set the description in one
      // call. A newly created playlist is not in `lists` yet.
      const target = have || await createPlaylist(i + 1);
      if (api) {
        if (!target.uri) throw new Error("Backup playlist " + (i + 1) + " has no uri. Nothing was changed.");
        await api.pl.updateDetails(target.uri, { description: desc });
      } else {
        await call("PUT", "/playlists/" + target.id, { description: desc });
      }
      backupCache.at = 0;
    }
  }

  const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

  // Three-way merge: remote + our additions since the last sync - our removals.
  function mergeThreeWay(remote, local, base) {
    const out = new Set(remote);
    for (const x of local) if (!base.has(x)) out.add(x);
    for (const x of base) if (!local.has(x)) out.delete(x);
    return out;
  }

  function scheduleSyncRetry() {
    if (syncRetryTimer || st.backup !== true) return;
    const wait = Math.max(1000, syncRetryAt - Date.now());
    syncRetryTimer = setTimeout(() => {
      syncRetryTimer = 0;
      if (st.backup === true && Date.now() >= syncRetryAt) syncNow();
      else scheduleSyncRetry();
    }, wait);
  }

  async function syncNow() {
    if (st.backup !== true) return;
    if (syncing) { syncQueued = true; return; }
    const wait = syncRetryAt - Date.now();
    if (wait > 0) {
      diag.lastSyncMsg = "waiting " + Math.ceil(wait / 1000) + "s (Spotify rate limit)";
      scheduleSyncRetry();
      refreshPanel();
      return;
    }
    syncing = true;
    try {
      const lists = await findBackups();
      const remote = parseRemote(lists);
      const local = new Set(Object.keys(st.ids));
      // With no backup playlists there is nothing to merge and no removal can be
      // inferred, so local is the truth and the backup is (re)created from it.
      const merged = lists.length ? mergeThreeWay(remote, local, new Set(st.base)) : new Set(local);
      // Write the backup FIRST. Local state and the sync baseline only change
      // after it succeeds, so a failed write can never look like a removal later.
      if (!sameSet(merged, remote) || (!lists.length && merged.size)) await writeRemote(lists, [...merged]);
      for (const x of merged) if (!st.ids[x]) st.ids[x] = { n: "", t: Date.now() };
      for (const x of Object.keys(st.ids)) if (!merged.has(x)) delete st.ids[x];
      st.base = [...merged];
      st.lastSync = Date.now();
      save();
      diag.syncs++;
      diag.lastSyncMsg = "ok " + new Date().toLocaleTimeString() + " (" + merged.size + " favorites)";
      diag.lastError = "";
      syncRetryAt = 0;
      syncRetries = 0;
      if (syncRetryTimer) { clearTimeout(syncRetryTimer); syncRetryTimer = 0; }
      enqueueAll();
    } catch (e) {
      diag.lastError = fmtErr(e);
      diag.lastSyncMsg = "failed (nothing changed)";
      if (e.status === 429) {
        syncRetries++;
        const wait = lastRateLimitRetryAfter || 60000;
        lastRateLimitRetryAfter = 0;
        if (syncRetries < 5) {
          syncRetryAt = Date.now() + wait;
          diag.lastSyncMsg = "rate limited; retrying in " + Math.ceil(wait / 1000) + "s";
          scheduleSyncRetry();
        } else {
          syncRetryAt = 0;
          diag.lastSyncMsg = "rate limited; press Sync now to retry";
        }
      }
    }
    syncing = false;
    const again = syncQueued;
    syncQueued = false;
    refreshPanel();
    if (again && !syncRetryAt) setTimeout(syncNow, 0);
  }

  // Read-only checks of each backup step; run __mpFav.diagnoseBackup().
  async function diagnoseBackup() {
    const out = { platform: (await platformApi()) ? "available" : "missing (Web API fallback)" };
    try { out.backupPlaylists = (await findBackups(true)).map((p) => "#" + p.n + " " + p.desc.length + " chars"); } catch (e) { out.backupPlaylists = fmtErr(e); }
    out.folder = backupFolderUri || "none";
    return out;
  }

  function scheduleBackup() {
    if (backupTimer) clearTimeout(backupTimer);
    backupTimer = setTimeout(() => { backupTimer = 0; syncNow(); }, 3000);
  }

  // First Marketplace visit this session: a read-only lookup, so a reinstall
  // finds the backup made earlier (which the person already agreed to).
  async function firstVisit() {
    if (st.backup === true) { syncNow(); return; }
    if (st.backup === false) return;
    try {
      const lists = await findBackups();
      if (lists.length) {
        st.backup = true;
        save();
        await syncNow();
      }
    } catch (e) {
      diag.lastError = fmtErr(e);
      if (e.status === 429) {
        const wait = lastRateLimitRetryAfter || 60000;
        lastRateLimitRetryAfter = 0;
        syncRetryAt = Date.now() + wait;
        scheduleSyncRetry();
      }
    }
  }

  // ---------------------------------------------------- confirm + panel
  function ensurePanelStyle() {
    if (document.getElementById(PANEL_STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = PANEL_STYLE_ID;
    s.textContent =
      ".mpf-root{display:flex;flex-direction:column;gap:14px;color:var(--spice-text,#fff);font-size:14px;min-width:min(480px,80vw)}" +
      ".mpf-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}" +
      ".mpf-ver{font-weight:700;font-size:16px}" +
      ".mpf-sub{color:var(--spice-subtext,#b3b3b3);font-size:12px}" +
      ".mpf-card{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:8px;background:var(--spice-card,rgba(255,255,255,.06))}" +
      ".mpf-row{display:flex;gap:12px;align-items:flex-start}" +
      ".mpf-row input{margin-top:3px;width:16px;height:16px;flex:none;accent-color:var(--spice-button,#1db954)}" +
      ".mpf-grid{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;font-size:12px}" +
      ".mpf-grid span:nth-child(odd){color:var(--spice-subtext,#b3b3b3)}" +
      ".mpf-grid span{word-break:break-word}" +
      ".mpf-btns{display:flex;gap:8px;flex-wrap:wrap}" +
      ".mpf-btn{cursor:pointer;border:1px solid var(--spice-subtext,#b3b3b3);background:transparent;color:inherit;border-radius:16px;padding:6px 14px;font:inherit}" +
      ".mpf-btn:hover{border-color:var(--spice-text,#fff)}" +
      ".mpf-btn.mpf-primary{background:var(--spice-button,#1db954);border-color:transparent;color:var(--spice-main,#000);font-weight:600}";
    (document.head || document.documentElement).appendChild(s);
  }

  function hideModal() {
    try { Spicetify.PopupModal.hide(); } catch { /* ignore */ }
  }

  function askBackupOnce() {
    if (asked || st.backup !== null) return;
    asked = true;
    try {
      const PM = Spicetify.PopupModal;
      if (!PM || typeof PM.display !== "function") return;
      ensurePanelStyle();
      const root = h("div", "mpf-root");
      root.appendChild(h("div", null,
        "Back up your favorites to your Spotify account? This creates a private playlist named \u201CMarketplace Favorites backup 1\u201D (more if you have many favorites). " +
        "The playlists contain no tracks; the favorites are saved as short codes in their descriptions. That lets them come back after a reinstall or on another PC."));
      root.appendChild(h("div", "mpf-sub",
        "If you decline, favorites stay on this PC only. You can change this later in the profile menu under Marketplace Favorites."));
      const btns = h("div", "mpf-btns");
      const yes = h("button", "mpf-btn mpf-primary", "Create private backup");
      const no = h("button", "mpf-btn", "Keep local only");
      yes.type = "button"; no.type = "button";
      yes.addEventListener("click", () => { st.backup = true; save(); hideModal(); syncNow(); });
      no.addEventListener("click", () => { st.backup = false; save(); hideModal(); });
      btns.appendChild(yes); btns.appendChild(no);
      root.appendChild(btns);
      PM.display({ title: "Back up favorites?", content: root });
    } catch { /* the star still works locally */ }
  }

  function reportText() {
    diag.cards = queryCards().length;
    const lines = ["Marketplace Favorites " + VERSION];
    lines.push("Spotify: " + ((window.Spicetify && Spicetify.Platform && Spicetify.Platform.version) || "unknown"));
    lines.push("Route: " + route());
    lines.push("Favorites: " + count());
    lines.push("Backup: " + (st.backup === true ? "on" : st.backup === false ? "off" : "not chosen"));
    lines.push("Backup method: " + backupMethod());
    lines.push("Backup folder: " + (backupFolderUri || "none"));
    lines.push("Last sync: " + diag.lastSyncMsg);
    if (diag.lastError) lines.push("Last error: " + diag.lastError);
    lines.push("Cards found: " + diag.cards + ", sort item injected: " + diag.menuInjected + " time(s)");
    return lines.join("\n");
  }

  function copyText(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text); } catch { /* fall through */ }
    return Promise.reject(new Error("no clipboard"));
  }

  let panelRefresh = null;
  function refreshPanel() { if (panelRefresh) panelRefresh(); }

  // ---------------------------------------------------------- JSON backup
  // A file the person keeps themselves. Works with account backup on or off and
  // carries names, so a restored favorite is readable before its card loads.
  function exportData() {
    return {
      app: "marketplace-favorites",
      version: 1,
      exportedAt: new Date().toISOString(),
      favorites: Object.keys(st.ids).map((hash) => ({
        hash,
        name: st.ids[hash].n || "",
        addedAt: st.ids[hash].t || 0,
      })),
    };
  }

  function downloadJSON() {
    const data = exportData();
    try {
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "marketplace-favorites-" + new Date().toISOString().slice(0, 10) + ".json";
      (document.body || document.documentElement).appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch { /* the data is still returned and usable from the console */ }
    return data;
  }

  function importJSON(text) {
    let data;
    try { data = typeof text === "string" ? JSON.parse(text) : text; }
    catch { throw new Error("The file is not valid JSON."); }
    if (!data || data.app !== "marketplace-favorites" || !Array.isArray(data.favorites)) {
      throw new Error("Not a Marketplace Favorites backup file.");
    }
    let added = 0, known = 0;
    for (const f of data.favorites) {
      if (!f || typeof f.hash !== "string" || !/^[0-9a-z]{7}$/.test(f.hash)) continue;
      if (!st.ids[f.hash]) {
        st.ids[f.hash] = { n: typeof f.name === "string" ? f.name : "", t: Date.now() };
        added++;
      } else {
        known++;
        if (!st.ids[f.hash].n && typeof f.name === "string" && f.name) st.ids[f.hash].n = f.name;
      }
    }
    if (added) {
      save();
      enqueueAll();
      if (st.backup === true) scheduleBackup();
    }
    return { added, known, total: count() };
  }

  function openPanel() {
    try {
      const PM = Spicetify.PopupModal;
      if (!PM || typeof PM.display !== "function") return;
      ensurePanelStyle();
      const root = h("div", "mpf-root");

      const head = h("div", "mpf-head");
      head.appendChild(h("div", "mpf-ver", "Marketplace Favorites v" + VERSION));
      head.appendChild(h("div", "mpf-sub", "Installed version " + VERSION));
      root.appendChild(head);

      const sortCard = h("div", "mpf-card");
      const sortRow = h("label", "mpf-row");
      const sortIn = document.createElement("input");
      sortIn.type = "checkbox";
      sortIn.addEventListener("change", () => setSortFirst(sortIn.checked));
      const sortBody = h("div");
      sortBody.appendChild(h("div", null, "Favorites first"));
      sortBody.appendChild(h("div", "mpf-sub",
        "Same as picking it in Marketplace's sort dropdown. Resets when you leave Marketplace. Use this if the dropdown entry does not appear."));
      sortRow.appendChild(sortIn);
      sortRow.appendChild(sortBody);
      sortCard.appendChild(sortRow);
      root.appendChild(sortCard);

      const statCard = h("div", "mpf-card");
      const grid = h("div", "mpf-grid");
      statCard.appendChild(grid);
      root.appendChild(statCard);

      const btns = h("div", "mpf-btns");
      const mk = (label, cls, fn) => {
        const b = h("button", "mpf-btn" + (cls ? " " + cls : ""), label);
        b.type = "button";
        b.addEventListener("click", fn);
        btns.appendChild(b);
        return b;
      };
      const syncBtn = mk("Sync now", "mpf-primary", () => {
        if (st.backup !== true) return;
        syncNow();
      });
      const toggleBtn = mk("", "", () => {
        if (st.backup === true) {
          st.backup = false;
          syncRetryAt = 0;
          if (syncRetryTimer) { clearTimeout(syncRetryTimer); syncRetryTimer = 0; }
          save();
          refreshPanel();
        } else { st.backup = true; save(); syncNow(); refreshPanel(); }
      });
      const exportBtn = mk("Download JSON", "", () => {
        const data = downloadJSON();
        showToast(data.favorites.length + " favorite" + (data.favorites.length === 1 ? "" : "s") + " exported", 2500);
      });
      const fileIn = document.createElement("input");
      fileIn.type = "file";
      fileIn.accept = "application/json,.json";
      fileIn.style.display = "none";
      fileIn.addEventListener("change", () => {
        const file = fileIn.files && fileIn.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const r = importJSON(String(reader.result));
            showToast("Imported " + r.added + " favorite" + (r.added === 1 ? "" : "s") + " (" + r.total + " total)", 3000);
            if (panelRefresh) panelRefresh();
          } catch (e) {
            showToast("Import failed: " + fmtErr(e), 4000);
          }
          fileIn.value = "";
        };
        reader.onerror = () => { showToast("Could not read that file.", 3000); fileIn.value = ""; };
        reader.readAsText(file);
      });
      root.appendChild(fileIn);
      const importBtn = mk("Import JSON", "", () => fileIn.click());
      const copyBtn = mk("Copy report", "", () => {
        copyText(reportText()).then(
          () => { copyBtn.textContent = "Copied"; setTimeout(() => { copyBtn.textContent = "Copy report"; }, 1500); },
          () => { copyBtn.textContent = "Copy failed"; setTimeout(() => { copyBtn.textContent = "Copy report"; }, 1500); }
        );
      });
      root.appendChild(btns);
      root.appendChild(h("div", "mpf-sub",
        "Turning backup off does not delete the playlists already created. Remove them from your library if you no longer want them."));
      root.appendChild(h("div", "mpf-sub",
        "Download JSON saves a file you keep yourself. Import JSON merges its favorites into the local list; account backup and JSON backups work independently."));
      const hint = h("div", "mpf-sub");
      root.appendChild(hint);

      function render() {
        sortIn.checked = sortFirst;
        diag.cards = queryCards().length;
        grid.textContent = "";
        const rows = [
          ["Installed version", VERSION],
          ["Favorites", String(count())],
          ["Account backup", st.backup === true ? "on" : st.backup === false ? "off (local only)" : "not chosen yet"],
          ["Backup method", backupMethod()],
          ["Last sync", diag.lastSyncMsg],
          ["Cards on screen", String(diag.cards)],
        ];
        if (sortFirst && chaseMsg) rows.push(["Favorites first", chaseMsg]);
        if (diag.lastError) rows.push(["Last error", diag.lastError]);
        for (const [k, v] of rows) { grid.appendChild(h("span", null, k)); grid.appendChild(h("span", null, v)); }
        syncBtn.style.display = st.backup === true ? "" : "none";
        toggleBtn.textContent = st.backup === true ? "Turn backup off" : "Turn backup on";
        hint.textContent = st.backup === true && /429|rate limit/i.test(diag.lastError)
          ? "Spotify is refusing new playlists for now. Wait a minute, then press Sync now. If it keeps failing, create a folder named \u201Cz Marketplace Favorites\u201D with a private playlist named \u201CMarketplace Favorites backup 1\u201D inside it (no tracks), then press Sync now."
          : "";
      }
      panelRefresh = () => { if (root.isConnected) render(); else panelRefresh = null; };
      render();
      PM.display({ title: "Marketplace Favorites", content: root });
    } catch { /* panel is optional */ }
  }

  function registerMenu(tries) {
    try {
      if (window.Spicetify && Spicetify.Menu && Spicetify.Menu.Item && Spicetify.PopupModal) {
        new Spicetify.Menu.Item("Marketplace Favorites", false, openPanel).register();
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
  registerStarPrompt({ id: "marketplace-favorites", name: "Marketplace Favorites", key: "marketplace-favorites-star-prompt-v1" });

  // -------------------------------------------------------------- start
  function listenRoute(tries) {
    try {
      const H = Spicetify.Platform.History;
      H.listen(onRoute);
      onRoute();
      return;
    } catch { /* History not ready yet */ }
    if (tries < 100) setTimeout(() => listenRoute(tries + 1), 100);
  }
  listenRoute(0);

  window.__mpFav = {
    version: VERSION,
    get favorites() { return Object.keys(st.ids).map((k) => ({ hash: k, name: st.ids[k].n })); },
    get state() { return { backup: st.backup, count: count(), lastSync: st.lastSync }; },
    sync: syncNow,
    diagnoseBackup,
    exportJSON: exportData,
    downloadJSON,
    importJSON,
    openSettings: openPanel,
    sortFirst: setSortFirst,
    // Prints what matched on the current page; run it on the Marketplace page.
    diagnose() {
      const cards = queryCards();
      const c0 = cards[0];
      const parent = c0 && c0.parentElement;
      return {
        route: route(),
        onMarketplace: onMarketplace(),
        cards: cards.length,
        headingFound: !!(c0 && first(c0, SEL.heading)),
        authorFound: !!(c0 && first(c0, SEL.author)),
        firstCardKey: c0 ? (cardKey(c0) || {}).key || null : null,
        gridDisplay: parent ? getComputedStyle(parent).display : null,
        starsInjected: document.querySelectorAll(".mpfav-star").length,
        firstStar: (() => {
          const st0 = document.querySelector(".mpfav-star");
          if (!st0) return null;
          const cs = getComputedStyle(st0);
          const r1 = st0.getBoundingClientRect();
          const r2 = st0.parentElement.getBoundingClientRect();
          return { position: cs.position, parentIsCard: st0.parentElement === c0, offsetFromCardTop: Math.round(r1.top - r2.top), offsetFromCardRight: Math.round(r2.right - r1.right) };
        })(),
        sortBoxFound: !!document.querySelector(".marketplace-header__left .Dropdown-root"),
        sortItemInjected: diag.menuInjected,
        observing: !!mo,
        lastError: diag.lastError,
      };
    },
    report: reportText,
  };
})();
