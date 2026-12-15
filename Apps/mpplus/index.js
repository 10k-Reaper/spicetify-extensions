// Apps/mpplus/index.js - Marketplace+ custom app
// GitHub-backed catalog with search/filter/sort, shared favorites, installed-item
// management, Discover, collections, and versioned backup/restore.
// Runs at /mpplus: the folder name is the route, and it must NOT start with
// "marketplace" because Spotify treats that path as the built-in Marketplace app.

"use strict";

const React = Spicetify.React;
const { useState, useEffect, useRef, useCallback, useMemo } = React;

// ============================================================ Constants
const STORE_KEY = "marketplace-favorites:v1";
const MARKETPLACE_KEYS = {
  installedExtensions: "marketplace:installed-extensions",
  installedSnippets: "marketplace:installed-snippets",
  installedThemes: "marketplace:installed-themes",
  themeInstalled: "marketplace:theme-installed",
  localTheme: "mpplus:local-theme",
  officialLocalTheme: "marketplace:local-theme",
  localColorScheme: "mpplus:local-color-scheme",
  preparedApps: "mpplus:prepared-apps",
  disabledItems: "mpplus:disabled-items",
  updateBackups: "mpplus:update-backups",
};
const GH_API = "https://api.github.com";
const RAW_GH = "https://raw.githubusercontent.com";
const SNIPPETS_URL = `${RAW_GH}/spicetify/marketplace/main/resources/snippets.json`;
const BLACKLIST_URL = `${RAW_GH}/spicetify/marketplace/main/resources/blacklist.json`;
const PER_PAGE = 100;
const APP_VERSION = "1.2.8";

// Marketplace+ self-update check (separate from installed-item updates). The app
// is installed as a Spicetify CustomApp, so the check reads the version declared
// in the published repository's Apps/mpplus/manifest.json and shows the
// matching manual update command. The About panel reports when the published
// manifest is missing, unreadable, or has no version.
const MPPLUS_UPDATE_REPO = "10k-Reaper/spicetify-extensions";
const MPPLUS_UPDATE_BRANCH = "main";
const MPPLUS_UPDATE_MANIFEST_PATH = "Apps/mpplus/manifest.json";

function normalizeVersion(value) {
  return String(value || "").trim().replace(/^v/i, "");
}
function versionParts(value) {
  return normalizeVersion(value).split(/[.+-]/).slice(0, 3).map(part => {
    const number = parseInt(part, 10);
    return Number.isFinite(number) ? number : 0;
  });
}
function compareVersions(a, b) {
  const left = versionParts(a), right = versionParts(b);
  for (let index = 0; index < 3; index++) {
    const x = left[index] || 0, y = right[index] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}
async function checkMarketplacePlusUpdate({ force = false } = {}) {
  if (!MPPLUS_UPDATE_REPO) return { configured: false, installed: normalizeVersion(APP_VERSION) };
  const url = `${RAW_GH}/${MPPLUS_UPDATE_REPO}/${MPPLUS_UPDATE_BRANCH}/${MPPLUS_UPDATE_MANIFEST_PATH}`;
  const { data, error } = await fetchWithCache(url, force ? { force: true } : {});
  if (!data || typeof data !== "object") {
    if (error === 404) return { configured: true, installed: normalizeVersion(APP_VERSION), error: "The published Marketplace+ version has not been uploaded yet." };
    return { configured: true, installed: normalizeVersion(APP_VERSION), error: error ? `Could not read the published version (${error}).` : "The published manifest did not include version information." };
  }
  const latest = normalizeVersion(data.version || data.appVersion || "");
  if (!latest) return { configured: true, installed: normalizeVersion(APP_VERSION), error: "The published manifest does not declare a version." };
  return { configured: true, installed: normalizeVersion(APP_VERSION), latest, available: compareVersions(latest, APP_VERSION) > 0 };
}
function marketplacePlusUpdateCommand() {
  if (!MPPLUS_UPDATE_REPO) return "";
  const repoUrl = `https://github.com/${MPPLUS_UPDATE_REPO}`;
  const os = String(Spicetify.Platform?.PlatformData?.os_name || (typeof navigator !== "undefined" ? navigator.platform : "") || "").toLowerCase();
  if (os.includes("win")) {
    return `$dst="$env:APPDATA\\spicetify\\CustomApps\\mpplus"; $tmp="$env:TEMP\\mpplus-update"; Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue; git clone --depth 1 ${repoUrl} $tmp; New-Item -ItemType Directory -Force $dst | Out-Null; Copy-Item -Recurse -Force "$tmp\\Apps\\mpplus\\*" $dst; spicetify apply`;
  }
  return `dst="$HOME/.config/spicetify/CustomApps/mpplus"; tmp="$(mktemp -d)"; git clone --depth 1 ${repoUrl} "$tmp/mpplus-update" && mkdir -p "$dst" && cp -R "$tmp/mpplus-update/Apps/mpplus/." "$dst/" && spicetify apply`;
}

// Versioned Marketplace+ user data. Installed item registries stay in the
// official Marketplace keys; only private user data lives under this prefix.
const DATA_PREFIX = "mpplus:data:v1:";
const DATA_KEYS = {
  preferences: `${DATA_PREFIX}preferences`,
  collections: `${DATA_PREFIX}collections`,
  recentlyViewed: `${DATA_PREFIX}recently-viewed`,
  searchHistory: `${DATA_PREFIX}search-history`,
  trendSnapshots: `${DATA_PREFIX}trend-snapshots`,
};
const DATA_SCHEMA_VERSION = 1;
const MAX_RECENTLY_VIEWED = 50;
const MAX_SEARCH_HISTORY = 30;
const MAX_TREND_OBSERVATIONS = 90;
const VALID_TYPES = new Set(["extension", "theme", "snippet", "app"]);
const SORT_IDS = ["favorites", "mpplus-favs", "stars", "recent", "oldest", "updated", "name-asc", "name-desc", "author-asc", "author-desc"];
const UPDATE_NOTIFICATION_MODES = ["all", "themes", "extensions", "none"];

// Preferences are deliberately flat per category so each tab can restore its
// own browsing state without leaking filters into another category.
const DEFAULT_PREFERENCES = {
  schemaVersion: DATA_SCHEMA_VERSION,
  showArchived: false,
  compactMode: false,
  shortcutsEnabled: true,
  updateNotifications: "all",
  lastUpdateCheckAt: 0,
  lastNotifiedUpdateFingerprint: "",
  selectedTab: "extensions",
  sortByCategory: {},
  tagsByCategory: {},
  tagModeByCategory: {},
  searchScopeByCategory: {},
};

const TABS = [
  { id: "extensions", label: "Extensions", topic: "spicetify-extensions" },
  { id: "themes", label: "Themes", topic: "spicetify-themes" },
  { id: "snippets", label: "Snippets", topic: null },
  { id: "apps", label: "Apps", topic: "spicetify-apps" },
  { id: "installed", label: "Installed", topic: null },
  { id: "discover", label: "Discover", topic: null },
];
const DISCOVER_TYPE_TOPICS = {
  extension: { topic: "spicetify-extensions", tabId: "extensions" },
  theme: { topic: "spicetify-themes", tabId: "themes" },
  app: { topic: "spicetify-apps", tabId: "apps" },
};
const TREND_WINDOW_DAYS = 30;
const MAX_DISCOVER_ITEMS = 120;

const SORT_OPTIONS = [
  { id: "favorites", label: "Favorites first" },
  { id: "mpplus-favs", label: "Marketplace+ Favorites", isNew: true },
  { id: "stars", label: "GitHub Stars" },
  { id: "recent", label: "Recently Added" },
  { id: "oldest", label: "Oldest" },
  { id: "updated", label: "Most Recently Updated" },
  { id: "name-asc", label: "Name (A-Z)" },
  { id: "name-desc", label: "Name (Z-A)" },
  { id: "author-asc", label: "Author (A-Z)" },
  { id: "author-desc", label: "Author (Z-A)" },
];

// ============================================================ Helpers
function norm(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
function relativeTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return d.toLocaleDateString();
}
function initials(str) {
  const parts = str.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
function formatCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n >= 1000000) return `${(n / 1000000).toFixed(n >= 10000000 ? 0 : 1)}m`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return String(Math.floor(n));
}
function formatDate(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  try { return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); }
  catch { return d.toISOString().slice(0, 10); }
}
function repoMetadata(item) {
  const rows = [];
  // The modal keeps the metadata card (including Stars), but not the relative
  // Updated label already shown on catalog cards.
  const add = (label, value, title) => { if (value !== "" && value != null) rows.push({ label, value: String(value), title: title || "" }); };
  add("Stars", formatCount(item.stars ?? item.stargazers_count), "GitHub stars");
  add("Forks", formatCount(item.forks_count ?? item.forks), "Repository forks");
  add("Open issues", formatCount(item.open_issues_count ?? item.open_issues), "Open issues and pull requests");
  add("Language", item.language, "Primary repository language");
  if (item.license?.spdx_id && item.license.spdx_id !== "NOASSERTION") add("License", item.license.spdx_id, item.license.name || "");
  else if (item.license?.name) add("License", item.license.name, "");
  add("Created", formatDate(item.created_at || item.created), "Repository creation date");
  add("Branch", item.default_branch || item.branch, "Default branch");
  return rows;
}
function itemTagsForRecommendation(item) {
  return new Set((item?.tags || []).map(tag => String(tag).toLowerCase()).filter(Boolean));
}
function measuredStarGrowth(item, snapshots, now = Date.now()) {
  const entry = snapshots?.repositories?.[trendRepositoryId(itemRepoUser(item), itemRepoName(item))];
  if (!entry || !Array.isArray(entry.observations) || entry.observations.length < 2) return null;
  const cutoff = now - TREND_WINDOW_DAYS * 86400000;
  const observations = entry.observations
    .filter(observation => {
      const time = new Date(observation.date + "T00:00:00Z").getTime();
      return Number.isFinite(time) && time >= cutoff;
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  if (observations.length < 2) return null;
  const first = observations[0];
  const last = observations[observations.length - 1];
  const firstTime = new Date(first.date + "T00:00:00Z").getTime();
  const lastTime = new Date(last.date + "T00:00:00Z").getTime();
  const days = Math.max(1, Math.round((lastTime - firstTime) / 86400000));
  const delta = Number(last.stars) - Number(first.stars);
  if (!Number.isFinite(delta) || days < 1) return null;
  return { delta, days, from: first.stars, to: last.stars };
}
function mergeCatalogItems(previous, incoming) {
  const out = [];
  const seen = new Set();
  for (const item of [...(previous || []), ...(incoming || [])]) {
    if (!item) continue;
    const id = stableItemId(item);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(item);
  }
  return out.slice(-MAX_DISCOVER_ITEMS * 4);
}

// FNV-1a 32-bit, base36, 7 chars - matches marketplace-favorites.js
function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(7, "0");
}

// ============================================================ Favorites Store (shared with marketplace-favorites.js)
let favStore = { v: 1, ids: {}, base: [], backup: null, lastSync: 0 };
function loadFavs() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) { const p = JSON.parse(raw); if (p && p.v === 1) favStore = p; }
  } catch {}
}
function saveFavs() { try { localStorage.setItem(STORE_KEY, JSON.stringify(favStore)); } catch {} }
function isFav(hash) { return Object.prototype.hasOwnProperty.call(favStore.ids, hash); }
function toggleFav(hash, title, type) {
  // Re-read first: Marketplace Favorites writes the same record, and saving a
  // stale in-memory copy would erase its changes.
  loadFavs();
  const favorited = !isFav(hash);
  if (!favorited) delete favStore.ids[hash];
  else favStore.ids[hash] = { n: title || "", t: Date.now(), ...(type ? { ty: type } : {}) };
  saveFavs();
  window.dispatchEvent(new CustomEvent("mpplus:favs-changed", { detail: { hash } }));
  return favorited;
}
function computeCardHash(item) {
  const title = norm(item.title || item.manifest?.name || "");
  const authors = (item.authors || []).map(a => {
    if (a && a.url) {
      try {
        const seg = new URL(a.url).pathname.replace(/\/+$/, "").split("/").pop();
        if (seg) return seg.toLowerCase();
      } catch {}
    }
    return String(a?.login || a?.name || "").trim().toLowerCase();
  }).filter(Boolean).sort().join(",");
  return fnv(title.toLowerCase() + "|" + authors);
}
loadFavs();

// ============================================================ Marketplace+ community popularity
// Three separate concepts, kept separate in the data model and the UI:
//   - GitHub Stars: item.stars, public repository popularity reported by GitHub.
//   - My Favorites: favStore, this user's local record (shared with the
//     Marketplace Favorites extension) toggled by StarButton.
//   - Marketplace+ Favorites: an aggregate count of Marketplace+ users who
//     favorited the same stable item, served by the optional popularity
//     service in Apps/mpplus/server. Counts are cache state, never user data.
const POPULARITY_ENDPOINT = "";
const POPULARITY_CACHE_KEY = "mpplus:popularity-cache:v1";
const POPULARITY_QUEUE_KEY = "mpplus:popularity-queue:v1";
const POPULARITY_CLIENT_KEY = "mpplus:popularity-client:v1";
const POPULARITY_CACHE_TTL = 10 * 60 * 1000;
const POPULARITY_BATCH_SIZE = 40;
const POPULARITY_QUEUE_MAX = 400;

function popularityConfigured() {
  return Boolean(String(POPULARITY_ENDPOINT || "").trim());
}
function popularityBaseUrl() {
  return String(POPULARITY_ENDPOINT || "").replace(/\/+$/, "");
}
function readPopularityCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(POPULARITY_CACHE_KEY) || "null");
    if (raw && raw.v === 1 && raw.counts && typeof raw.counts === "object") return { v: 1, counts: raw.counts };
  } catch {}
  return { v: 1, counts: {} };
}
let popularityCache = readPopularityCache();
function savePopularityCache() {
  const entries = Object.entries(popularityCache.counts);
  if (entries.length > 2000) {
    entries.sort((a, b) => (Number(b[1]?.at) || 0) - (Number(a[1]?.at) || 0));
    popularityCache.counts = Object.fromEntries(entries.slice(0, 2000));
  }
  try { localStorage.setItem(POPULARITY_CACHE_KEY, JSON.stringify(popularityCache)); } catch {}
}
function popularityCountFor(item) {
  if (!popularityConfigured()) return null;
  const id = stableItemId(item);
  const record = id ? popularityCache.counts[id] : null;
  return record && Number.isFinite(record.c) ? record.c : null;
}
function popularityEntryAge(id) {
  const record = popularityCache.counts[id];
  return record && Number.isFinite(record.at) ? Date.now() - record.at : Infinity;
}
function notifyPopularityChanged() {
  try { window.dispatchEvent(new CustomEvent("mpplus:popularity-changed")); } catch {}
}

// Anonymous, random install id. It only lets the service count one device once
// per item and reverse a favorite; it is not a GitHub account or user identity.
function popularityClientId() {
  try {
    let id = localStorage.getItem(POPULARITY_CLIENT_KEY);
    if (!id) {
      let generated = "";
      try {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        generated = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
      } catch {}
      id = generated || `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(POPULARITY_CLIENT_KEY, id);
    }
    return id;
  } catch { return "anonymous"; }
}
function randomEventId() {
  try { if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID(); } catch {}
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

// Reuse the same patterns as the GitHub cache: one serialized queue, a small
// gap between requests, and one in-flight promise per item so simultaneous
// catalog renders never trigger duplicate count requests.
const popularityRequestQueue = { tail: Promise.resolve(), lastRequestAt: 0 };
const popularityPending = new Map();
async function popularityFetch(url, options = {}) {
  const previous = popularityRequestQueue.tail;
  let release;
  popularityRequestQueue.tail = new Promise(resolve => { release = resolve; });
  await previous;
  try {
    const due = popularityRequestQueue.lastRequestAt + 400;
    if (due > Date.now()) await sleep(due - Date.now());
    const res = await fetch(url, { ...options, cache: "no-store" });
    popularityRequestQueue.lastRequestAt = Date.now();
    return res;
  } finally { release(); }
}

async function loadPopularityCounts(entries, options = {}) {
  if (!popularityConfigured()) return 0;
  const force = Boolean(options.force);
  const ids = [];
  const seen = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const id = typeof entry === "string" ? entry : stableItemId(entry);
    if (!id || id.startsWith("catalog:") || seen.has(id) || popularityPending.has(id)) continue;
    if (!force && popularityEntryAge(id) < POPULARITY_CACHE_TTL) continue;
    seen.add(id); ids.push(id);
  }
  if (!ids.length) return 0;
  let updated = 0;
  for (let offset = 0; offset < ids.length; offset += POPULARITY_BATCH_SIZE) {
    const chunk = ids.slice(offset, offset + POPULARITY_BATCH_SIZE);
    const task = (async () => {
      try {
        const url = `${popularityBaseUrl()}/counts?ids=${encodeURIComponent(chunk.join(","))}`;
        const res = await popularityFetch(url, { headers: { accept: "application/json" } });
        if (!res.ok) return 0;
        const payload = await res.json();
        const counts = payload && payload.counts && typeof payload.counts === "object" ? payload.counts : {};
        let changed = 0;
        for (const id of chunk) {
          const value = Number(counts[id]);
          if (!Number.isFinite(value) || value < 0) continue;
          popularityCache.counts[id] = { c: Math.floor(value), at: Date.now() };
          changed++;
        }
        if (changed) { savePopularityCache(); notifyPopularityChanged(); }
        return changed;
      } catch { return 0; }
    })();
    for (const id of chunk) popularityPending.set(id, task);
    updated += await task;
    for (const id of chunk) if (popularityPending.get(id) === task) popularityPending.delete(id);
  }
  return updated;
}

function readPopularityQueue() {
  try {
    const raw = JSON.parse(localStorage.getItem(POPULARITY_QUEUE_KEY) || "null");
    if (raw && raw.v === 1 && Array.isArray(raw.items)) {
      return raw.items.filter(item => item && typeof item.id === "string" && (item.action === "favorite" || item.action === "unfavorite") && typeof item.eventId === "string");
    }
  } catch {}
  return [];
}
let popularityQueue = readPopularityQueue();
function savePopularityQueue() {
  popularityQueue = popularityQueue.slice(-POPULARITY_QUEUE_MAX);
  try { localStorage.setItem(POPULARITY_QUEUE_KEY, JSON.stringify({ v: 1, items: popularityQueue })); } catch {}
}
function pendingPopularityEvents() { return popularityQueue.length; }

// Replace any queued event for the same item: only the latest personal state
// matters, which keeps offline flushes small and avoids contradictory events.
function recordFavoritePopularity(item, favorited) {
  if (!popularityConfigured()) return;
  const id = stableItemId(item);
  if (!id || id.startsWith("catalog:")) return;
  const entry = { id, action: favorited ? "favorite" : "unfavorite", eventId: randomEventId(), at: Date.now() };
  popularityQueue = popularityQueue.filter(event => event.id !== id);
  popularityQueue.push(entry);
  savePopularityQueue();
  flushPopularityQueue().then(synced => { if (synced) loadPopularityCounts([id], { force: true }).catch(() => {}); }).catch(() => {});
}

// Each event carries its own id and the service records it idempotently, so a
// retry after a dropped response cannot inflate (or double-reverse) a count.
let popularityFlushTask = null;
async function flushPopularityQueue() {
  if (!popularityConfigured() || !popularityQueue.length) return 0;
  if (popularityFlushTask) return popularityFlushTask;
  popularityFlushTask = (async () => {
    let synced = 0;
    while (popularityQueue.length) {
      const batch = popularityQueue.slice(0, POPULARITY_BATCH_SIZE);
      try {
        const res = await popularityFetch(`${popularityBaseUrl()}/events`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            clientId: popularityClientId(),
            events: batch.map(event => ({ id: event.id, action: event.action, eventId: event.eventId })),
          }),
        });
        if (!res.ok) break;
        const sent = new Set(batch.map(event => event.eventId));
        popularityQueue = popularityQueue.filter(event => !sent.has(event.eventId));
        savePopularityQueue();
        synced += batch.length;
      } catch { break; }
    }
    return synced;
  })().finally(() => { popularityFlushTask = null; });
  return popularityFlushTask;
}

// ============================================================ Persistent, rate-aware GitHub cache
// GitHub's unauthenticated REST quota is shared by the user's public IP. Keep
// repository pages and manifests across Spotify restarts, deduplicate requests,
// serialize API calls, and retain stale data when GitHub temporarily blocks us.
const manifestCache = new Map();
const GITHUB_CACHE_PREFIX = "mpplus:github-cache:v2:";
const GITHUB_CACHE_MAX_BYTES = 1800000;
const CACHE_TTLS = {
  search: 30 * 60 * 1000,
  manifest: 12 * 60 * 60 * 1000,
  snippets: 12 * 60 * 60 * 1000,
  blacklist: 6 * 60 * 60 * 1000,
  repository: 6 * 60 * 60 * 1000,
  default: 4 * 60 * 60 * 1000,
};
const inFlightRequests = new Map();
const GITHUB_RATE_STATE_KEY = "mpplus:github-rate-state:v1";
function readGithubRateState() {
  try {
    const value = JSON.parse(localStorage.getItem(GITHUB_RATE_STATE_KEY) || "null");
    if (value && Number.isFinite(value.rateLimitUntil) && Number.isFinite(value.secondaryBackoff)) return value;
  } catch {}
  return { rateLimitUntil: 0, secondaryBackoff: 60000 };
}
const persistedGithubRateState = readGithubRateState();
const githubApiQueue = {
  tail: Promise.resolve(),
  lastRequestAt: 0,
  lastSearchAt: 0,
  rateLimitUntil: persistedGithubRateState.rateLimitUntil,
  secondaryBackoff: Math.min(Math.max(persistedGithubRateState.secondaryBackoff, 60000), 30 * 60 * 1000),
};
function persistGithubRateState() {
  try {
    localStorage.setItem(GITHUB_RATE_STATE_KEY, JSON.stringify({
      rateLimitUntil: githubApiQueue.rateLimitUntil,
      secondaryBackoff: githubApiQueue.secondaryBackoff,
    }));
  } catch {}
}

function cacheStorageKey(key) { return GITHUB_CACHE_PREFIX + fnv(String(key)); }
function clearGithubCaches() {
  let count = 0;
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(GITHUB_CACHE_PREFIX) || key.startsWith("mpplus:text:")) {
        localStorage.removeItem(key); count++;
      }
    }
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith("mpplus:text:") || key.startsWith("mpplus:text-fail:")) {
        sessionStorage.removeItem(key); count++;
      }
    }
  } catch {}
  // Drop in-memory copies too, so the next load actually refetches.
  try { manifestCache.clear(); noManifests.clear(); } catch {}
  return count;
}
function cacheTtlFor(key) {
  const value = String(key || "");
  if (/\/search\/repositories\?/.test(value)) return CACHE_TTLS.search;
  if (/\/manifest\.json(?:\?|$)/i.test(value) || /^[^/]+\/[^/]+$/.test(value)) return CACHE_TTLS.manifest;
  if (/snippets\.json/i.test(value)) return CACHE_TTLS.snippets;
  if (/blacklist\.json/i.test(value)) return CACHE_TTLS.blacklist;
  if (/api\.github\.com\/repos\/[^/]+\/[^/?]+\/commits\//i.test(value)) return 5 * 60 * 1000;
  if (/api\.github\.com\/repos\/[^/]+\/[^/?]+(?:\?|$)/i.test(value)) return CACHE_TTLS.repository;
  if (value === "noManifests") return 6 * 60 * 60 * 1000;
  return CACHE_TTLS.default;
}
function readCacheEntry(key) {
  const storageKey = cacheStorageKey(key);
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.__mpplusCache === 2 && Object.prototype.hasOwnProperty.call(parsed, "data")) return parsed;
    }
  } catch {}
  // Read older sessionStorage entries so upgrading does not discard this
  // Spotify session's already-fetched catalog.
  try {
    const raw = sessionStorage.getItem(key);
    if (raw != null) return { __mpplusCache: 1, data: JSON.parse(raw), etag: null, lastModified: null, fetchedAt: 0, expiresAt: 0 };
  } catch {}
  return null;
}
function getCache(key) {
  const entry = readCacheEntry(key);
  return entry && entry.expiresAt > Date.now() ? entry.data : null;
}
function setCache(key, val, meta = {}) {
  const now = Date.now();
  const entry = {
    __mpplusCache: 2,
    data: val,
    etag: meta.etag || null,
    lastModified: meta.lastModified || null,
    fetchedAt: now,
    expiresAt: now + (meta.ttl || cacheTtlFor(key)),
  };
  try {
    const serialized = JSON.stringify(entry);
    if (serialized.length <= GITHUB_CACHE_MAX_BYTES) localStorage.setItem(cacheStorageKey(key), serialized);
  } catch {}
  try { sessionStorage.setItem(key, JSON.stringify(val)); } catch {}
}
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, Math.max(0, ms))); }

async function scheduleGithubApiRequest(url, request) {
  const previous = githubApiQueue.tail;
  let release;
  githubApiQueue.tail = new Promise(resolve => { release = resolve; });
  await previous;
  try {
    const isSearch = /api\.github\.com\/search\//i.test(url);
    // Leave headroom below GitHub's unauthenticated 10/minute search quota.
    const gap = isSearch ? 8000 : 1000;
    const dueAt = Math.max(
      githubApiQueue.rateLimitUntil,
      githubApiQueue.lastRequestAt + 1000,
      isSearch ? githubApiQueue.lastSearchAt + gap : 0,
    );
    if (dueAt > Date.now()) await sleep(dueAt - Date.now());
    const response = await request();
    const now = Date.now();
    githubApiQueue.lastRequestAt = now;
    if (isSearch) githubApiQueue.lastSearchAt = now;

    const remainingHeader = response.headers?.get("x-ratelimit-remaining");
    const resetHeader = response.headers?.get("x-ratelimit-reset");
    const remaining = remainingHeader == null || remainingHeader === "" ? NaN : Number(remainingHeader);
    const resetSeconds = resetHeader == null || resetHeader === "" ? NaN : Number(resetHeader);
    if (Number.isFinite(remaining) && remaining === 0 && Number.isFinite(resetSeconds) && resetSeconds > 0) {
      githubApiQueue.rateLimitUntil = Math.max(githubApiQueue.rateLimitUntil, resetSeconds * 1000);
      persistGithubRateState();
    }

    const retryAfterHeader = response.headers?.get("retry-after");
    const retryAfter = retryAfterHeader == null || retryAfterHeader === "" ? NaN : Number(retryAfterHeader);
    const hasRetryAfter = Number.isFinite(retryAfter) && retryAfter > 0;
    const resetAt = Number.isFinite(resetSeconds) && resetSeconds > 0 ? resetSeconds * 1000 : 0;
    let secondaryRateLimit = false;
    if (response.status === 403 && !hasRetryAfter && remaining !== 0) {
      try { secondaryRateLimit = /rate limit|secondary rate/i.test(await response.clone().text()); } catch {}
    }
    if (response.status === 429 || hasRetryAfter || secondaryRateLimit) {
      const waitUntil = hasRetryAfter ? now + retryAfter * 1000
        : remaining === 0 && resetAt > now ? resetAt
        : now + githubApiQueue.secondaryBackoff;
      githubApiQueue.rateLimitUntil = Math.max(githubApiQueue.rateLimitUntil, waitUntil);
      githubApiQueue.secondaryBackoff = Math.min(githubApiQueue.secondaryBackoff * 2, 30 * 60 * 1000);
      persistGithubRateState();
    } else if (response.ok) {
      githubApiQueue.secondaryBackoff = 60000;
      if (githubApiQueue.rateLimitUntil <= now) githubApiQueue.rateLimitUntil = 0;
      persistGithubRateState();
    }
    return response;
  } finally {
    release();
  }
}

async function fetchWithCache(url, options = {}) {
  if (inFlightRequests.has(url)) return inFlightRequests.get(url);
  const { force = false, ...fetchOptions } = options;
  const task = (async () => {
    const cached = readCacheEntry(url);
    const now = Date.now();
    if (!force && cached && cached.expiresAt > now) return { data: cached.data, fromCache: true };
    if (/^https:\/\/api\.github\.com\//i.test(url) && now < githubApiQueue.rateLimitUntil) {
      return { data: cached?.data ?? null, fromCache: Boolean(cached), stale: Boolean(cached), error: "RATE_LIMIT" };
    }
    try {
      const headers = new Headers(fetchOptions.headers || {});
      if (cached?.etag) headers.set("If-None-Match", cached.etag);
      if (cached?.lastModified) headers.set("If-Modified-Since", cached.lastModified);
      const execute = () => fetch(url, { ...fetchOptions, headers });
      const res = /^https:\/\/api\.github\.com\//i.test(url)
        ? await scheduleGithubApiRequest(url, execute)
        : await execute();
      if (res.status === 304 && cached) {
        setCache(url, cached.data, { etag: cached.etag, lastModified: cached.lastModified });
        return { data: cached.data, fromCache: true, revalidated: true };
      }
      if (res.status === 403 || res.status === 429) {
        const retryAfterHeader = res.headers?.get("retry-after");
        const retryAfter = retryAfterHeader == null || retryAfterHeader === "" ? NaN : Number(retryAfterHeader);
        const remainingHeader = res.headers?.get("x-ratelimit-remaining");
        const remaining = remainingHeader == null || remainingHeader === "" ? NaN : Number(remainingHeader);
        let rateLimited = res.status === 429 || (Number.isFinite(retryAfter) && retryAfter > 0) || (Number.isFinite(remaining) && remaining === 0);
        if (!rateLimited) {
          try { rateLimited = /rate limit|secondary rate/i.test(await res.clone().text()); } catch {}
        }
        if (rateLimited) {
          // API requests have already updated the shared cooldown inside the
          // serialized queue, before the next queued request can begin.
          // Raw-content hosts are outside that queue, so give repeated 403s a
          // conservative cooldown as well when they identify a rate limit.
          if (!/^https:\/\/api\.github\.com\//i.test(url)) {
            githubApiQueue.rateLimitUntil = Math.max(githubApiQueue.rateLimitUntil, Date.now() + githubApiQueue.secondaryBackoff);
            githubApiQueue.secondaryBackoff = Math.min(githubApiQueue.secondaryBackoff * 2, 30 * 60 * 1000);
            persistGithubRateState();
          }
          return { data: cached?.data ?? null, fromCache: Boolean(cached), stale: Boolean(cached), error: "RATE_LIMIT" };
        }
      }
      if (!res.ok) {
        const staleServerData = res.status >= 500 ? cached?.data ?? null : null;
        return { data: staleServerData, fromCache: Boolean(staleServerData), stale: Boolean(staleServerData), error: res.status };
      }
      const data = await res.json();
      setCache(url, data, { etag: res.headers?.get("etag"), lastModified: res.headers?.get("last-modified") });
      return { data, fromCache: false };
    } catch (e) {
      if (cached) return { data: cached.data, fromCache: true, stale: true, error: e.message };
      return { data: null, fromCache: false, error: e.message };
    }
  })();
  inFlightRequests.set(url, task);
  try { return await task; }
  finally { if (inFlightRequests.get(url) === task) inFlightRequests.delete(url); }
}
const noManifests = new Set(Array.isArray(getCache("noManifests")) ? getCache("noManifests") : []);

// GitHub's Search API only returns the first 1000 results per query. If we
// request sort=stars&order=desc, every repo with only a handful of stars —
// and any favorite that lives on one — is pushed past that cap and can never
// be paged to. So only "updated" orderings are sent to GitHub; stars / name /
// author sorts are applied client-side on top of the broad updated window.
function buildSearchUrl(topic, sort, page, searchText = "", scope = "catalog") {
  // Catalog mode follows the official Marketplace topic taxonomy. The wider
  // mode also finds untagged Spicetify projects by requiring Spicetify in the
  // repository metadata or README.
  const terms = scope === "all" ? ["spicetify"] : [`topic:${topic}`];
  const text = String(searchText || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  // Search names, descriptions, topics, and README text. GitHub qualifiers
  // such as user:OWNER and org:ORG remain usable in the query.
  if (text) terms.unshift(`${text} in:name,description,topics,readme`);
  let url = `${GH_API}/search/repositories?q=${encodeURIComponent(terms.join(" "))}&per_page=${PER_PAGE}`;
  if (sort === "oldest") url += "&sort=updated&order=asc";
  else if (sort === "recent") url += "&sort=updated&order=desc";
  if (page) url += "&page=" + page;
  return url;
}

async function fetchManifest(user, repo, branch, options = {}) {
  const key = `${user}/${repo}`;
  if (options.force) {
    manifestCache.delete(key);
    if (noManifests.delete(key)) setCache("noManifests", [...noManifests]);
  }
  if (manifestCache.has(key)) return manifestCache.get(key);
  if (noManifests.has(key)) return null;
  const cached = options.force ? null : getCache(key);
  if (cached) { manifestCache.set(key, cached); return cached; }
  const url = `${RAW_GH}/${user}/${repo}/${branch}/manifest.json${options.force ? `?mpplus=${Date.now()}` : ""}`;
  const { data, error } = await fetchWithCache(url, { force: Boolean(options.force), cache: options.force ? "no-cache" : "default" });
  if ((!data && error) || !data) {
    if (error === 404 || (!error && !data)) {
      noManifests.add(key);
      setCache("noManifests", [...noManifests]);
    }
    return null;
  }
  let manifests = Array.isArray(data) ? data : [data];
  manifests = manifests.filter(m => m && m.name);
  if (!manifests.length) {
    noManifests.add(key);
    setCache("noManifests", [...noManifests]);
    return null;
  }
  manifestCache.set(key, manifests);
  setCache(key, manifests);
  return manifests;
}

function normalizeMarketplaceType(value) {
  const type = String(value || "").trim().toLowerCase().replace(/[ _]+/g, "-");
  if (["theme", "themes"].includes(type)) return "theme";
  if (["extension", "extensions", "ext"].includes(type)) return "extension";
  if (["snippet", "snippets", "css-snippet"].includes(type)) return "snippet";
  if (["app", "apps", "custom-app", "custom-apps", "customapp"].includes(type)) return "app";
  return "";
}

function expectedTypeForTab(tabId) {
  return tabId === "extensions" ? "extension" : tabId === "themes" ? "theme" : tabId === "apps" ? "app" : "";
}

function classifyManifest(manifest, tabId) {
  const declared = normalizeMarketplaceType(manifest?.type || manifest?.category);
  if (declared) return declared;

  // A manifest with a stylesheet or color-scheme file is a theme even if the
  // repository is incorrectly tagged. Conversely, `main` by itself is an
  // executable extension/app entrypoint, not a theme.
  const hasThemeFiles = Boolean(
    manifest?.usercss || manifest?.schemes || manifest?.color_ini ||
    manifest?.colorIni || manifest?.user_css || manifest?.stylesheet
  );
  if (hasThemeFiles) return "theme";
  if (manifest?.main) return tabId === "apps" ? "app" : "extension";

  return expectedTypeForTab(tabId) || "extension";
}

// Turn a raw GitHub Search repo + its manifest(s) into render/install-ready
// items. Manifest metadata wins over GitHub topics, so an extension cannot be
// displayed under Themes just because its repository has a misleading topic.
async function enrichRepo(repo, tabId, bl, options = {}) {
  try {
    if (isBlacklisted(repo.html_url, bl)) return [];
    const manifests = await fetchManifest(repo.owner.login, repo.name, repo.default_branch, options);
    if (!manifests) return [];
    const base = `${RAW_GH}/${repo.owner.login}/${repo.name}/${repo.default_branch}/`;
    const abs = v => (typeof v === "string" && v ? (v.startsWith("http") ? v : base + v) : undefined);
    const expectedType = expectedTypeForTab(tabId);
    return manifests.map(m => {
      const type = classifyManifest(m, tabId);
      if (expectedType && type !== expectedType) return null;
      return {
        ...repo,
        stars: repo.stargazers_count || 0,
        lastUpdated: repo.pushed_at,
        created: repo.created_at,
        manifest: m,
        title: String(m.name),
        subtitle: m.description,
        authors: toAuthors(m.authors),
        tags: toTags(m.tags),
        user: repo.owner.login,
        repo: repo.name,
        branch: repo.default_branch,
        preview: abs(m.preview),
        imageURL: abs(m.preview),
        readmeURL: abs(m.readme) || base + "README.md",
        extensionURL: abs(m.main),
        cssURL: abs(m.usercss),
        schemesURL: abs(m.schemes),
        include: Array.isArray(m.include) ? m.include.slice() : [],
        type,
        id: `${repo.owner.login}/${repo.name}:${m.name}`,
      };
    }).filter(Boolean);
  } catch { return []; }
}

// Direct lookup for a favorite that fell outside the 1000-result search
// window: GitHub caps search at 1000, so a 3-star repo sorted by stars will
// never page in. Look it up by name instead.
async function findFavoriteRepo(hash, tabId, bl) {
  const rec = favStore.ids[hash];
  if (!rec || !rec.n) return [];
  const topic = tabId === "extensions" ? "spicetify-extensions" : tabId === "themes" ? "spicetify-themes" : "spicetify-apps";
  const cleaned = String(rec.n).replace(/[^\w .-]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const q = `topic:${topic} ${cleaned} in:name`;
  const url = `${GH_API}/search/repositories?q=${encodeURIComponent(q)}&per_page=10`;
  const { data } = await fetchWithCache(url);
  if (!data || !Array.isArray(data.items)) return [];
  const enriched = await mapWithConcurrency(data.items.slice(0, 10), 4, repo => enrichRepo(repo, tabId, bl));
  return enriched.flat().filter(Boolean).filter(it => computeCardHash(it) === hash);
}

async function loadBlacklist() {
  const { data } = await fetchWithCache(BLACKLIST_URL);
  const list = Array.isArray(data) ? data : data && Array.isArray(data.repos) ? data.repos : [];
  return list.filter(e => typeof e === "string");
}

function normalizeRepoSlug(s) {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?github\.com\//, "")
    .replace(/\.git$/, "")
    .replace(/^\/+|\/+$/g, "");
}

function matchWildcard(pattern, target) {
  if (pattern.includes("*")) {
    const re = new RegExp("^" + pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+") + "$");
    return re.test(target);
  }
  return target === pattern;
}

function isBlacklisted(url, blacklist) {
  const raw = String(url || "").trim().toLowerCase();
  const slug = normalizeRepoSlug(raw);
  for (const entry of blacklist) {
    const patRaw = String(entry || "").trim().toLowerCase();
    if (!patRaw) continue;
    const patSlug = normalizeRepoSlug(patRaw);
    if (slug && patSlug && matchWildcard(patSlug, slug)) return true;
    if (raw && matchWildcard(patRaw, raw)) return true;
  }
  return false;
}

// Manifests are user-written: authors may be missing, a single object or strings,
// tags may not be strings. Normalising once keeps every later .map/.join safe.
function toAuthors(a) {
  const arr = Array.isArray(a) ? a : (a ? [a] : []);
  return arr.map(x => {
    if (typeof x === "string") return { name: x, url: `https://github.com/${x}` };
    if (x && typeof x === "object") return { name: String(x.name || x.login || ""), url: String(x.url || "") };
    return null;
  }).filter(x => x && x.name);
}
function toTags(t) {
  const arr = Array.isArray(t) ? t : (t ? [t] : []);
  return arr.filter(x => typeof x === "string" || typeof x === "number").map(x => String(x).trim()).filter(Boolean);
}

async function fetchSnippets() {
  const { data } = await fetchWithCache(SNIPPETS_URL);
  if (!Array.isArray(data)) return [];
  return data.filter(s => s && s.title).map(s => ({
    ...s,
    title: String(s.title),
    code: String(s.code || s.css || s.content || ""),
    authors: toAuthors(s.authors),
    tags: toTags(s.tags),
    type: "snippet",
    id: `snippet:${String(s.title).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || encodeURIComponent(String(s.title))}`,
    imageURL: typeof s.preview === "string" ? (s.preview.startsWith("http") ? s.preview : `${RAW_GH}/spicetify/marketplace/main/${s.preview}`) : undefined,
  }));
}

// ============================================================ Install/Remove (mirrors Marketplace IndexedDB)
function openIdbStorage() {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB is unavailable and Marketplace.getStorage() is not loaded."));
  }

  const databaseName = "spicetify-marketplace";
  const createSettingsStore = (db, transaction, sourceName) => {
    const settings = db.createObjectStore("settings", { keyPath: "key" });
    if (!sourceName || !db.objectStoreNames.contains(sourceName)) return;
    const source = transaction.objectStore(sourceName);
    const cursorRequest = source.openCursor();
    cursorRequest.onsuccess = event => {
      const cursor = event.target.result;
      if (!cursor) return;
      const row = cursor.value;
      const value = row && typeof row === "object" && Object.prototype.hasOwnProperty.call(row, "value")
        ? row.value
        : row;
      if (typeof cursor.primaryKey === "string") {
        try { settings.put({ key: cursor.primaryKey, value }); } catch (error) {
          console.warn("[Marketplace+] Could not migrate a legacy Marketplace storage row", error);
        }
      }
      cursor.continue();
    };
  };

  const openDatabase = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("settings")) {
        const legacyName = ["keyval", "keyvaluepairs"].find(name => db.objectStoreNames.contains(name));
        createSettingsStore(db, request.transaction, legacyName);
      }
    };
    request.onerror = () => reject(request.error || new Error("Failed to open Marketplace IndexedDB"));
    request.onsuccess = async () => {
      let db = request.result;
      if (!db.objectStoreNames.contains("settings")) {
        const legacyName = ["keyval", "keyvaluepairs", ...Array.from(db.objectStoreNames)].find(name => db.objectStoreNames.contains(name));
        const nextVersion = db.version + 1;
        db.close();
        const upgrade = indexedDB.open(databaseName, nextVersion);
        upgrade.onupgradeneeded = () => createSettingsStore(upgrade.result, upgrade.transaction, legacyName);
        upgrade.onerror = () => reject(upgrade.error || new Error("Could not create the Marketplace-compatible settings store"));
        upgrade.onsuccess = () => resolve(upgrade.result);
        return;
      }
      resolve(db);
    };
  });

  const wrapDb = async db => {
    const storeName = "settings";
    const inspectStore = () => new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const store = tx.objectStore(storeName);
      const keyPath = store.keyPath;
      const cursorRequest = store.openCursor();
      cursorRequest.onsuccess = event => {
        const cursor = event.target.result;
        const sample = cursor ? cursor.value : null;
        resolve({ keyPath, useValueWrapper: Boolean(keyPath && sample && typeof sample === "object" && "value" in sample) });
      };
      cursorRequest.onerror = () => reject(cursorRequest.error || new Error("Could not inspect Marketplace storage"));
    });

    const { keyPath, useValueWrapper } = await inspectStore();
    const unwrap = row => row && typeof row === "object" && keyPath && keyPath in row && "value" in row ? row.value : row;
    const wrap = (key, value) => keyPath
      ? (useValueWrapper || value == null || typeof value !== "object" || Array.isArray(value)
        ? { [keyPath]: key, value }
        : { ...value, [keyPath]: key })
      : value;

    const run = (mode, callback) => new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result;
      try { result = callback(store); }
      catch (error) { reject(error); return; }
      tx.oncomplete = () => resolve(result && "result" in result ? result.result : result);
      tx.onerror = () => reject(tx.error || new Error("Marketplace IndexedDB transaction failed"));
      tx.onabort = () => reject(tx.error || new Error("Marketplace IndexedDB transaction aborted"));
    });

    const getAllMap = () => new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const map = new Map();
      const cursorRequest = tx.objectStore(storeName).openCursor();
      cursorRequest.onsuccess = event => {
        const cursor = event.target.result;
        if (cursor) {
          map.set(cursor.key, unwrap(cursor.value));
          cursor.continue();
        } else resolve(map);
      };
      cursorRequest.onerror = () => reject(cursorRequest.error || new Error("Could not read Marketplace storage"));
      tx.onerror = () => reject(tx.error || new Error("Marketplace storage read transaction failed"));
    });

    return {
      getItem: async key => unwrap(await run("readonly", store => store.get(key))),
      setItem: (key, value) => run("readwrite", store => store.put(wrap(key, value))),
      removeItem: key => run("readwrite", store => store.delete(key)),
      keys: () => run("readonly", store => store.getAllKeys()),
      mutateAsync: async mutate => {
        const before = await getAllMap();
        const after = new Map(before);
        await mutate(after);
        await new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, "readwrite");
          const store = tx.objectStore(storeName);
          for (const key of before.keys()) if (!after.has(key)) store.delete(key);
          for (const [key, value] of after) {
            if (value === undefined) store.delete(key);
            else if (before.get(key) !== value) store.put(wrap(key, value));
          }
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error || new Error("Marketplace IndexedDB mutation failed"));
          tx.onabort = () => reject(tx.error || new Error("Marketplace IndexedDB mutation aborted"));
        });
      },
    };
  };

  return openDatabase().then(db => wrapDb(db)).catch(error => {
    console.error("[Marketplace+] Failed to open the official Marketplace storage schema", error);
    throw error;
  });
}

function openLocalStorageStorage() {
  const relevantKey = key => typeof key === "string" && (key.startsWith("marketplace:") || key.startsWith("mpplus:"));
  const readMap = () => {
    const map = new Map();
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!relevantKey(key)) continue;
      const value = localStorage.getItem(key);
      if (value !== null) map.set(key, value);
    }
    return map;
  };
  return Promise.resolve({
    getItem: async key => localStorage.getItem(key),
    setItem: async (key, value) => localStorage.setItem(key, String(value)),
    removeItem: async key => localStorage.removeItem(key),
    keys: async () => [...readMap().keys()],
    mutateAsync: async mutate => {
      const before = readMap();
      const after = new Map(before);
      await mutate(after);
      for (const key of before.keys()) if (!after.has(key)) localStorage.removeItem(key);
      for (const [key, value] of after) {
        if (value === undefined) localStorage.removeItem(key);
        else if (before.get(key) !== value) localStorage.setItem(key, String(value));
      }
    },
  });
}

async function getStorage() {
  if (window.Marketplace && typeof Marketplace.getStorage === "function") {
    return await Marketplace.getStorage();
  }
  try {
    return await openIdbStorage();
  } catch (error) {
    if (typeof localStorage === "undefined") throw error;
    console.warn("[Marketplace+] IndexedDB unavailable; using the official Marketplace localStorage fallback.", error);
    return openLocalStorageStorage();
  }
}

// ============================================================ Versioned Marketplace+ user data
function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function sanitizeText(value, max = 500) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max);
}
function sanitizeTimestamp(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function sanitizeStableId(value) {
  return sanitizeText(value, 600).replace(/\s+/g, "");
}
function safeRecordKeys(value) {
  return isPlainObject(value)
    ? Object.keys(value).filter(key => key && key !== "__proto__" && key !== "constructor" && key !== "prototype")
    : [];
}
function decodeDataEnvelope(raw, fallback) {
  if (raw == null || raw === "") return fallback;
  let parsed;
  try { parsed = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return fallback; }
  if (isPlainObject(parsed) && parsed.v === DATA_SCHEMA_VERSION && Object.prototype.hasOwnProperty.call(parsed, "data")) return parsed.data;
  // Tolerate a direct value written by an earlier build.
  return parsed;
}
function encodeDataEnvelope(data) {
  return JSON.stringify({ v: DATA_SCHEMA_VERSION, updatedAt: Date.now(), data });
}
async function readUserData(key, fallback) {
  try {
    const store = await getStorage();
    return decodeDataEnvelope(await store.getItem(key), fallback);
  } catch (error) {
    console.warn("[Marketplace+] Could not read Marketplace+ data", key, error);
    return fallback;
  }
}
async function writeUserData(key, data) {
  const store = await getStorage();
  await store.setItem(key, encodeDataEnvelope(data));
  return data;
}
async function mutateUserData(key, fallback, mutate) {
  const store = await getStorage();
  let result = fallback;
  await store.mutateAsync(map => {
    const current = decodeDataEnvelope(map.get(key), fallback);
    result = mutate(current) ?? current;
    map.set(key, encodeDataEnvelope(result));
  });
  return result;
}

// ------------------------------------------------------------ Stable item IDs
// Repository identity + manifest entry point survives display-title changes.
// Snippets have no repository; their catalog slug is the best available ID.
function itemRepoUser(item) {
  return String(item?.user || item?.owner?.login || "").trim().toLowerCase();
}
function itemRepoName(item) {
  return String(item?.repo || (item?.owner ? item?.name : "") || "").trim().toLowerCase();
}
function stripRepositoryURL(raw, user, repo) {
  const value = String(raw || "").trim();
  if (!value || !user || !repo) return value;
  const u = user.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const r = repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`^https?://raw\\.githubusercontent\\.com/${u}/${r}/[^/]+/(.+)$`, "i"),
    new RegExp(`^https?://cdn\\.jsdelivr\\.net/gh/${u}/${r}@[^/]+/(.+)$`, "i"),
    new RegExp(`^https?://github\\.com/${u}/${r}/(?:blob|raw)/[^/]+/(.+)$`, "i"),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(value);
    if (match) return match[1];
  }
  return value;
}
function repositoryEntryPath(item) {
  const type = String(item?.type || "");
  const raw = type === "theme"
    ? (item?.manifest?.usercss || item?.cssURL || item?.manifest?.main || "user.css")
    : type === "app"
      ? ""
      : (item?.manifest?.main || item?.extensionURL || item?.main || "");
  if (!raw) return "";
  let value = stripRepositoryURL(raw, itemRepoUser(item), itemRepoName(item));
  value = String(value).replace(/\\/g, "/").split(/[?#]/)[0].replace(/^\.?\//, "").replace(/\/+/g, "/");
  return value.toLowerCase();
}
function stableItemId(item) {
  if (!item) return "";
  const type = VALID_TYPES.has(item.type) ? item.type : "extension";
  if (type === "snippet") {
    const key = item._installedKey || item.id || item.title || "";
    return `snippet:${normalizeSnippetKey(key) || fnv(String(key))}`;
  }
  const user = itemRepoUser(item);
  const repo = itemRepoName(item);
  if (user && repo) {
    if (type === "app") return `app:${user}/${repo}`;
    const entry = repositoryEntryPath(item);
    if (entry) return `repo:${user}/${repo}:${type}:${entry}`;
    const name = sanitizeText(item.manifest?.name || item.title || "", 200).toLowerCase();
    return `repo:${user}/${repo}:${type}:${name || "default"}`;
  }
  return `catalog:${type}:${fnv(`${item.title || ""}|${item.id || ""}|${(item.authors || []).map(a => a?.name || a?.login || "").join(",")}`)}`;
}
function stableItemSnapshot(item) {
  const authors = (item?.authors || []).slice(0, 4).map(a => sanitizeText(a?.name || a?.login || "", 80)).filter(Boolean);
  return {
    id: stableItemId(item),
    type: VALID_TYPES.has(item?.type) ? item.type : "extension",
    title: sanitizeText(item?.title || item?.manifest?.name || "", 200),
    subtitle: sanitizeText(item?.subtitle || item?.manifest?.description || item?.description || "", 300),
    user: itemRepoUser(item),
    repo: itemRepoName(item),
    hash: computeCardHash(item || {}),
    stars: Number.isFinite(item?.stars) ? item.stars : 0,
    imageURL: sanitizeText(item?.imageURL || item?.preview || "", 1000),
    authors,
    installedKey: sanitizeText(item?._installedKey || "", 600),
  };
}

// ------------------------------------------------------------ Preferences
function sanitizeCategoryMap(value, sanitizeValue) {
  const out = {};
  for (const category of safeRecordKeys(value)) {
    if (!["extensions", "themes", "snippets", "apps", "installed", "discover"].includes(category)) continue;
    const cleaned = sanitizeValue(value[category]);
    if (cleaned !== undefined) out[category] = cleaned;
  }
  return out;
}
function sanitizePreferences(input) {
  const src = isPlainObject(input) ? input : {};
  const out = {
    ...DEFAULT_PREFERENCES,
    sortByCategory: { ...DEFAULT_PREFERENCES.sortByCategory },
    tagsByCategory: { ...DEFAULT_PREFERENCES.tagsByCategory },
    tagModeByCategory: { ...DEFAULT_PREFERENCES.tagModeByCategory },
    searchScopeByCategory: { ...DEFAULT_PREFERENCES.searchScopeByCategory },
  };
  out.schemaVersion = DATA_SCHEMA_VERSION;
  out.showArchived = typeof src.showArchived === "boolean" ? src.showArchived : out.showArchived;
  out.compactMode = typeof src.compactMode === "boolean" ? src.compactMode : out.compactMode;
  out.shortcutsEnabled = typeof src.shortcutsEnabled === "boolean" ? src.shortcutsEnabled : out.shortcutsEnabled;
  out.updateNotifications = UPDATE_NOTIFICATION_MODES.includes(src.updateNotifications) ? src.updateNotifications : out.updateNotifications;
  out.lastUpdateCheckAt = sanitizeTimestamp(src.lastUpdateCheckAt);
  out.lastNotifiedUpdateFingerprint = sanitizeText(src.lastNotifiedUpdateFingerprint, 300);
  const tabIds = new Set([...TABS.map(tab => tab.id), "discover"]);
  out.selectedTab = tabIds.has(src.selectedTab) ? src.selectedTab : out.selectedTab;
  out.sortByCategory = sanitizeCategoryMap(src.sortByCategory, value => SORT_IDS.includes(value) ? value : undefined);
  out.tagsByCategory = sanitizeCategoryMap(src.tagsByCategory, value => {
    if (!Array.isArray(value)) return undefined;
    const tags = [...new Set(value.map(tag => sanitizeText(tag, 100).toLowerCase()).filter(Boolean))];
    return tags.length ? tags : undefined;
  });
  out.tagModeByCategory = sanitizeCategoryMap(src.tagModeByCategory, value => value === "OR" ? "OR" : value === "AND" ? "AND" : undefined);
  out.searchScopeByCategory = sanitizeCategoryMap(src.searchScopeByCategory, value => value === "all" ? "all" : value === "catalog" ? "catalog" : undefined);
  return out;
}
let preferencesCache = null;
async function loadPreferences(options = {}) {
  if (!options.force && preferencesCache) return preferencesCache;
  const stored = await readUserData(DATA_KEYS.preferences, null);
  let next = sanitizePreferences(stored || {});
  if (stored == null) {
    // One-time migration from the pre-data-layer key. The UI keeps the legacy
    // show-archived key in sync so older builds retain the setting.
    try {
      const legacy = localStorage.getItem("mpplus:show-archived");
      if (legacy !== null) next.showArchived = legacy === "1";
    } catch {}
    await writeUserData(DATA_KEYS.preferences, next).catch(() => {});
  }
  preferencesCache = next;
  return next;
}
async function savePreferences(patch) {
  const base = preferencesCache ? { ...preferencesCache } : sanitizePreferences(await loadPreferences());
  const next = sanitizePreferences({ ...base, ...(patch || {}) });
  await writeUserData(DATA_KEYS.preferences, next);
  preferencesCache = next;
  try { window.dispatchEvent(new CustomEvent("mpplus:prefs-changed", { detail: next })); } catch {}
  return next;
}

// ------------------------------------------------------------ Recently viewed
function sanitizeRecentlyViewed(input) {
  const list = Array.isArray(input) ? input : isPlainObject(input) && Array.isArray(input.items) ? input.items : [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    if (!isPlainObject(raw)) continue;
    const id = sanitizeStableId(raw.id) || (raw.hash ? `fav:${sanitizeText(raw.hash, 40)}` : "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      type: VALID_TYPES.has(raw.type) ? raw.type : "extension",
      title: sanitizeText(raw.title, 200),
      subtitle: sanitizeText(raw.subtitle, 300),
      user: sanitizeText(raw.user, 120).toLowerCase(),
      repo: sanitizeText(raw.repo, 120).toLowerCase(),
      hash: sanitizeText(raw.hash, 40),
      stars: Number.isFinite(raw.stars) ? Math.max(0, Math.floor(raw.stars)) : 0,
      imageURL: sanitizeText(raw.imageURL, 1000),
      authors: Array.isArray(raw.authors) ? raw.authors.map(name => sanitizeText(name, 80)).filter(Boolean).slice(0, 4) : [],
      installedKey: sanitizeText(raw.installedKey, 600),
      viewedAt: sanitizeTimestamp(raw.viewedAt) || Date.now(),
    });
  }
  out.sort((a, b) => b.viewedAt - a.viewedAt);
  return out.slice(0, MAX_RECENTLY_VIEWED);
}
async function loadRecentlyViewed() {
  const data = await readUserData(DATA_KEYS.recentlyViewed, { items: [] });
  return sanitizeRecentlyViewed(data);
}
async function recordRecentlyViewed(item) {
  if (!item) return [];
  const snapshot = stableItemSnapshot(item);
  if (!snapshot.id) return [];
  const now = Date.now();
  return mutateUserData(DATA_KEYS.recentlyViewed, { items: [] }, current => {
    const items = sanitizeRecentlyViewed(current).filter(entry => entry.id !== snapshot.id);
    items.unshift({ ...snapshot, viewedAt: now });
    return { items: sanitizeRecentlyViewed(items) };
  }).then(data => sanitizeRecentlyViewed(data));
}
async function clearRecentlyViewed(ids) {
  const remove = ids == null ? null : new Set(Array.isArray(ids) ? ids : [ids]);
  return mutateUserData(DATA_KEYS.recentlyViewed, { items: [] }, current => ({
    items: sanitizeRecentlyViewed(current).filter(entry => remove && !remove.has(entry.id)),
  })).then(data => sanitizeRecentlyViewed(data));
}

// ------------------------------------------------------------ Search history
function searchHistoryId(term, category, scope) {
  return fnv(`${String(term || "").trim().toLowerCase()}|${category || ""}|${scope || "catalog"}`);
}
function sanitizeSearchHistory(input) {
  const list = Array.isArray(input) ? input : isPlainObject(input) && Array.isArray(input.items) ? input.items : [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    if (!isPlainObject(raw)) continue;
    const term = sanitizeText(raw.term, 300);
    if (!term) continue;
    const category = sanitizeText(raw.category, 40) || "extensions";
    const scope = raw.scope === "all" ? "all" : "catalog";
    const id = sanitizeText(raw.id, 80) || searchHistoryId(term, category, scope);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, term, category, scope, searchedAt: sanitizeTimestamp(raw.searchedAt) || Date.now() });
  }
  out.sort((a, b) => b.searchedAt - a.searchedAt);
  return out.slice(0, MAX_SEARCH_HISTORY);
}
async function loadSearchHistory() {
  const data = await readUserData(DATA_KEYS.searchHistory, { items: [] });
  return sanitizeSearchHistory(data);
}
async function recordSearch(term, category, scope) {
  const cleanTerm = sanitizeText(term, 300);
  if (!cleanTerm) return loadSearchHistory();
  const cleanCategory = sanitizeText(category, 40) || "extensions";
  const cleanScope = scope === "all" ? "all" : "catalog";
  const entry = { id: searchHistoryId(cleanTerm, cleanCategory, cleanScope), term: cleanTerm, category: cleanCategory, scope: cleanScope, searchedAt: Date.now() };
  return mutateUserData(DATA_KEYS.searchHistory, { items: [] }, current => ({
    items: sanitizeSearchHistory([entry, ...sanitizeSearchHistory(current).filter(item => item.id !== entry.id)]),
  })).then(data => sanitizeSearchHistory(data));
}
async function removeSearchHistoryEntry(id) {
  return mutateUserData(DATA_KEYS.searchHistory, { items: [] }, current => ({
    items: sanitizeSearchHistory(current).filter(entry => entry.id !== id),
  })).then(data => sanitizeSearchHistory(data));
}
async function clearSearchHistory() {
  await writeUserData(DATA_KEYS.searchHistory, { items: [] });
  return [];
}

// ------------------------------------------------------------ Collections
function sanitizeCollectionItem(raw) {
  if (!isPlainObject(raw)) return null;
  const id = sanitizeStableId(raw.id);
  if (!id) return null;
  return {
    id,
    type: VALID_TYPES.has(raw.type) ? raw.type : "extension",
    title: sanitizeText(raw.title, 200),
    user: sanitizeText(raw.user, 120).toLowerCase(),
    repo: sanitizeText(raw.repo, 120).toLowerCase(),
    hash: sanitizeText(raw.hash, 40),
    addedAt: sanitizeTimestamp(raw.addedAt) || Date.now(),
  };
}
function sanitizeCollection(raw) {
  if (!isPlainObject(raw)) return null;
  const name = sanitizeText(raw.name, 80);
  if (!name) return null;
  const createdAt = sanitizeTimestamp(raw.createdAt) || Date.now();
  const id = sanitizeText(raw.id, 120) || `col:${fnv(`${name.toLowerCase()}|${createdAt}`)}`;
  const items = [];
  const seen = new Set();
  for (const entry of Array.isArray(raw.items) ? raw.items : []) {
    const item = sanitizeCollectionItem(entry);
    if (item && !seen.has(item.id)) { seen.add(item.id); items.push(item); }
  }
  return {
    id,
    name,
    description: sanitizeText(raw.description, 500),
    createdAt,
    updatedAt: sanitizeTimestamp(raw.updatedAt) || createdAt,
    items,
  };
}
function sanitizeCollections(input) {
  const list = Array.isArray(input) ? input : isPlainObject(input) && Array.isArray(input.collections) ? input.collections : [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const collection = sanitizeCollection(raw);
    if (collection && !seen.has(collection.id)) { seen.add(collection.id); out.push(collection); }
  }
  return out;
}
async function loadCollections() {
  const data = await readUserData(DATA_KEYS.collections, { collections: [] });
  return sanitizeCollections(data);
}
async function saveCollections(collections) {
  const cleaned = sanitizeCollections({ collections });
  await writeUserData(DATA_KEYS.collections, { collections: cleaned });
  return cleaned;
}
async function createCollection(name, description = "") {
  const collections = await loadCollections();
  const now = Date.now();
  const collection = sanitizeCollection({ id: `col:${fnv(`${sanitizeText(name, 80).toLowerCase()}|${now}|${Math.random()}`)}`, name, description, createdAt: now, updatedAt: now, items: [] });
  if (!collection) throw new Error("A collection needs a name.");
  await saveCollections([...collections, collection]);
  return collection;
}
async function updateCollection(id, patch) {
  const collections = await loadCollections();
  let updated = null;
  const next = collections.map(collection => {
    if (collection.id !== id) return collection;
    updated = sanitizeCollection({ ...collection, ...(patch || {}), id: collection.id, createdAt: collection.createdAt, updatedAt: Date.now() });
    return updated || collection;
  });
  if (!updated) throw new Error("Collection not found.");
  await saveCollections(next);
  return updated;
}
async function deleteCollection(id) {
  const collections = await loadCollections();
  await saveCollections(collections.filter(collection => collection.id !== id));
}
async function setCollectionItems(id, items) {
  const collections = await loadCollections();
  let updated = null;
  const next = collections.map(collection => {
    if (collection.id !== id) return collection;
    const merged = [];
    const seen = new Set();
    for (const raw of [...(collection.items || []), ...(Array.isArray(items) ? items : [])]) {
      const item = sanitizeCollectionItem(raw);
      if (item && !seen.has(item.id)) { seen.add(item.id); merged.push(item); }
    }
    updated = sanitizeCollection({ ...collection, items: merged, updatedAt: Date.now() });
    return updated || collection;
  });
  if (!updated) throw new Error("Collection not found.");
  await saveCollections(next);
  return updated;
}
async function removeCollectionItems(id, stableIds) {
  const remove = new Set(Array.isArray(stableIds) ? stableIds : [stableIds]);
  const collections = await loadCollections();
  let updated = null;
  const next = collections.map(collection => {
    if (collection.id !== id) return collection;
    updated = sanitizeCollection({ ...collection, items: collection.items.filter(item => !remove.has(item.id)), updatedAt: Date.now() });
    return updated || collection;
  });
  if (!updated) throw new Error("Collection not found.");
  await saveCollections(next);
  return updated;
}

// ------------------------------------------------------------ Trending snapshots
function trendRepositoryId(user, repo) {
  const u = String(user || "").trim().toLowerCase();
  const r = String(repo || "").trim().toLowerCase();
  return u && r ? `${u}/${r}` : "";
}
function isoDay(timestamp = Date.now()) {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? new Date().toISOString().slice(0, 10) : date.toISOString().slice(0, 10);
}
function sanitizeTrendSnapshots(input) {
  const src = isPlainObject(input) && isPlainObject(input.repositories) ? input.repositories : {};
  const repositories = {};
  for (const key of safeRecordKeys(src)) {
    const raw = src[key];
    if (!isPlainObject(raw) || !key.includes("/")) continue;
    const observations = [];
    const seenDates = new Set();
    for (const observation of Array.isArray(raw.observations) ? raw.observations : []) {
      if (!isPlainObject(observation)) continue;
      const date = sanitizeText(observation.date, 10);
      const stars = Number(observation.stars);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(stars) || stars < 0 || seenDates.has(date)) continue;
      seenDates.add(date);
      observations.push({ date, stars: Math.floor(stars) });
    }
    observations.sort((a, b) => a.date.localeCompare(b.date));
    const currentStars = Number(raw.currentStars);
    repositories[key] = {
      repository: sanitizeText(raw.repository, 200) || key,
      currentStars: Number.isFinite(currentStars) && currentStars >= 0 ? Math.floor(currentStars) : (observations.at(-1)?.stars || 0),
      observations: observations.slice(-MAX_TREND_OBSERVATIONS),
    };
  }
  return { repositories };
}
async function loadTrendSnapshots() {
  const data = await readUserData(DATA_KEYS.trendSnapshots, { repositories: {} });
  return sanitizeTrendSnapshots(data);
}
async function recordStarSnapshots(items) {
  const observations = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const key = trendRepositoryId(itemRepoUser(item), itemRepoName(item));
    const stars = Number(item?.stars);
    if (!key || !Number.isFinite(stars) || stars < 0) continue;
    observations.set(key, Math.floor(stars));
  }
  if (!observations.size) return loadTrendSnapshots();
  const today = isoDay();
  return mutateUserData(DATA_KEYS.trendSnapshots, { repositories: {} }, current => {
    const snapshots = sanitizeTrendSnapshots(current);
    for (const [key, stars] of observations) {
      const entry = snapshots.repositories[key] || { repository: key, currentStars: stars, observations: [] };
      const list = entry.observations.filter(observation => observation.date !== today);
      list.push({ date: today, stars });
      list.sort((a, b) => a.date.localeCompare(b.date));
      snapshots.repositories[key] = { repository: entry.repository || key, currentStars: stars, observations: list.slice(-MAX_TREND_OBSERVATIONS) };
    }
    return snapshots;
  });
}

// ============================================================ Portable backups
const BACKUP_FORMAT = "marketplace-plus-backup";
const BACKUP_SCHEMA_VERSION = 1;
const BACKUP_MAX_BYTES = 10 * 1024 * 1024;

function sanitizeCode(value, max = 200000) {
  return String(value ?? "").replace(/\u0000/g, "").slice(0, max);
}
function sanitizeJsonValue(value, depth = 0) {
  if (depth > 8) return undefined;
  if (value == null) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") return sanitizeCode(value, 20000);
  if (Array.isArray(value)) return value.slice(0, 300).map(item => sanitizeJsonValue(item, depth + 1)).filter(item => item !== undefined);
  if (isPlainObject(value)) {
    const out = {};
    for (const key of safeRecordKeys(value).slice(0, 200)) {
      const cleaned = sanitizeJsonValue(value[key], depth + 1);
      if (cleaned !== undefined) out[key] = cleaned;
    }
    return out;
  }
  return undefined;
}
function sanitizeStringArray(value, maxItems = 100, maxLength = 500) {
  return [...new Set((Array.isArray(value) ? value : []).map(item => sanitizeText(item, maxLength)).filter(Boolean))].slice(0, maxItems);
}
function sanitizeAuthors(value) {
  return (Array.isArray(value) ? value : []).slice(0, 20).map(author => {
    if (typeof author === "string") return { name: sanitizeText(author, 120), url: "" };
    if (!isPlainObject(author)) return null;
    return { name: sanitizeText(author.name || author.login, 120), url: sanitizeText(author.url, 1000) };
  }).filter(author => author && author.name);
}
function sanitizeThemeSchemes(value) {
  if (!isPlainObject(value)) return undefined;
  const out = {};
  for (const schemeName of safeRecordKeys(value).slice(0, 100)) {
    if (!isPlainObject(value[schemeName])) continue;
    const scheme = {};
    for (const key of safeRecordKeys(value[schemeName]).slice(0, 200)) {
      const color = sanitizeText(value[schemeName][key], 40);
      if (color) scheme[key] = color;
    }
    if (Object.keys(scheme).length) out[sanitizeText(schemeName, 80)] = scheme;
  }
  return Object.keys(out).length ? out : undefined;
}
function sanitizeInstalledRecord(record, expectedType, key) {
  if (!isPlainObject(record)) return null;
  const type = VALID_TYPES.has(expectedType) ? expectedType : recordType(record, key);
  if (!VALID_TYPES.has(type) || type === "app") return null;
  const out = { type };
  const copyString = (field, max = 2000) => {
    const value = sanitizeText(record[field], max);
    if (value) out[field] = value;
  };
  copyString("title", 300);
  copyString("subtitle", 500);
  copyString("user", 120);
  copyString("repo", 120);
  copyString("branch", 160);
  copyString("imageURL", 2000);
  copyString("extensionURL", 2000);
  copyString("readmeURL", 2000);
  copyString("cssURL", 2000);
  copyString("schemesURL", 2000);
  copyString("lastUpdated", 80);
  copyString("created", 80);
  copyString("id", 600);
  copyString("main", 2000);
  if (record.manifest !== undefined) {
    const manifest = sanitizeJsonValue(record.manifest);
    if (isPlainObject(manifest)) out.manifest = manifest;
  }
  const authors = sanitizeAuthors(record.authors);
  if (authors.length) out.authors = authors;
  const tags = sanitizeStringArray(record.tags, 100, 100);
  if (tags.length) out.tags = tags;
  if (Number.isFinite(record.stars)) out.stars = Math.max(0, Math.floor(record.stars));
  if (typeof record.commitSha === "string" && /^[0-9a-f]{40}$/i.test(record.commitSha)) out.commitSha = record.commitSha;
  if (Array.isArray(record.subfiles)) out.subfiles = sanitizeStringArray(record.subfiles, 100, 2000);
  if (Array.isArray(record.subfiles_extension)) out.subfiles_extension = sanitizeStringArray(record.subfiles_extension, 100, 2000);
  if (Array.isArray(record.include)) out.include = sanitizeStringArray(record.include, 100, 2000);
  if (type === "snippet") out.code = sanitizeCode(record.code || record.manifest?.code || record.css || "");
  if (type === "theme") {
    const schemes = sanitizeThemeSchemes(record.schemes);
    if (schemes) out.schemes = schemes;
    const activeScheme = sanitizeText(record.activeScheme, 80);
    if (activeScheme) out.activeScheme = activeScheme;
  }
  return out;
}
function sanitizeRecordMap(input, expectedType, options = {}) {
  const records = {};
  const warnings = [];
  for (const key of safeRecordKeys(input)) {
    if (!key.startsWith("marketplace:installed:") || key.length > 700) {
      warnings.push(`Ignored invalid installed key "${sanitizeText(key, 160)}".`);
      continue;
    }
    const record = sanitizeInstalledRecord(input[key], expectedType, key);
    if (!record) {
      warnings.push(`Ignored invalid ${expectedType || "installed"} record "${sanitizeText(key, 160)}".`);
      continue;
    }
    if (expectedType && record.type !== expectedType) {
      if (record.type !== "app") {
        warnings.push(`Ignored "${sanitizeText(key, 160)}" because it is not a ${expectedType}.`);
        continue;
      }
    }
    records[key] = record;
  }
  return { records, warnings };
}
function sanitizeCustomAppRecord(record, key) {
  if (!isPlainObject(record)) return null;
  const user = sanitizeText(record.user, 120);
  const repo = sanitizeText(record.repo, 120);
  if (!user || !repo) return null;
  const id = sanitizeText(record.id || key, 300);
  return {
    id,
    type: "app",
    _mpplusAppSlug: sanitizeText(record._mpplusAppSlug || installerSlug({ user, repo, title: record.title }), 120),
    appFolderAliases: sanitizeStringArray(record.appFolderAliases, 30, 120),
    user,
    repo,
    branch: sanitizeText(record.branch || record.manifest?.branch || "main", 160),
    title: sanitizeText(record.title || record.manifest?.name || repo, 300),
    subtitle: sanitizeText(record.subtitle || record.manifest?.description, 500),
    manifest: isPlainObject(record.manifest) ? sanitizeJsonValue(record.manifest) : undefined,
    authors: sanitizeAuthors(record.authors),
    tags: sanitizeStringArray(record.tags, 100, 100),
    stars: Number.isFinite(record.stars) ? Math.max(0, Math.floor(record.stars)) : 0,
    imageURL: sanitizeText(record.imageURL, 2000),
    readmeURL: sanitizeText(record.readmeURL, 2000),
    lastUpdated: sanitizeText(record.lastUpdated, 80),
    created: sanitizeText(record.created, 80),
    _mpplusEverEnabled: Boolean(record._mpplusEverEnabled),
    _mpplusInstalledFolder: sanitizeText(record._mpplusInstalledFolder, 160),
  };
}
function sanitizeCustomApps(input) {
  const records = {};
  const warnings = [];
  for (const key of safeRecordKeys(input)) {
    if (key.length > 400) { warnings.push("Ignored an invalid custom-app key."); continue; }
    const record = sanitizeCustomAppRecord(input[key], key);
    if (record) records[key] = record;
    else warnings.push(`Ignored invalid custom-app record "${sanitizeText(key, 160)}".`);
  }
  return { records, warnings };
}
function sanitizeFavorites(input) {
  const src = isPlainObject(input) ? input : {};
  const ids = {};
  for (const hash of safeRecordKeys(src.ids)) {
    if (!/^[a-z0-9]{4,32}$/i.test(hash)) continue;
    const rec = src.ids[hash];
    if (!isPlainObject(rec)) continue;
    const title = sanitizeText(rec.n, 300);
    if (!title) continue;
    const item = { n: title, t: sanitizeTimestamp(rec.t) || Date.now() };
    if (VALID_TYPES.has(rec.ty)) item.ty = rec.ty;
    ids[hash] = item;
  }
  return {
    v: 1,
    ids,
    base: (Array.isArray(src.base) ? src.base : []).map(value => sanitizeText(value, 40)).filter(value => /^[a-z0-9]{4,32}$/i.test(value)),
    backup: typeof src.backup === "boolean" ? src.backup : null,
    lastSync: sanitizeTimestamp(src.lastSync),
  };
}
function sanitizeUpdateBackups(input) {
  const records = {};
  const warnings = [];
  for (const key of safeRecordKeys(input)) {
    if (!key.startsWith("marketplace:installed:") || key.length > 700) continue;
    const raw = input[key];
    if (!isPlainObject(raw) || !isPlainObject(raw.record)) continue;
    const record = sanitizeInstalledRecord(raw.record, undefined, key);
    if (!record) { warnings.push(`Ignored invalid rollback record "${sanitizeText(key, 160)}".`); continue; }
    records[key] = { record, savedAt: sanitizeTimestamp(raw.savedAt) || Date.now() };
  }
  return { records, warnings };
}
function sanitizeBackupData(input, warnings = []) {
  const src = isPlainObject(input) ? input : {};
  const installed = isPlainObject(src.installedItems) ? src.installedItems : {};
  const themesRaw = isPlainObject(src.themes) ? src.themes : {};
  const snippetsRaw = isPlainObject(src.snippets) ? src.snippets : {};
  const customRaw = isPlainObject(src.customApps) ? src.customApps : {};
  const extensions = sanitizeRecordMap(installed.extensions, "extension");
  const themeRecords = sanitizeRecordMap(themesRaw.records, "theme");
  const snippetRecords = sanitizeRecordMap(snippetsRaw.records, "snippet");
  const customApps = sanitizeCustomApps(customRaw.records);
  const updateBackups = sanitizeUpdateBackups(src.updateBackups);
  warnings.push(...extensions.warnings, ...themeRecords.warnings, ...snippetRecords.warnings, ...customApps.warnings, ...updateBackups.warnings);

  const extensionKeys = sanitizeStringArray(installed.extensionKeys, 2000, 700).filter(key => extensions.records[key]);
  const themeKeys = sanitizeStringArray(installed.themeKeys, 2000, 700).filter(key => themeRecords.records[key]);
  const snippetKeys = sanitizeStringArray(installed.snippetKeys, 2000, 700).filter(key => snippetRecords.records[key]);
  const allRecords = { ...extensions.records, ...themeRecords.records, ...snippetRecords.records };
  const disabledKeys = sanitizeStringArray(installed.disabledKeys, 4000, 700).filter(key => allRecords[key]);
  const activeRaw = sanitizeText(themesRaw.activeKey, 700);
  const activeKey = themeRecords.records[activeRaw] ? activeRaw : "";
  return {
    favorites: sanitizeFavorites(src.favorites),
    installedItems: { extensions: extensions.records, extensionKeys, themeKeys, snippetKeys, disabledKeys },
    themes: {
      records: themeRecords.records,
      activeKey,
      localTheme: sanitizeText(themesRaw.localTheme, 300),
      localColorScheme: sanitizeText(themesRaw.localColorScheme, 120),
    },
    snippets: { records: snippetRecords.records },
    customApps: { records: customApps.records },
    updateBackups: updateBackups.records,
    collections: sanitizeCollections(src.collections),
    preferences: sanitizePreferences(src.preferences),
    recentlyViewed: sanitizeRecentlyViewed(src.recentlyViewed),
    searchHistory: sanitizeSearchHistory(src.searchHistory),
  };
}
function validateBackupDocument(raw) {
  const warnings = [];
  if (!isPlainObject(raw)) throw new Error("The backup file must contain a JSON object.");
  if (raw.format !== BACKUP_FORMAT) throw new Error("This is not a Marketplace+ backup file.");
  const schemaVersion = Number(raw.schemaVersion);
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1) throw new Error("The backup has an unsupported schema version.");
  if (schemaVersion > BACKUP_SCHEMA_VERSION) throw new Error("This backup was created by a newer Marketplace+ version. Update Marketplace+ before restoring it.");
  if (!isPlainObject(raw.data)) throw new Error("The backup is missing its data section.");
  const data = raw.data;
  const expectObject = (field, value) => {
    if (value !== undefined && !isPlainObject(value)) throw new Error(`The backup's ${field} section is malformed.`);
  };
  const expectArray = (field, value) => {
    if (value !== undefined && !Array.isArray(value)) throw new Error(`The backup's ${field} section is malformed.`);
  };
  expectObject("favorites", data.favorites);
  expectObject("installedItems", data.installedItems);
  expectObject("themes", data.themes);
  expectObject("snippets", data.snippets);
  expectObject("customApps", data.customApps);
  expectObject("preferences", data.preferences);
  expectObject("updateBackups", data.updateBackups);
  expectArray("collections", data.collections);
  expectArray("recentlyViewed", data.recentlyViewed);
  expectArray("searchHistory", data.searchHistory);
  if (isPlainObject(data.installedItems)) {
    expectArray("installedItems.extensionKeys", data.installedItems.extensionKeys);
    expectArray("installedItems.themeKeys", data.installedItems.themeKeys);
    expectArray("installedItems.snippetKeys", data.installedItems.snippetKeys);
    expectArray("installedItems.disabledKeys", data.installedItems.disabledKeys);
  }
  const sanitized = sanitizeBackupData(data, warnings);
  return {
    backup: {
      format: BACKUP_FORMAT,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: sanitizeText(raw.exportedAt, 80),
      appVersion: sanitizeText(raw.appVersion, 40),
      data: sanitized,
    },
    warnings,
  };
}
function parseBackupText(text) {
  if (String(text || "").length > BACKUP_MAX_BYTES) throw new Error("That backup file is too large to import.");
  let raw;
  try { raw = JSON.parse(String(text || "")); }
  catch { throw new Error("That file is not valid JSON."); }
  return validateBackupDocument(raw);
}
async function collectBackupData() {
  const store = await getStorage();
  const contract = await ensureMarketplaceStorageContract(store);
  const readRecord = async (key, type) => {
    const raw = parseStoredValue(await store.getItem(key), null);
    return sanitizeInstalledRecord(raw, type, key);
  };
  const extensionRecords = {};
  const themeRecords = {};
  const snippetRecords = {};
  const extensionKeys = [];
  const themeKeys = [];
  const snippetKeys = [];
  await Promise.all([
    ...contract.extensionKeys.map(async key => {
      const record = await readRecord(key, "extension");
      if (record) { extensionRecords[key] = record; extensionKeys.push(key); }
    }),
    ...contract.themeKeys.map(async key => {
      const record = await readRecord(key, "theme");
      if (record) { themeRecords[key] = record; themeKeys.push(key); }
    }),
    ...contract.snippetKeys.map(async key => {
      const record = await readRecord(key, "snippet");
      if (record) { snippetRecords[key] = record; snippetKeys.push(key); }
    }),
  ]);
  const allRecords = { ...extensionRecords, ...themeRecords, ...snippetRecords };
  const disabledKeys = [...contract.disabledKeys].filter(key => allRecords[key]);
  const customAppsRaw = sanitizeCustomApps(parseStoredValue(await store.getItem(MARKETPLACE_KEYS.preparedApps), {}));
  const updateRaw = sanitizeUpdateBackups(parseStoredValue(await store.getItem(MARKETPLACE_KEYS.updateBackups), {}));
  const preferences = await loadPreferences();
  const collections = sanitizeCollections(await readUserData(DATA_KEYS.collections, { collections: [] }));
  const recentlyViewed = sanitizeRecentlyViewed(await readUserData(DATA_KEYS.recentlyViewed, { items: [] }));
  const searchHistory = sanitizeSearchHistory(await readUserData(DATA_KEYS.searchHistory, { items: [] }));
  loadFavs();
  return {
    favorites: sanitizeFavorites(favStore),
    installedItems: { extensions: extensionRecords, extensionKeys, themeKeys, snippetKeys, disabledKeys },
    themes: {
      records: themeRecords,
      activeKey: themeRecords[contract.activeThemeKey] ? contract.activeThemeKey : "",
      localTheme: sanitizeText(await store.getItem(MARKETPLACE_KEYS.localTheme), 300),
      localColorScheme: sanitizeText(await store.getItem(MARKETPLACE_KEYS.localColorScheme), 120),
    },
    snippets: { records: snippetRecords },
    customApps: { records: customAppsRaw.records },
    updateBackups: updateRaw.records,
    collections,
    preferences,
    recentlyViewed,
    searchHistory,
  };
}
async function createBackupDocument() {
  const data = await collectBackupData();
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    data,
  };
}
function backupCounts(data) {
  const installed = data?.installedItems || {};
  return {
    favorites: Object.keys(data?.favorites?.ids || {}).length,
    extensions: (installed.extensionKeys || []).length,
    themes: (data?.themes?.records ? Object.keys(data.themes.records).length : 0),
    snippets: (data?.snippets?.records ? Object.keys(data.snippets.records).length : 0),
    customApps: Object.keys(data?.customApps?.records || {}).length,
    collections: (data?.collections || []).length,
    recentlyViewed: (data?.recentlyViewed || []).length,
    searchHistory: (data?.searchHistory || []).length,
    updateBackups: Object.keys(data?.updateBackups || {}).length,
  };
}
function recordFingerprint(record) {
  return JSON.stringify([
    record?.commitSha || "",
    record?.extensionURL || "",
    record?.cssURL || "",
    record?.code || "",
    record?.title || "",
    record?.manifest?.main || "",
    record?.manifest?.usercss || "",
    record?.lastUpdated || "",
  ]);
}
function analyzeBackupConflicts(current, incoming) {
  const categories = { favorites: 0, extensions: 0, themes: 0, snippets: 0, customApps: 0, preferences: 0, collections: 0, updateBackups: 0, activeTheme: 0 };
  const samples = [];
  const add = (category, label) => {
    categories[category] += 1;
    if (samples.length < 12) samples.push({ category, label: sanitizeText(label, 200) });
  };
  const preferredTitle = record => record?.title || record?.manifest?.name || "item";
  const favCurrent = current?.favorites?.ids || {};
  const favIncoming = incoming?.favorites?.ids || {};
  for (const hash of Object.keys(favIncoming)) {
    if (favCurrent[hash] && JSON.stringify(favCurrent[hash]) !== JSON.stringify(favIncoming[hash])) add("favorites", favIncoming[hash].n || hash);
  }
  const compareRecords = (category, currentMap, incomingMap) => {
    for (const key of Object.keys(incomingMap || {})) {
      if (currentMap?.[key] && recordFingerprint(currentMap[key]) !== recordFingerprint(incomingMap[key])) add(category, preferredTitle(incomingMap[key]));
    }
  };
  compareRecords("extensions", current?.installedItems?.extensions, incoming?.installedItems?.extensions);
  compareRecords("themes", current?.themes?.records, incoming?.themes?.records);
  compareRecords("snippets", current?.snippets?.records, incoming?.snippets?.records);
  compareRecords("customApps", current?.customApps?.records, incoming?.customApps?.records);
  compareRecords("updateBackups", current?.updateBackups, incoming?.updateBackups);
  const currentPrefs = current?.preferences || {};
  for (const key of Object.keys(incoming?.preferences || {})) {
    if (key === "schemaVersion") continue;
    if (JSON.stringify(currentPrefs[key]) !== JSON.stringify(incoming.preferences[key])) add("preferences", key);
  }
  const currentCollections = new Map((current?.collections || []).map(collection => [collection.id, collection]));
  const currentNames = new Map((current?.collections || []).map(collection => [collection.name.toLowerCase(), collection]));
  for (const collection of incoming?.collections || []) {
    const byId = currentCollections.get(collection.id);
    if (byId && JSON.stringify(byId) !== JSON.stringify(collection)) add("collections", collection.name);
    else if (!byId && currentNames.has(collection.name.toLowerCase())) add("collections", collection.name);
  }
  if (current?.themes?.activeKey && incoming?.themes?.activeKey && current.themes.activeKey !== incoming.themes.activeKey) add("activeTheme", "Active theme");
  return { total: Object.values(categories).reduce((sum, value) => sum + value, 0), categories, samples };
}

function mergeRecordMaps(current, incoming, policy) {
  const out = { ...(current || {}) };
  for (const key of Object.keys(incoming || {})) {
    if (!out[key] || policy === "backup") out[key] = incoming[key];
  }
  return out;
}
function mergeOrderedKeys(currentKeys, incomingKeys, records) {
  const out = [];
  const seen = new Set();
  for (const key of [...(currentKeys || []), ...(incomingKeys || [])]) {
    if (records[key] && !seen.has(key)) { seen.add(key); out.push(key); }
  }
  return out;
}
function mergeCollections(current, incoming, policy) {
  const out = (current || []).map(collection => ({ ...collection, items: (collection.items || []).slice() }));
  const byId = new Map(out.map(collection => [collection.id, collection]));
  const byName = new Map(out.map(collection => [collection.name.toLowerCase(), collection]));
  for (const incomingCollection of incoming || []) {
    const sameId = byId.get(incomingCollection.id);
    if (sameId) {
      if (policy === "backup") {
        sameId.name = incomingCollection.name;
        sameId.description = incomingCollection.description;
        sameId.updatedAt = incomingCollection.updatedAt;
      }
      const seen = new Set(sameId.items.map(item => item.id));
      for (const item of incomingCollection.items) if (!seen.has(item.id)) { seen.add(item.id); sameId.items.push(item); }
      continue;
    }
    const sameName = byName.get(incomingCollection.name.toLowerCase());
    if (sameName) {
      const seen = new Set(sameName.items.map(item => item.id));
      for (const item of incomingCollection.items) if (!seen.has(item.id)) { seen.add(item.id); sameName.items.push(item); }
      sameName.updatedAt = Math.max(sameName.updatedAt || 0, incomingCollection.updatedAt || 0);
      continue;
    }
    const copy = { ...incomingCollection, items: incomingCollection.items.slice() };
    out.push(copy);
    byId.set(copy.id, copy);
    byName.set(copy.name.toLowerCase(), copy);
  }
  return out;
}
function mergeHistory(current, incoming, limit) {
  const out = [];
  const seen = new Set();
  for (const entry of [...(incoming || []), ...(current || [])]) {
    const key = entry.id || entry.term || entry.title;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  const time = entry => entry.viewedAt || entry.searchedAt || 0;
  out.sort((a, b) => time(b) - time(a));
  return out.slice(0, limit);
}
function mergePreferences(current, incoming, policy) {
  const out = { ...(current || {}) };
  for (const key of Object.keys(incoming || {})) {
    if (key === "schemaVersion") continue;
    const a = out[key];
    const b = incoming[key];
    if (isPlainObject(a) && isPlainObject(b)) {
      const nested = { ...a };
      for (const childKey of Object.keys(b)) {
        if (!(childKey in nested) || policy === "backup") nested[childKey] = b[childKey];
      }
      out[key] = nested;
    } else if (!(key in out) || policy === "backup") {
      out[key] = b;
    }
  }
  out.schemaVersion = DATA_SCHEMA_VERSION;
  return sanitizePreferences(out);
}
function mergeFavorites(current, incoming, policy) {
  loadFavs();
  const destination = sanitizeFavorites(favStore);
  const out = { ...destination, ids: { ...destination.ids } };
  for (const hash of Object.keys(incoming?.ids || {})) {
    if (!out.ids[hash] || policy === "backup") out.ids[hash] = incoming.ids[hash];
  }
  // Keep the destination's account-backup preference and merge baseline.
  return out;
}
function replaceFavorites(incoming) {
  loadFavs();
  return {
    v: 1,
    ids: { ...(incoming?.ids || {}) },
    base: [],
    backup: typeof favStore.backup === "boolean" ? favStore.backup : null,
    lastSync: 0,
  };
}
function mergeBackupData(current, incoming, policy) {
  const extensionRecords = mergeRecordMaps(current.installedItems.extensions, incoming.installedItems.extensions, policy);
  const themeRecords = mergeRecordMaps(current.themes.records, incoming.themes.records, policy);
  const snippetRecords = mergeRecordMaps(current.snippets.records, incoming.snippets.records, policy);
  const allRecords = { ...extensionRecords, ...themeRecords, ...snippetRecords };
  const extensionKeys = mergeOrderedKeys(current.installedItems.extensionKeys, incoming.installedItems.extensionKeys, extensionRecords);
  const themeKeys = mergeOrderedKeys(current.installedItems.themeKeys, incoming.installedItems.themeKeys, themeRecords);
  const snippetKeys = mergeOrderedKeys(current.installedItems.snippetKeys, incoming.installedItems.snippetKeys, snippetRecords);
  const disabledKeys = mergeOrderedKeys(current.installedItems.disabledKeys, incoming.installedItems.disabledKeys, allRecords);
  let activeKey = "";
  const incomingActive = incoming.themes.activeKey;
  const currentActive = current.themes.activeKey;
  if (policy === "backup" && themeRecords[incomingActive]) activeKey = incomingActive;
  else if (themeRecords[currentActive]) activeKey = currentActive;
  else if (themeRecords[incomingActive]) activeKey = incomingActive;
  if (activeKey && !themeKeys.includes(activeKey)) themeKeys.push(activeKey);
  return {
    favorites: mergeFavorites(current.favorites, incoming.favorites, policy),
    installedItems: { extensions: extensionRecords, extensionKeys, themeKeys, snippetKeys, disabledKeys },
    themes: {
      records: themeRecords,
      activeKey,
      localTheme: current.themes.localTheme,
      localColorScheme: current.themes.localColorScheme,
    },
    snippets: { records: snippetRecords },
    customApps: { records: mergeRecordMaps(current.customApps.records, incoming.customApps.records, policy) },
    updateBackups: mergeRecordMaps(current.updateBackups, incoming.updateBackups, policy),
    collections: mergeCollections(current.collections, incoming.collections, policy),
    preferences: mergePreferences(current.preferences, incoming.preferences, policy),
    recentlyViewed: mergeHistory(current.recentlyViewed, incoming.recentlyViewed, MAX_RECENTLY_VIEWED),
    searchHistory: mergeHistory(current.searchHistory, incoming.searchHistory, MAX_SEARCH_HISTORY),
  };
}
function normalizeReplacementData(data) {
  const sanitized = sanitizeBackupData(data, []);
  const installed = sanitized.installedItems;
  installed.extensionKeys = installed.extensionKeys.filter(key => installed.extensions[key]);
  installed.themeKeys = installed.themeKeys.filter(key => sanitized.themes.records[key]);
  installed.snippetKeys = installed.snippetKeys.filter(key => sanitized.snippets.records[key]);
  const allRecords = { ...installed.extensions, ...sanitized.themes.records, ...sanitized.snippets.records };
  installed.disabledKeys = installed.disabledKeys.filter(key => allRecords[key]);
  if (!sanitized.themes.records[sanitized.themes.activeKey]) sanitized.themes.activeKey = "";
  return sanitized;
}
function extensionSetChanged(current, next) {
  const a = current?.installedItems?.extensions || {};
  const b = next?.installedItems?.extensions || {};
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return true;
  return aKeys.some(key => !b[key] || recordFingerprint(a[key]) !== recordFingerprint(b[key]));
}
async function commitBackup(incomingData, currentData, mode, options = {}) {
  const policy = options.conflictPolicy === "backup" ? "backup" : "existing";
  const finalData = mode === "replace"
    ? normalizeReplacementData(incomingData)
    : mergeBackupData(currentData, incomingData, policy);
  finalData.favorites = mode === "replace"
    ? replaceFavorites(incomingData.favorites)
    : mergeFavorites(currentData.favorites, incomingData.favorites, policy);
  const store = await getStorage();
  const activeThemeRecord = finalData.themes.records[finalData.themes.activeKey];
  const activeThemeName = activeThemeRecord?.manifest?.name || activeThemeRecord?.title || "";
  await store.mutateAsync(map => {
    if (mode === "replace") {
      for (const key of [...map.keys()]) {
        if (typeof key !== "string") continue;
        if (key === DATA_KEYS.trendSnapshots) continue;
        if (key.startsWith("marketplace:installed:") || key.startsWith(DATA_PREFIX) ||
            key === MARKETPLACE_KEYS.preparedApps || key === MARKETPLACE_KEYS.disabledItems ||
            key === MARKETPLACE_KEYS.updateBackups || key === MARKETPLACE_KEYS.installedExtensions ||
            key === MARKETPLACE_KEYS.installedThemes || key === MARKETPLACE_KEYS.installedSnippets ||
            key === MARKETPLACE_KEYS.themeInstalled) {
          map.delete(key);
        }
      }
    }
    for (const [key, record] of Object.entries(finalData.installedItems.extensions)) map.set(key, JSON.stringify(record));
    for (const [key, record] of Object.entries(finalData.themes.records)) map.set(key, JSON.stringify(record));
    for (const [key, record] of Object.entries(finalData.snippets.records)) map.set(key, JSON.stringify(record));
    map.set(MARKETPLACE_KEYS.installedExtensions, JSON.stringify(finalData.installedItems.extensionKeys));
    map.set(MARKETPLACE_KEYS.installedThemes, JSON.stringify(finalData.installedItems.themeKeys));
    map.set(MARKETPLACE_KEYS.installedSnippets, JSON.stringify(finalData.installedItems.snippetKeys));
    map.set(MARKETPLACE_KEYS.disabledItems, JSON.stringify(finalData.installedItems.disabledKeys));
    if (Object.keys(finalData.customApps.records).length) map.set(MARKETPLACE_KEYS.preparedApps, JSON.stringify(finalData.customApps.records));
    else map.delete(MARKETPLACE_KEYS.preparedApps);
    if (Object.keys(finalData.updateBackups).length) map.set(MARKETPLACE_KEYS.updateBackups, JSON.stringify(finalData.updateBackups));
    else map.delete(MARKETPLACE_KEYS.updateBackups);
    if (finalData.themes.activeKey) map.set(MARKETPLACE_KEYS.themeInstalled, finalData.themes.activeKey);
    else map.delete(MARKETPLACE_KEYS.themeInstalled);
    map.set(DATA_KEYS.preferences, encodeDataEnvelope(finalData.preferences));
    map.set(DATA_KEYS.collections, encodeDataEnvelope({ collections: finalData.collections }));
    map.set(DATA_KEYS.recentlyViewed, encodeDataEnvelope({ items: finalData.recentlyViewed }));
    map.set(DATA_KEYS.searchHistory, encodeDataEnvelope({ items: finalData.searchHistory }));
    if (finalData.themes.activeKey) {
      // Never replace the destination machine's rollback snapshot with one from
      // another computer. Only create a snapshot when this machine has none.
      if (map.get(MARKETPLACE_KEYS.localTheme) == null) {
        const configTheme = Spicetify.Config?.current_theme;
        const snapshot = typeof configTheme === "string" && configTheme.trim() && configTheme !== activeThemeName ? configTheme : "marketplace";
        map.set(MARKETPLACE_KEYS.localTheme, snapshot);
      }
      if (map.get(MARKETPLACE_KEYS.localColorScheme) == null) {
        const configScheme = Spicetify.Config?.color_scheme;
        map.set(MARKETPLACE_KEYS.localColorScheme, typeof configScheme === "string" && configScheme.trim() ? configScheme : "marketplace");
      }
    }
  });
  preferencesCache = finalData.preferences;
  try {
    localStorage.setItem("mpplus:show-archived", finalData.preferences.showArchived ? "1" : "0");
    favStore = finalData.favorites;
    saveFavs();
    window.dispatchEvent(new CustomEvent("mpplus:favs-changed", { detail: { restored: true } }));
  } catch (error) {
    console.warn("[Marketplace+] Could not persist restored favorites", error);
    throw error;
  }
  return {
    data: finalData,
    counts: backupCounts(finalData),
    needsReload: extensionSetChanged(currentData, finalData) || currentData.themes.activeKey !== finalData.themes.activeKey,
  };
}
async function applyBackup(document, mode = "merge", options = {}) {
  // Accept either a raw backup file ({ format, data }) or the validated shape
  // returned by parseBackupText/validateBackupDocument ({ backup: { data } }).
  const incoming = document?.backup?.data || (isPlainObject(document?.data) ? document.data : document);
  const current = await collectBackupData();
  try {
    return await commitBackup(incoming, current, mode === "replace" ? "replace" : "merge", options);
  } catch (error) {
    if (!options.skipRecovery) {
      try {
        await commitBackup(current, current, "replace", { skipRecovery: true, conflictPolicy: "existing" });
        console.warn("[Marketplace+] Restore failed; the previous state was recovered.");
      } catch (recoveryError) {
        console.error("[Marketplace+] Restore failed and the recovery snapshot could not be applied", recoveryError);
      }
    }
    throw error;
  }
}
function downloadBackupFile(backup) {
  // Do not shadow the DOM `document` global here: a local `document` parameter
  // would make document.createElement act on the backup payload instead.
  const text = JSON.stringify(backup, null, 2);
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "MarketplacePlus_Backup.json";
  anchor.style.display = "none";
  (document.body || document.documentElement).appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    try { anchor.remove(); } catch {}
    try { URL.revokeObjectURL(url); } catch {}
  }, 1000);
}

function installedKey(item) {
  if (item._installedKey) return item._installedKey;
  if (item.type === "app") return `mpplus:installed-app:${installerSlug(item)}`;
  if (item.type === "snippet") {
    const id = item.id && String(item.id).startsWith("snippet:")
      ? item.id
      : `snippet:${String(item.title || "untitled").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
    return `marketplace:installed:${id}`;
  }
  const main = item.type === "theme"
    ? (item.manifest?.usercss || item.manifest?.main || item.main || "user.css")
    : (item.manifest?.main || item.main || "");
  return `marketplace:installed:${item.user}/${item.repo}/${main}`;
}

// The built-in Marketplace stores snippets under their display title, while
// Marketplace+ uses a lower-case slug. Match both forms so a snippet installed
// by either app is recognized, enabled, and disabled through the same record.
function normalizeSnippetKey(value) {
  const text = String(value || "");
  const marker = ":installed:snippet:";
  const index = text.indexOf(marker);
  let tail = index === -1 ? text : text.slice(index + marker.length);
  if (index === -1 && tail.startsWith("snippet:")) tail = tail.slice("snippet:".length);
  return tail.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function installedItemMatches(record, item) {
  if (!record || !item) return false;
  if (record._installedKey === installedKey(item)) return true;
  if (record.type !== "snippet" || item.type !== "snippet") return false;
  const itemKey = item._installedKey || item.id || item.title || "";
  return normalizeSnippetKey(record._installedKey) === normalizeSnippetKey(itemKey);
}

function sameInstalledKey(aKey, aType, bKey, bType) {
  if (!aKey || !bKey) return false;
  if (aKey === bKey) return true;
  const aSnippet = aType === "snippet" || String(aKey).includes(":installed:snippet:");
  const bSnippet = bType === "snippet" || String(bKey).includes(":installed:snippet:");
  return aSnippet && bSnippet && normalizeSnippetKey(aKey) === normalizeSnippetKey(bKey);
}

function updateStatusKey(item) {
  return `${item.user || ""}/${item.repo || ""}:${installedKey(item)}`;
}

async function isInstalled(item) {
  if (item.type === "app") {
    const apps = Array.isArray(Spicetify.Config?.custom_apps) ? Spicetify.Config.custom_apps : [];
    const normalize = value => String(value || "").trim().replace(/\\/g, "/").split("/").pop().toLowerCase().replace(/[^a-z0-9]+/g, "");
    const candidates = [installerSlug(item), item.repo, item.title, item.manifest?.name].map(normalize).filter(Boolean);
    return apps.some(value => {
      const folder = String(value || "").trim();
      return folder && !folder.endsWith("-") && candidates.includes(normalize(folder));
    });
  }
  const store = await getStorage();
  const val = await store.getItem(installedKey(item));
  return val != null;
}

function parseStoredValue(val, fallback) {
  if (val == null) return fallback;
  if (typeof val === "string") {
    try { return JSON.parse(val); } catch { return fallback; }
  }
  return val;
}

function readStorageKeyArray(value) {
  const parsed = parseStoredValue(value, []);
  return Array.isArray(parsed) ? [...new Set(parsed.filter(v => typeof v === "string" && v))] : [];
}

function recordType(record, key, preferredType) {
  const manifestType = normalizeMarketplaceType(record?.manifest?.type || record?.manifest?.category);
  if (manifestType) return manifestType;
  if (String(key || "").includes(":installed:snippet:")) return "snippet";
  const hasThemeFiles = Boolean(record && (
    record.schemes || record.cssURL || record.schemesURL || record.manifest?.usercss ||
    record.manifest?.schemes || record.manifest?.color_ini || record.manifest?.stylesheet
  ));
  if (hasThemeFiles) return "theme";
  if (record && (record.code || record.css)) return "snippet";
  const declared = normalizeMarketplaceType(record?.type);
  if (declared && declared !== "theme") return declared;
  // Earlier builds sometimes stamped `type: theme` on an extension because
  // the active catalog tab was trusted over the manifest. A JS `main` entrypoint
  // without theme files is an extension, not a theme. Explicit app records are
  // kept as apps so legacy app metadata is not migrated as an extension.
  if (record && (record.extensionURL || record.manifest?.main || record.main)) return "extension";
  if (declared) return declared;
  if (preferredType) return normalizeMarketplaceType(preferredType) || preferredType;
  return "";
}
async function ensureMarketplaceStorageContract(store) {
  // Older Marketplace+ versions put every item into installed-extensions.
  // Convert those lists to the category-specific lists used by the official
  // Marketplace without deleting saved item records.
  const [extensionsRaw, themesRaw, snippetsRaw, activeRaw, disabledRaw] = await Promise.all([
    store.getItem(MARKETPLACE_KEYS.installedExtensions),
    store.getItem(MARKETPLACE_KEYS.installedThemes),
    store.getItem(MARKETPLACE_KEYS.installedSnippets),
    store.getItem(MARKETPLACE_KEYS.themeInstalled),
    store.getItem(MARKETPLACE_KEYS.disabledItems),
  ]);
  const disabledKeys = new Set(readStorageKeyArray(disabledRaw));
  const oldExtensions = readStorageKeyArray(extensionsRaw);
  const themeKeys = readStorageKeyArray(themesRaw);
  const snippetKeys = readStorageKeyArray(snippetsRaw);
  const cleanExtensions = oldExtensions.slice();
  const cleanThemes = themeKeys.slice();
  const cleanSnippets = snippetKeys.slice();
  const candidates = [...new Set([...oldExtensions, ...themeKeys, ...snippetKeys, ...disabledKeys])];

  if (typeof store.keys === "function") {
    try {
      const allKeys = await store.keys();
      if (Array.isArray(allKeys)) {
        for (const key of allKeys) {
          if (typeof key === "string" && key.startsWith("marketplace:installed:") && !candidates.includes(key)) candidates.push(key);
        }
      }
    } catch {}
  }

  const records = new Map();
  const legacyAppKeys = [];
  const preparedApps = parseStoredValue(await store.getItem(MARKETPLACE_KEYS.preparedApps), {});
  for (const key of candidates) {
    try {
      const rec = parseStoredValue(await store.getItem(key), null);
      if (rec && typeof rec === "object") records.set(key, rec);
    } catch {}
  }

  for (const key of candidates) {
    const rec = records.get(key);
    const inThemes = cleanThemes.includes(key);
    const inSnippets = cleanSnippets.includes(key);
    const inExtensions = cleanExtensions.includes(key);
    const type = recordType(rec, key, inThemes ? "theme" : inSnippets ? "snippet" : "");
    if (type === "app") {
      // Earlier Marketplace+ builds incorrectly recorded custom apps as
      // runtime extensions. A custom app cannot be installed that way; move
      // its metadata out of the official extension registry so it is not
      // displayed as installed or executed as an extension.
      while (cleanExtensions.includes(key)) cleanExtensions.splice(cleanExtensions.indexOf(key), 1);
      if (rec && rec.user && rec.repo) preparedApps[`${rec.user}/${rec.repo}`] = rec;
      legacyAppKeys.push(key);
    } else if (type === "theme") {
      if (!cleanThemes.includes(key)) cleanThemes.push(key);
      while (cleanExtensions.includes(key)) cleanExtensions.splice(cleanExtensions.indexOf(key), 1);
    } else if (type === "snippet") {
      if (disabledKeys.has(key)) {
        while (cleanSnippets.includes(key)) cleanSnippets.splice(cleanSnippets.indexOf(key), 1);
      } else if (!cleanSnippets.includes(key)) {
        cleanSnippets.push(key);
      }
      while (cleanExtensions.includes(key)) cleanExtensions.splice(cleanExtensions.indexOf(key), 1);
    } else if (type === "extension") {
      if (disabledKeys.has(key)) {
        while (cleanExtensions.includes(key)) cleanExtensions.splice(cleanExtensions.indexOf(key), 1);
      } else if (!cleanExtensions.includes(key)) {
        cleanExtensions.push(key);
      }
    } else if (inThemes && !cleanThemes.includes(key)) {
      cleanThemes.push(key);
    } else if (inSnippets && !cleanSnippets.includes(key)) {
      cleanSnippets.push(key);
    } else if (inExtensions && !cleanExtensions.includes(key)) {
      cleanExtensions.push(key);
    }
  }

  let activeThemeKey = typeof activeRaw === "string" && activeRaw.startsWith("marketplace:installed:") && records.has(activeRaw)
    ? activeRaw
    : "";
  if (!activeThemeKey) {
    // Legacy Marketplace+ appended every install to installed-extensions;
    // the last theme entry therefore identifies its previous active theme.
    activeThemeKey = [...oldExtensions].reverse().find(key => recordType(records.get(key), key) === "theme") || "";
  }
  if (activeThemeKey && !cleanThemes.includes(activeThemeKey)) cleanThemes.push(activeThemeKey);

  const writeIfChanged = (map, key, value) => {
    const next = JSON.stringify(value);
    const previous = map.get(key);
    if (typeof previous === "string") {
      if (previous !== next) map.set(key, next);
    } else if (JSON.stringify(previous ?? null) !== next) {
      map.set(key, next);
    }
  };
  await store.mutateAsync(map => {
    writeIfChanged(map, MARKETPLACE_KEYS.installedExtensions, cleanExtensions);
    writeIfChanged(map, MARKETPLACE_KEYS.installedSnippets, cleanSnippets);
    writeIfChanged(map, MARKETPLACE_KEYS.installedThemes, cleanThemes);
    writeIfChanged(map, MARKETPLACE_KEYS.disabledItems, [...disabledKeys]);
    if (Object.keys(preparedApps || {}).length) writeIfChanged(map, MARKETPLACE_KEYS.preparedApps, preparedApps);
    for (const legacyAppKey of legacyAppKeys) map.delete(legacyAppKey);
    if (activeThemeKey && map.get(MARKETPLACE_KEYS.themeInstalled) !== activeThemeKey) {
      map.set(MARKETPLACE_KEYS.themeInstalled, activeThemeKey);
    } else if (!activeThemeKey && map.has(MARKETPLACE_KEYS.themeInstalled)) {
      map.delete(MARKETPLACE_KEYS.themeInstalled);
    }
    // Migrate an older active theme into Marketplace+'s private restore
    // snapshot. The official Marketplace owns marketplace:local-theme and
    // may rewrite it after this app's startup companion has run.
    if (activeThemeKey && map.get(MARKETPLACE_KEYS.localTheme) == null) {
      const activeRecord = records.get(activeThemeKey);
      const activeName = activeRecord?.manifest?.name || activeRecord?.title;
      const legacySnapshot = map.get(MARKETPLACE_KEYS.officialLocalTheme);
      const currentTheme = Spicetify.Config?.current_theme;
      const snapshot = [legacySnapshot, currentTheme].find(value =>
        typeof value === "string" && value.trim() && value !== activeName
      ) || "marketplace";
      map.set(MARKETPLACE_KEYS.localTheme, snapshot);
    }
    if (activeThemeKey && map.get(MARKETPLACE_KEYS.localColorScheme) == null) {
      map.set(MARKETPLACE_KEYS.localColorScheme, "marketplace");
    }
  });
  return { extensionKeys: cleanExtensions, snippetKeys: cleanSnippets, themeKeys: cleanThemes, disabledKeys, activeThemeKey };
}

async function loadInstalledRecords() {
  const store = await getStorage();
  const contract = await ensureMarketplaceStorageContract(store);
  const updateBackups = parseStoredValue(await store.getItem(MARKETPLACE_KEYS.updateBackups), {});
  const keySet = new Set([...contract.extensionKeys, ...contract.snippetKeys, ...contract.themeKeys, ...contract.disabledKeys]);
  if (typeof store.keys === "function") {
    try {
      const allKeys = await store.keys();
      if (Array.isArray(allKeys)) {
        for (const key of allKeys) {
          if (typeof key === "string" && key.startsWith("marketplace:installed:")) keySet.add(key);
        }
      }
    } catch {}
  }
  const keys = [...keySet];
  const entries = await Promise.all(keys.map(async key => {
    try {
      const raw = await store.getItem(key);
      const rec = parseStoredValue(raw, null);
      if (!rec || typeof rec !== "object") return null;
      const type = recordType(rec, key) || "extension";
      return {
        ...rec,
        type,
        _mpplusDisabled: contract.disabledKeys.has(key),
        _mpplusCanRollback: Boolean(updateBackups && updateBackups[key]?.record),
        _installedKey: key,
        id: rec.id || key,
        authors: toAuthors(rec.authors),
        tags: toTags(rec.tags),
      };
    } catch { return null; }
  }));

  // Custom apps are installed by their repository's own instructions. Use
  // Spicetify's configured folder list to recognize common folder-name forms
  // derived from the repository and manifest, rather than assuming the old
  // Marketplace+-generated slug was used.
  const configuredAppFolders = (Array.isArray(Spicetify.Config?.custom_apps) ? Spicetify.Config.custom_apps : [])
    .map(value => String(value).trim()).filter(Boolean);
  const normalizeAppFolder = value => String(value || "").trim().replace(/\\/g, "/").split("/").pop().replace(/-+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const findConfiguredAppFolder = rec => {
    const candidates = [rec._mpplusAppSlug, rec.repo, rec.title, rec.manifest?.name, rec.name, ...(Array.isArray(rec.appFolderAliases) ? rec.appFolderAliases : [])].map(normalizeAppFolder).filter(Boolean);
    return configuredAppFolders.find(folder => candidates.includes(normalizeAppFolder(folder))) || "";
  };
  const preparedAppsValue = parseStoredValue(await store.getItem(MARKETPLACE_KEYS.preparedApps), {});
  const preparedApps = preparedAppsValue && typeof preparedAppsValue === "object"
    ? (Array.isArray(preparedAppsValue) ? preparedAppsValue : Object.values(preparedAppsValue)) : [];
  const preparedAppsRegistry = preparedAppsValue && typeof preparedAppsValue === "object" && !Array.isArray(preparedAppsValue) ? { ...preparedAppsValue } : {};
  let preparedAppsChanged = false;
  const installedApps = preparedApps.filter(rec => rec && rec.user && rec.repo).map(rec => {
    const slug = rec._mpplusAppSlug || installerSlug(rec);
    const configuredFolder = findConfiguredAppFolder(rec);
    const installedFolder = configuredFolder || rec._mpplusInstalledFolder || "";
    // Spicetify.Config.custom_apps contains enabled apps only. Once Marketplace+
    // has observed an app enabled, retain its metadata so it remains manageable
    // after the user disables it through the CLI.
    const wasEnabled = Boolean(rec._mpplusEverEnabled);
    if (configuredFolder && (!wasEnabled || rec._mpplusInstalledFolder !== configuredFolder)) {
      const recordId = rec.id || `${rec.user}/${rec.repo}:${rec.title || "app"}`;
      preparedAppsRegistry[recordId] = { ...rec, id: recordId, _mpplusEverEnabled: true, _mpplusInstalledFolder: configuredFolder };
      preparedAppsChanged = true;
    }
    if (!configuredFolder && !(wasEnabled && installedFolder)) return null;
    const key = `mpplus:installed-app:${slug}`;
    return {
      ...rec,
      type: "app",
      _installedKey: key,
      _mpplusAppSlug: slug,
      _mpplusInstalledFolder: installedFolder,
      _mpplusEverEnabled: wasEnabled || Boolean(configuredFolder),
      _mpplusAppDisabled: !configuredFolder,
      id: rec.id || key,
      authors: toAuthors(rec.authors),
      tags: toTags(rec.tags),
    };
  }).filter(Boolean);
  if (preparedAppsChanged) await store.setItem(MARKETPLACE_KEYS.preparedApps, JSON.stringify(preparedAppsRegistry));
  const installedKeys = new Set([...keys, ...installedApps.map(app => app._installedKey)]);
  for (const rec of entries) {
    if (rec?.type === "snippet") {
      const alias = `marketplace:installed:snippet:${normalizeSnippetKey(rec._installedKey)}`;
      if (alias !== "marketplace:installed:snippet:") installedKeys.add(alias);
    }
  }
  return { keys: installedKeys, items: [...entries.filter(Boolean), ...installedApps], activeThemeKey: contract.activeThemeKey };
}

function parseIni(text) {
  const schemes = {};
  let current = null;
  for (const rawLine of String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;
    const section = /^\[\s*([^\]]+?)\s*\]$/.exec(line);
    if (section) {
      current = section[1].trim();
      schemes[current] = {};
      continue;
    }
    const equals = line.indexOf("=");
    if (equals > 0 && current) {
      const key = line.slice(0, equals).trim();
      let value = line.slice(equals + 1).trim();
      const comment = value.indexOf(";");
      if (comment !== -1) value = value.slice(0, comment).trim();
      if (key && !line.toLowerCase().includes("xrdb")) schemes[current][key] = value;
    }
  }
  return schemes;
}

function normalizeHexColor(value) {
  let hex = String(value ?? "").trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.split("").map(ch => ch + ch).join("");
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  return hex.toUpperCase();
}

function schemeToCss(scheme) {
  if (!scheme || typeof scheme !== "object") return "";
  const declarations = [];
  for (const [rawKey, rawValue] of Object.entries(scheme)) {
    const key = String(rawKey).trim();
    const hex = normalizeHexColor(rawValue);
    if (!hex || !/^[a-zA-Z0-9_-]+$/.test(key)) continue;
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    declarations.push(`--spice-${key}: #${hex}; --spice-rgb-${key}: ${r}, ${g}, ${b};`);
  }
  return declarations.length ? `:root { ${declarations.join(" ")} }` : "";
}

function getThemeCssURL(theme) {
  if (theme?.cssURL) return theme.cssURL;
  const file = theme?.manifest?.usercss || "user.css";
  if (theme?.user && theme?.repo) return `${RAW_GH}/${theme.user}/${theme.repo}/${theme.branch || "main"}/${String(file).replace(/^\//, "")}`;
  return undefined;
}

function getThemeRawBase(theme) {
  if (!theme?.user || !theme?.repo) return "";
  return `${RAW_GH}/${theme.user}/${theme.repo}/${theme.commitSha || theme.branch || "main"}/`;
}

function themeCdnURL(url, theme) {
  if (!url) return url;
  const match = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i.exec(url);
  if (!match) return url;
  const [, user, repo, branch, path] = match;
  return `https://cdn.jsdelivr.net/gh/${user}/${repo}@${branch}/${path}`;
}

function resolveThemeReference(reference, theme, baseURL) {
  const raw = String(reference || "").trim();
  if (!raw || /^(?:data:|blob:|https?:|mailto:|\/\/|#)/i.test(raw) || /^var\(/i.test(raw)) return raw;
  if (raw.startsWith("/") && theme?.user && theme?.repo) {
    return getThemeRawBase(theme) + raw.replace(/^\/+/, "");
  }
  const base = baseURL || getThemeRawBase(theme);
  try { return new URL(raw, base).href; } catch { return raw; }
}

function resolveThemeAssetReference(reference, cssURL, theme, baseURL) {
  const value = String(reference || "").trim();
  if (!value || /^(?:data:|blob:|https?:|mailto:|\/\/|#)/i.test(value) || /^var\(/i.test(value)) return value;
  let relative = value;
  if (relative.startsWith("/")) {
    // Theme CSS commonly uses root-relative paths; resolve them against the
    // repository root rather than the CDN host root.
    const repoRoot = theme?.user && theme?.repo
      ? `https://cdn.jsdelivr.net/gh/${theme.user}/${theme.repo}@${theme.commitSha || theme.branch || "main"}/`
      : new URL(".", baseURL).href;
    relative = relative.replace(/^\/+/, "");
    try { return new URL(relative, repoRoot).href; } catch { return value; }
  }
  // Marketplace themes conventionally keep file-only references in /assets/.
  if (!relative.includes("/") && !relative.startsWith(".")) relative = `assets/${relative}`;
  return resolveThemeReference(relative, theme, baseURL);
}

function rewriteThemeCssAssets(css, cssURL, theme) {
  const baseURL = themeCdnURL(cssURL, theme);
  let output = String(css || "");
  output = output.replace(/url\(\s*(?:(['"])(.*?)\1|([^)]*?))\s*\)/gi, (whole, quote, quotedValue, bareValue) => {
    const original = String(quotedValue ?? bareValue ?? "").trim();
    if (!original || /^(?:data:|blob:|https?:|\/\/|#)/i.test(original) || /^var\(/i.test(original)) return whole;
    const resolved = resolveThemeAssetReference(original, cssURL, theme, baseURL);
    return `url(${quote || ""}${resolved}${quote || ""})`;
  });
  output = output.replace(/(@import\s+)(['"])([^'"]+)\2/gi, (whole, prefix, quote, path) => {
    const resolved = resolveThemeReference(path, theme, baseURL);
    return `${prefix}${quote}${resolved}${quote}`;
  });
  return output;
}

async function fetchThemeCss(theme) {
  const cssURL = getThemeCssURL(theme);
  if (!cssURL) return "";
  const requestURL = themeCdnURL(cssURL, theme);
  const separator = requestURL.includes("?") ? "&" : "?";
  const response = await fetch(`${requestURL}${separator}mpplus=${Date.now()}`, { cache: "no-cache" });
  if (!response.ok) throw new Error(`Theme stylesheet request failed (${response.status})`);
  const css = await response.text();
  return rewriteThemeCssAssets(css, cssURL, theme);
}

function themeIncludeURLs(theme) {
  const includes = Array.isArray(theme?.include) ? theme.include : Array.isArray(theme?.manifest?.include) ? theme.manifest.include : [];
  const base = getThemeRawBase(theme);
  return includes.map(path => {
    const resolved = resolveThemeReference(path, theme, base);
    return themeCdnURL(resolved, theme);
  }).filter(url => /^https?:\/\//i.test(url));
}

function injectThemeScripts(theme) {
  const wanted = new Set(themeIncludeURLs(theme));
  for (const script of Array.from(document.querySelectorAll("script[data-mpplus-theme-script]"))) {
    if (!wanted.has(script.getAttribute("data-mpplus-theme-script"))) script.remove();
  }
  for (const src of wanted) {
    if (Array.from(document.querySelectorAll("script[data-mpplus-theme-script]")).some(node => node.getAttribute("data-mpplus-theme-script") === src)) continue;
    const script = document.createElement("script");
    script.src = src;
    // Dynamically inserted external scripts default to async. Disable async
    // so an include array with dependent scripts executes in manifest order.
    script.async = false;
    script.setAttribute("data-mpplus-theme-script", src);
    if (/\.mjs(?:$|\?)/i.test(src)) script.type = "module";
    (document.body || document.head).appendChild(script);
  }
}

function readMarketplaceStringArray(storeValue) {
  return readStorageKeyArray(storeValue);
}

function installerSlug(item) {
  return `${item.user || "spicetify"}-${item.repo || item.title || "custom-app"}`
    .toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "spicetify-custom-app";
}
function shellQuote(value) { return "'" + String(value || "").replace(/'/g, "'\\''") + "'"; }
function powershellQuote(value) { return "'" + String(value || "").replace(/'/g, "''") + "'"; }
async function rememberPreparedApp(item) {
  if (!item?.user || !item?.repo) return;
  const store = await getStorage();
  const existing = parseStoredValue(await store.getItem(MARKETPLACE_KEYS.preparedApps), {});
  const registry = existing && typeof existing === "object" && !Array.isArray(existing) ? { ...existing } : {};
  const id = item.id || `${item.user}/${item.repo}:${item.title || item.manifest?.name || "app"}`;
  const previous = registry[id] || {};
  const aliases = [...new Set([...(Array.isArray(previous.appFolderAliases) ? previous.appFolderAliases : []), ...(Array.isArray(item.appFolderAliases) ? item.appFolderAliases : [])])];
  registry[id] = {
    ...previous,
    id,
    type: "app",
    _mpplusAppSlug: item._mpplusAppSlug || previous._mpplusAppSlug || installerSlug(item),
    appFolderAliases: aliases,
    user: item.user,
    repo: item.repo,
    branch: item.branch || item.manifest?.branch || previous.branch || "main",
    title: item.title || item.manifest?.name || item.repo,
    subtitle: item.subtitle || item.manifest?.description || item.description || previous.subtitle || "",
    manifest: item.manifest || previous.manifest || {},
    authors: item.authors || previous.authors || [],
    tags: item.tags || previous.tags || [],
    stars: item.stars || previous.stars || 0,
    imageURL: item.imageURL || previous.imageURL,
    readmeURL: item.readmeURL || previous.readmeURL,
    lastUpdated: item.lastUpdated || item.pushed_at || previous.lastUpdated,
  };
  await store.setItem(MARKETPLACE_KEYS.preparedApps, JSON.stringify(registry));
}

async function resolveCommitSha(user, repo, ref, force = false) {
  if (!user || !repo || !ref) return "";
  const url = `${GH_API}/repos/${encodeURIComponent(user)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(ref)}`;
  const { data, error } = await fetchWithCache(url, { force });
  if (error || !data || typeof data.sha !== "string" || !/^[0-9a-f]{40}$/i.test(data.sha)) return "";
  return data.sha;
}

function pinRepositoryRawUrl(value, user, repo, branch, sourceRef) {
  if (typeof value !== "string" || !value || !user || !repo || !branch || !sourceRef) return value;
  const prefix = `${RAW_GH}/${user}/${repo}/`;
  if (!value.startsWith(prefix)) return value;
  const remainder = value.slice(prefix.length);
  const branchPrefix = `${branch}/`;
  if (!remainder.startsWith(branchPrefix)) return value;
  return `${prefix}${sourceRef}/${remainder.slice(branchPrefix.length)}`;
}

async function installItem(item, type, meta = {}) {
  if (type === "app") {
    throw new Error("Spicetify custom apps require their repository's installation instructions. Open the app's GitHub page to review them.");
  }
  const store = await getStorage();
  await ensureMarketplaceStorageContract(store);
  const key = installedKey({ ...item, type });
  const branch = item.branch || item.manifest?.branch || "main";
  const commitSha = item.commitSha || meta.commitSha || (item.user && item.repo && ["extension", "theme"].includes(type)
    ? await resolveCommitSha(item.user, item.repo, branch, false) : "");
  const sourceRef = commitSha || branch;
  const base = item.user && item.repo ? `${RAW_GH}/${item.user}/${item.repo}/${sourceRef}/` : "";
  const abs = value => typeof value === "string" && value
    ? (/^https?:\/\//i.test(value) ? pinRepositoryRawUrl(value, item.user, item.repo, branch, sourceRef) : base + value.replace(/^\//, ""))
    : undefined;

  let themeFields = {};
  let preparedThemeCss = "";
  let previousActiveTheme = null;
  if (type === "theme") {
    const cssURL = abs(item.manifest?.usercss) || abs(item.cssURL) || (base ? base + "user.css" : undefined);
    const schemesURL = abs(item.manifest?.schemes) || abs(item.schemesURL) || (base ? base + "color.ini" : undefined);
    let schemes = item.schemes && typeof item.schemes === "object" ? item.schemes : {};
    if ((!schemes || !Object.keys(schemes).length) && schemesURL) {
      try {
        const response = await fetch(schemesURL, { cache: "no-cache" });
        if (response.ok) schemes = parseIni(await response.text());
      } catch (error) {
        console.warn("[Marketplace+] Could not fetch theme color.ini", error);
      }
    }
    const schemeNames = Object.keys(schemes);
    const activeScheme = item.activeScheme && schemes[item.activeScheme] ? item.activeScheme : (schemeNames[0] || "");
    themeFields = { cssURL, schemesURL, schemes, activeScheme, include: Array.isArray(item.include) ? item.include.slice() : Array.isArray(item.manifest?.include) ? item.manifest.include.slice() : [] };
    const themeDraft = { ...item, ...themeFields, user: item.user, repo: item.repo, branch, manifest: item.manifest || {} };
    if (cssURL) preparedThemeCss = await fetchThemeCss(themeDraft);
    previousActiveTheme = await store.getItem(MARKETPLACE_KEYS.themeInstalled);
  }
  const previousActiveThemeRecord = previousActiveTheme
    ? parseStoredValue(await store.getItem(previousActiveTheme), null)
    : null;

  const subfiles = Array.isArray(item.manifest?.subfiles) ? item.manifest.subfiles.map(abs).filter(Boolean) : [];
  const subfilesExt = Array.isArray(item.manifest?.subfiles_extension) ? item.manifest.subfiles_extension.map(abs).filter(Boolean) : [];
  const record = {
    manifest: item.manifest || (type === "snippet" ? { name: item.title, description: item.description, authors: item.authors, tags: item.tags } : undefined),
    type,
    title: item.title || item.manifest?.name,
    subtitle: item.subtitle || item.manifest?.description || item.description || "",
    authors: item.authors || [],
    user: item.user,
    repo: item.repo,
    branch,
    ...(commitSha && { commitSha }),
    imageURL: item.imageURL,
    extensionURL: type === "theme" ? undefined : (abs(item.manifest?.main) || abs(item.extensionURL) || abs(item.main)),
    readmeURL: item.readmeURL,
    stars: item.stars || 0,
    tags: item.tags || [],
    lastUpdated: meta.lastUpdated || item.pushed_at || item.lastUpdated || new Date().toISOString(),
    created: meta.created || item.created_at || item.created || new Date().toISOString(),
    ...(type === "snippet" && { code: item.code || "" }),
    ...(subfiles.length > 0 && { subfiles }),
    ...(subfilesExt.length > 0 && { subfiles_extension: subfilesExt }),
    ...themeFields,
  };

  const recordString = JSON.stringify(record);
  await store.mutateAsync(map => {
    if (type === "theme") {
      const oldActiveKey = typeof map.get(MARKETPLACE_KEYS.themeInstalled) === "string" ? map.get(MARKETPLACE_KEYS.themeInstalled) : "";
      const installedThemes = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.installedThemes));
      map.set(key, recordString);
      if (!installedThemes.includes(key)) installedThemes.push(key);
      map.set(MARKETPLACE_KEYS.installedThemes, JSON.stringify(installedThemes));
      const shouldActivate = meta.activateTheme !== false;
      if (shouldActivate) map.set(MARKETPLACE_KEYS.themeInstalled, key);
      if (shouldActivate && map.get(MARKETPLACE_KEYS.localTheme) == null) {
        // marketplace:local-theme is owned and rewritten by the official
        // Marketplace at startup. Copy its value once, but never use it as our
        // ongoing snapshot because it can be overwritten by either runtime.
        const legacySnapshot = map.get(MARKETPLACE_KEYS.officialLocalTheme);
        const previousThemeName = previousActiveThemeRecord?.manifest?.name || previousActiveThemeRecord?.title;
        const currentThemeName = Spicetify.Config?.current_theme;
        const newThemeName = record.manifest?.name || record.title;
        const snapshot = [legacySnapshot, currentThemeName].find(value =>
          typeof value === "string" && value.trim() && value !== previousThemeName && value !== newThemeName
        ) || "marketplace";
        map.set(MARKETPLACE_KEYS.localTheme, snapshot);
      }
      if (shouldActivate && map.get(MARKETPLACE_KEYS.localColorScheme) == null) {
        map.set(MARKETPLACE_KEYS.localColorScheme, Spicetify.Config?.color_scheme || "marketplace");
      }
      if (!shouldActivate && oldActiveKey) map.set(MARKETPLACE_KEYS.themeInstalled, oldActiveKey);
    } else if (type === "snippet") {
      map.set(key, recordString);
      const installedSnippets = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.installedSnippets)).filter(k => k !== key);
      installedSnippets.push(key);
      const disabledItems = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.disabledItems)).filter(k => k !== key);
      map.set(MARKETPLACE_KEYS.disabledItems, JSON.stringify(disabledItems));
      map.set(MARKETPLACE_KEYS.installedSnippets, JSON.stringify(installedSnippets));
    } else {
      map.set(key, recordString);
      const disabledItems = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.disabledItems)).filter(k => k !== key);
      const installedExtensions = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.installedExtensions)).filter(k => k !== key);
      if (meta.disabled) {
        disabledItems.push(key);
      } else {
        installedExtensions.push(key);
      }
      map.set(MARKETPLACE_KEYS.disabledItems, JSON.stringify(disabledItems));
      map.set(MARKETPLACE_KEYS.installedExtensions, JSON.stringify(installedExtensions));
    }
  });
  Spicetify.showNotification(meta.operation === "update" ? "Updated" : meta.operation === "rollback" ? "Rolled back" : "Installed", false, 2000);
  if (type === "snippet" || type === "theme") {
    const shouldActivateTheme = type === "theme" && meta.activateTheme !== false;
    await syncInjectedCss(shouldActivateTheme ? preparedThemeCss : undefined);
    if (shouldActivateTheme) {
      const name = record.manifest?.name || record.title;
      try { if (name) Spicetify.Config.current_theme = name; } catch {}
      try { if (record.activeScheme) Spicetify.Config.color_scheme = record.activeScheme; } catch {}
      const previousHadScripts = Boolean(previousActiveThemeRecord && themeIncludeURLs(previousActiveThemeRecord).length);
      if (record.include?.length || previousHadScripts) Hx("RELOAD");
    }
  } else if (!meta.disabled) {
    Hx("RELOAD");
  }
}

async function removeItem(item, options = {}) {
  const store = await getStorage();
  await ensureMarketplaceStorageContract(store);
  const key = installedKey(item);
  const storedRecord = parseStoredValue(await store.getItem(key), item);
  const type = recordType(storedRecord, key, item.type || item.manifest?.type) || "extension";
  const activeThemeKey = await store.getItem(MARKETPLACE_KEYS.themeInstalled);
  const removedActiveTheme = type === "theme" && activeThemeKey === key;
  const hadScripts = type === "theme" && themeIncludeURLs(storedRecord).length > 0;
  await store.mutateAsync(map => {
    map.delete(key);
    if (type === "theme") {
      const installedThemes = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.installedThemes)).filter(k => k !== key);
      map.set(MARKETPLACE_KEYS.installedThemes, JSON.stringify(installedThemes));
      if (removedActiveTheme) map.delete(MARKETPLACE_KEYS.themeInstalled);
    } else if (type === "snippet") {
      const installedSnippets = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.installedSnippets)).filter(k => k !== key);
      map.set(MARKETPLACE_KEYS.installedSnippets, JSON.stringify(installedSnippets));
    } else {
      const installedExtensions = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.installedExtensions)).filter(k => k !== key);
      map.set(MARKETPLACE_KEYS.installedExtensions, JSON.stringify(installedExtensions));
    }
    const disabledItems = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.disabledItems)).filter(k => k !== key);
    map.set(MARKETPLACE_KEYS.disabledItems, JSON.stringify(disabledItems));
    const updateBackups = parseStoredValue(map.get(MARKETPLACE_KEYS.updateBackups), {});
    if (updateBackups && typeof updateBackups === "object" && !Array.isArray(updateBackups) && Object.prototype.hasOwnProperty.call(updateBackups, key)) {
      delete updateBackups[key];
      map.set(MARKETPLACE_KEYS.updateBackups, JSON.stringify(updateBackups));
    }
  });
  if (!options.silent) Spicetify.showNotification("Removed", false, 2000);
  if (type === "snippet" || type === "theme") {
    await syncInjectedCss();
    if (removedActiveTheme && hadScripts && options.reload !== false) Hx("RELOAD");
  } else if (options.reload !== false) {
    Hx("RELOAD");
  }
  return { type, removedActiveTheme, hadScripts };
}

async function setItemEnabled(item, enabled, options = {}) {
  const type = item.type || "extension";
  if (type !== "extension" && type !== "snippet") throw new Error("Only extensions and snippets can be toggled.");
  const store = await getStorage();
  await ensureMarketplaceStorageContract(store);
  const key = installedKey(item);
  const listKey = type === "snippet" ? MARKETPLACE_KEYS.installedSnippets : MARKETPLACE_KEYS.installedExtensions;
  await store.mutateAsync(map => {
    const active = readMarketplaceStringArray(map.get(listKey)).filter(value => value !== key);
    const disabled = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.disabledItems)).filter(value => value !== key);
    if (enabled) active.push(key);
    else disabled.push(key);
    map.set(listKey, JSON.stringify(active));
    map.set(MARKETPLACE_KEYS.disabledItems, JSON.stringify(disabled));
  });
  if (type === "snippet") await syncInjectedCss();
  if (!options.silent) Spicetify.showNotification(`${enabled ? "Enabled" : "Disabled"}: ${item.title || item.manifest?.name || "item"}`, false, 2200);
  // Snippet CSS is applied live. Extensions are loaded at startup, so their
  // caller must ask for a reload after it has closed any open detail modal;
  // otherwise Spotify's reload prompt renders underneath Marketplace+'s modal.
  return type !== "snippet";
}

async function activateTheme(item) {
  const store = await getStorage();
  await ensureMarketplaceStorageContract(store);
  const key = installedKey({ ...item, type: "theme" });
  const record = parseStoredValue(await store.getItem(key), null);
  if (!record || record.type !== "theme") throw new Error("This theme is not installed.");
  const previousKey = await store.getItem(MARKETPLACE_KEYS.themeInstalled);
  const previousRecord = previousKey ? parseStoredValue(await store.getItem(previousKey), null) : null;
  await store.mutateAsync(map => {
    if (map.get(MARKETPLACE_KEYS.localTheme) == null) {
      const currentTheme = Spicetify.Config?.current_theme;
      const currentScheme = Spicetify.Config?.color_scheme;
      map.set(MARKETPLACE_KEYS.localTheme, typeof currentTheme === "string" && currentTheme.trim() ? currentTheme : "marketplace");
      map.set(MARKETPLACE_KEYS.localColorScheme, typeof currentScheme === "string" && currentScheme.trim() ? currentScheme : "marketplace");
    }
    map.set(MARKETPLACE_KEYS.themeInstalled, key);
  });
  await syncInjectedCss();
  const scriptsChanged = Boolean((previousRecord && themeIncludeURLs(previousRecord).length) || themeIncludeURLs(record).length);
  if (scriptsChanged) Hx("RELOAD");
  Spicetify.showNotification(`Applied theme: ${record.title || record.manifest?.name || "Theme"}`, false, 2200);
}

async function deactivateTheme() {
  const store = await getStorage();
  await ensureMarketplaceStorageContract(store);
  const activeKey = await store.getItem(MARKETPLACE_KEYS.themeInstalled);
  const activeRecord = activeKey ? parseStoredValue(await store.getItem(activeKey), null) : null;
  if (!activeKey) return;
  await store.removeItem(MARKETPLACE_KEYS.themeInstalled);
  await syncInjectedCss();
  if (activeRecord && themeIncludeURLs(activeRecord).length) Hx("RELOAD");
  Spicetify.showNotification("Restored your previous Spotify theme", false, 2200);
}

async function updateInstalledItem(item, blacklist = []) {
  if (!item?.user || !item?.repo || !["extension", "theme"].includes(item.type)) {
    throw new Error("Updates are supported for repository-based extensions and themes.");
  }
  const repoUrl = `${GH_API}/repos/${encodeURIComponent(item.user)}/${encodeURIComponent(item.repo)}`;
  const { data: repoMeta, error } = await fetchWithCache(repoUrl, { force: true });
  if (!repoMeta || error) throw new Error(error === "RATE_LIMIT" ? "GitHub rate limit reached; try again after the cooldown." : "Could not retrieve the latest repository information.");
  const branch = repoMeta.default_branch || item.branch || "main";
  const commitSha = await resolveCommitSha(item.user, item.repo, branch, true);
  if (!commitSha) throw new Error("GitHub did not return a valid commit SHA. The update was cancelled so it can be safely rolled back later.");
  const tabId = item.type === "theme" ? "themes" : "extensions";
  const repo = {
    ...repoMeta,
    name: item.repo,
    owner: repoMeta.owner || { login: item.user },
    // Fetch the manifest from the exact commit we will install. This prevents
    // the manifest and file URLs from drifting if the default branch changes
    // between the metadata and content requests.
    default_branch: commitSha,
    html_url: repoMeta.html_url || repoPage(item),
  };
  const enriched = await enrichRepo(repo, tabId, Array.isArray(blacklist) ? blacklist : [], { force: true });
  const oldName = item.manifest?.name || item.title;
  const oldEntry = item.type === "theme"
    ? (item.manifest?.usercss || item.cssURL || "")
    : (item.manifest?.main || item.extensionURL || "");
  const sameName = enriched.filter(candidate => candidate.type === item.type &&
    (candidate.manifest?.name || candidate.title) === oldName);
  const sameEntry = oldEntry ? enriched.filter(candidate => candidate.type === item.type &&
    (item.type === "theme" ? candidate.manifest?.usercss : candidate.manifest?.main) === oldEntry) : [];
  const updatedItem = sameName.length === 1 ? sameName[0]
    : sameName.find(candidate => sameEntry.includes(candidate))
      || (sameEntry.length === 1 ? sameEntry[0] : null);
  if (!updatedItem) throw new Error("The original manifest entry could not be matched unambiguously. Reinstall this item manually rather than risking an update to a different item from the same repository.");

  updatedItem.activeScheme = item.activeScheme;
  updatedItem.branch = branch;
  updatedItem.commitSha = commitSha;
  const oldKey = installedKey(item);
  const store = await getStorage();
  const previousRecord = parseStoredValue(await store.getItem(oldKey), null);
  if (!previousRecord) throw new Error("The installed version could not be backed up. Update was cancelled to protect your current installation.");
  const backupMap = parseStoredValue(await store.getItem(MARKETPLACE_KEYS.updateBackups), {});
  const nextBackupMap = backupMap && typeof backupMap === "object" && !Array.isArray(backupMap) ? { ...backupMap } : {};
  if (previousRecord.commitSha) nextBackupMap[oldKey] = { record: previousRecord, savedAt: Date.now() };
  else delete nextBackupMap[oldKey];
  await store.setItem(MARKETPLACE_KEYS.updateBackups, JSON.stringify(nextBackupMap));
  const oldActiveKey = item.type === "theme" ? await store.getItem(MARKETPLACE_KEYS.themeInstalled) : "";
  const wasActiveTheme = item.type === "theme" && oldActiveKey === oldKey;
  await installItem(updatedItem, item.type, {
    operation: "update",
    lastUpdated: repoMeta.pushed_at || item.lastUpdated,
    created: item.created,
    activateTheme: item.type === "theme" ? wasActiveTheme : true,
    disabled: Boolean(item._mpplusDisabled),
  });
  const newKey = installedKey({ ...updatedItem, type: item.type });
  if (newKey !== oldKey) {
    await store.mutateAsync(map => {
      map.delete(oldKey);
      const listKey = item.type === "theme" ? MARKETPLACE_KEYS.installedThemes : MARKETPLACE_KEYS.installedExtensions;
      const list = readMarketplaceStringArray(map.get(listKey)).filter(value => value !== oldKey && value !== newKey);
      if (item.type === "theme" || !item._mpplusDisabled) list.push(newKey);
      map.set(listKey, JSON.stringify(list));
      const disabled = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.disabledItems)).filter(value => value !== oldKey && value !== newKey);
      if (item.type === "extension" && item._mpplusDisabled) disabled.push(newKey);
      map.set(MARKETPLACE_KEYS.disabledItems, JSON.stringify(disabled));
      if (item.type === "theme" && wasActiveTheme) map.set(MARKETPLACE_KEYS.themeInstalled, newKey);
    });
    const backups = parseStoredValue(await store.getItem(MARKETPLACE_KEYS.updateBackups), {});
    if (backups && backups[oldKey]) {
      backups[newKey] = backups[oldKey];
      delete backups[oldKey];
      await store.setItem(MARKETPLACE_KEYS.updateBackups, JSON.stringify(backups));
    }
  }
  return { ...updatedItem, _installedKey: newKey, _mpplusDisabled: Boolean(item._mpplusDisabled), _mpplusCanRollback: Boolean(previousRecord.commitSha) };
}

async function rollbackInstalledItem(item) {
  if (!item?.user || !item?.repo || !["extension", "theme"].includes(item.type)) {
    throw new Error("Rollback is supported for repository-based extensions and themes.");
  }
  const store = await getStorage();
  const currentKey = installedKey(item);
  const currentRecord = parseStoredValue(await store.getItem(currentKey), null);
  const backups = parseStoredValue(await store.getItem(MARKETPLACE_KEYS.updateBackups), {});
  const backupRecord = backups && backups[currentKey]?.record;
  if (!currentRecord || !backupRecord) throw new Error("No saved previous version is available for this item.");
  const activeThemeKey = item.type === "theme" ? await store.getItem(MARKETPLACE_KEYS.themeInstalled) : "";
  const wasActiveTheme = item.type === "theme" && activeThemeKey === currentKey;
  const restoredKey = installedKey({ ...backupRecord, type: item.type });
  await installItem(backupRecord, item.type, {
    operation: "rollback",
    lastUpdated: backupRecord.lastUpdated || backupRecord.pushed_at,
    created: backupRecord.created,
    activateTheme: item.type === "theme" ? wasActiveTheme : true,
    disabled: Boolean(item._mpplusDisabled),
  });
  if (restoredKey !== currentKey) {
    await store.mutateAsync(map => {
      map.delete(currentKey);
      const listKey = item.type === "theme" ? MARKETPLACE_KEYS.installedThemes : MARKETPLACE_KEYS.installedExtensions;
      const list = readMarketplaceStringArray(map.get(listKey)).filter(value => value !== currentKey && value !== restoredKey);
      if (item.type === "theme" || !item._mpplusDisabled) list.push(restoredKey);
      map.set(listKey, JSON.stringify(list));
      const disabled = readMarketplaceStringArray(map.get(MARKETPLACE_KEYS.disabledItems)).filter(value => value !== currentKey && value !== restoredKey);
      if (item.type === "extension" && item._mpplusDisabled) disabled.push(restoredKey);
      map.set(MARKETPLACE_KEYS.disabledItems, JSON.stringify(disabled));
      if (item.type === "theme" && wasActiveTheme) map.set(MARKETPLACE_KEYS.themeInstalled, restoredKey);
    });
  }
  const nextBackups = backups && typeof backups === "object" && !Array.isArray(backups) ? { ...backups } : {};
  delete nextBackups[currentKey];
  nextBackups[restoredKey] = { record: currentRecord, savedAt: Date.now() };
  await store.setItem(MARKETPLACE_KEYS.updateBackups, JSON.stringify(nextBackups));
  return { ...backupRecord, type: item.type, _installedKey: restoredKey, _mpplusDisabled: Boolean(item._mpplusDisabled), _mpplusCanRollback: true };
}

async function setThemeScheme(item, schemeName) {
  const store = await getStorage();
  await ensureMarketplaceStorageContract(store);
  const key = installedKey({ ...item, type: "theme" });
  const record = parseStoredValue(await store.getItem(key), null);
  if (!record || record.type !== "theme" || !record.schemes?.[schemeName]) {
    throw new Error("That color scheme is not available for this installed theme.");
  }
  record.activeScheme = schemeName;
  await store.setItem(key, JSON.stringify(record));
  const activeThemeKey = await store.getItem(MARKETPLACE_KEYS.themeInstalled);
  if (activeThemeKey === key) {
    const css = getThemeCssURL(record) ? await fetchThemeCss(record) : undefined;
    await syncInjectedCss(css);
    try { Spicetify.Config.color_scheme = schemeName; } catch {}
  }
  Spicetify.showNotification(`Color scheme: ${schemeName}`, false, 1800);
}

// ============================================================ Runtime CSS injection for snippets & the single active theme.
const injectedCss = new Map();

function ensureInjectedStyle(id) {
  let el = injectedCss.get(id);
  if (el && el.isConnected) return el;
  el = document.querySelector(`style[data-mpplus-css="${id}"]`);
  if (!el) {
    el = document.createElement("style");
    el.setAttribute("data-mpplus-css", id);
    (document.body || document.head || document.documentElement).appendChild(el);
  }
  injectedCss.set(id, el);
  return el;
}

function clearOfficialMarketplaceThemeStyles() {
  for (const selector of [
    "style.marketplaceCSS.marketplaceScheme",
    "style.marketplaceCSS.marketplaceUserCSS",
    "link.marketplaceCSS",
    "link[href='user.css']",
  ]) {
    for (const node of Array.from(document.querySelectorAll(selector))) node.remove();
  }
}

function restoreOriginalUserCss() {
  const existing = document.querySelector("link[href='user.css']");
  if (existing) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "user.css";
  link.classList?.add("userCSS");
  (document.body || document.head || document.documentElement).appendChild(link);
}

function dropInjectedStyle(id) {
  const el = injectedCss.get(id) || document.querySelector(`style[data-mpplus-css="${id}"]`);
  if (el?.parentNode) el.parentNode.removeChild(el);
  injectedCss.delete(id);
}

function setInjectedStyle(id, css) {
  if (!css) { dropInjectedStyle(id); return; }
  const el = ensureInjectedStyle(id);
  if (el.textContent !== css) el.textContent = css;
  // Keep deterministic cascade in the same tree/order as the official
  // Marketplace: scheme -> theme user.css -> installed snippets.
  (document.body || document.head || document.documentElement).appendChild(el);
}

async function syncInjectedCss(preloadedThemeCss) {
  if (typeof document === "undefined") return;
  let loaded;
  try { loaded = await loadInstalledRecords(); }
  catch (error) {
    console.warn("[Marketplace+] Could not read installed records", error);
    return;
  }

  const activeTheme = loaded.activeThemeKey
    ? loaded.items.find(rec => rec._installedKey === loaded.activeThemeKey && rec.type === "theme")
    : null;

  if (activeTheme) {
    clearOfficialMarketplaceThemeStyles();
    const scheme = activeTheme.schemes?.[activeTheme.activeScheme] || null;
    setInjectedStyle("theme-scheme", schemeToCss(scheme));
    try {
      if (activeTheme.manifest?.name || activeTheme.title) Spicetify.Config.current_theme = activeTheme.manifest?.name || activeTheme.title;
      if (activeTheme.activeScheme) Spicetify.Config.color_scheme = activeTheme.activeScheme;
    } catch {}
    if (activeTheme.cssURL || activeTheme.manifest?.usercss) {
      try {
        const css = typeof preloadedThemeCss === "string" ? preloadedThemeCss : await fetchThemeCss(activeTheme);
        setInjectedStyle("theme-usercss", css);
      } catch (error) {
        console.error("[Marketplace+] Failed to load active theme CSS", error);
        dropInjectedStyle("theme-usercss");
        Spicetify.showNotification?.("Theme colors loaded, but its stylesheet could not be loaded.", true, 4000);
      }
    } else {
      dropInjectedStyle("theme-usercss");
    }
    injectThemeScripts(activeTheme);
  } else {
    setInjectedStyle("theme-scheme", "");
    setInjectedStyle("theme-usercss", "");
    injectThemeScripts(null);
    try {
      const store = await getStorage();
      const localTheme = await store.getItem(MARKETPLACE_KEYS.localTheme);
      const localScheme = await store.getItem(MARKETPLACE_KEYS.localColorScheme);
      if (localTheme) {
        clearOfficialMarketplaceThemeStyles();
        restoreOriginalUserCss();
        Spicetify.Config.current_theme = localTheme;
        await store.removeItem(MARKETPLACE_KEYS.localTheme);
        await store.removeItem(MARKETPLACE_KEYS.localColorScheme);
      } else if (!Spicetify.Config.current_theme) {
        Spicetify.Config.current_theme = "marketplace";
      }
      Spicetify.Config.color_scheme = localScheme || "marketplace";
    } catch {}
  }

  const snippets = loaded.items.filter(rec => rec.type === "snippet" && !rec._mpplusDisabled);
  const wanted = new Map();
  for (const rec of snippets) {
    const code = rec.code || rec.manifest?.code || rec.css || "";
    if (code) wanted.set("snippet:" + rec._installedKey, String(code));
  }
  // The built-in Marketplace keeps every snippet in one combined style element.
  // Marketplace+ owns snippet injection now, so drop that element before
  // applying the individual marked styles; otherwise a snippet disabled here
  // would keep running from the stale combined copy until the next restart.
  for (const el of Array.from(document.querySelectorAll("style.marketplaceSnippets"))) el.remove();
  // Scan the whole document instead of only our id map. A style node can be
  // left behind by an earlier app instance or by the combined element above,
  // and those nodes must not survive a disable.
  for (const el of Array.from(document.querySelectorAll('style[data-mpplus-css^="snippet:"]'))) {
    const id = el.getAttribute("data-mpplus-css");
    if (!wanted.has(id)) { if (el.parentNode) el.parentNode.removeChild(el); injectedCss.delete(id); }
  }
  for (const [id, css] of wanted) setInjectedStyle(id, css);
  for (const id of [...injectedCss.keys()]) {
    if (id.startsWith("snippet:") && !wanted.has(id)) dropInjectedStyle(id);
  }
}

function Hx(type) {
  if (type === "RELOAD" && Spicetify.PopupModal) {
    Spicetify.PopupModal.display({
      title: "Reload required",
      content: React.createElement("div", { style: { padding: 16, textAlign: "center" } },
        "Changes require a Spotify restart.",
        React.createElement("br"), React.createElement("br"),
        React.createElement("button", {
          type: "button",
          style: {
            border: "1px solid var(--spice-button, var(--spice-text, currentColor))", borderRadius: 999, padding: "10px 22px",
            background: "var(--spice-button, var(--spice-text, #fff))", color: "var(--spice-main, #000)", fontWeight: 700, fontSize: 14, cursor: "pointer",
          },
          onClick: () => { Spicetify.PopupModal.hide(); location.reload(); }
        }, "Reload Spotify")
      ),
      isLarge: false,
    });
  }
}

// ============================================================ Styles
// Use Spotify's active Spicetify palette so Marketplace+ follows custom themes.
const CSS = `
.mpplus-root, .mpplus-overlay, .mpplus-overlay-layer {
  --mp-card: var(--spice-card, var(--spice-sidebar, #171718));
  --mp-card-hi: var(--spice-highlight, var(--spice-button, #1d1d1f));
  --mp-border: color-mix(in srgb, var(--spice-text, #ffffff) 14%, transparent);
  --mp-border-hi: var(--spice-accent, var(--spice-subtext, #777777));
  --mp-text: var(--spice-text, #ffffff);
  /* Derive secondary text from the primary text and the actual surface. This
     avoids trusting low-contrast --spice-subtext values from third-party themes. */
  --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--spice-main, #151a22) 22%);
  --mp-mute: color-mix(in srgb, var(--mp-text) 62%, var(--spice-main, #151a22) 38%);
  --mp-pill: var(--spice-button, var(--spice-card, #242427));
  --mp-pill-hi: var(--spice-button-active, var(--spice-highlight, #303034));
  --mp-gold: var(--spice-bright-accent, var(--spice-accent, #ffc933));
  --mp-green: var(--spice-notification, var(--spice-bright-accent, #1ed760));
  color: var(--mp-text); box-sizing: border-box;
}
.mpplus-root *, .mpplus-overlay *, .mpplus-overlay-layer * { box-sizing: border-box; }
.mpplus-root { min-height: 100%; padding: 32px 44px 72px; background: linear-gradient(180deg, var(--spice-main, #151a22) 0, var(--spice-main, #0e0f11) 340px), var(--spice-main, #0e0f11); }
.mpplus-root a, .mpplus-overlay a, .mpplus-overlay-layer a { color: inherit; text-decoration: none; }
.mpplus-root button, .mpplus-overlay button, .mpplus-overlay-layer button { font: inherit; color: inherit; cursor: pointer; }
.mpplus-muted { color: var(--mp-sub); }

.mpplus-title { margin: 0 0 20px; font-size: 2.6rem; font-weight: 800; letter-spacing: -0.02em; line-height: 1.1; }
.mpplus-tabbar { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 22px; }
.mpplus-tab { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--mp-pill) 22%); border: 0; border-radius: 999px; padding: 10px 18px; background: var(--mp-pill); color: var(--mp-sub); font-weight: 700; font-size: 14px; }
.mpplus-tab:hover { background: var(--mp-pill-hi); color: var(--mp-text); }
.mpplus-tab.active { background: var(--spice-button, var(--mp-text)); color: var(--spice-main, #000); }

.mpplus-toolbar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-bottom: 14px; }
.mpplus-search-wrap { position: relative; flex: 1 1 320px; max-width: 560px; }
.mpplus-search-icon { position: absolute; left: 14px; top: 50%; transform: translateY(-50%); color: var(--mp-mute); display: flex; pointer-events: none; }
.mpplus-search { --mp-mute: color-mix(in srgb, var(--mp-text) 62%, var(--mp-card) 38%); width: 100%; padding: 11px 16px 11px 42px; border-radius: 999px; border: 1px solid var(--mp-border); background: var(--mp-card); color: var(--mp-text); font-size: 14px; outline: none; }
.mpplus-search:focus { border-color: var(--mp-border-hi); }
.mpplus-search::placeholder { color: var(--mp-mute); }

.mpplus-infobar { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; }
.mpplus-infobar-left { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; min-width: 0; }
.mpplus-count { color: var(--mp-sub); font-size: 14px; }
.mpplus-check-label { display: inline-flex; align-items: center; gap: 8px; color: var(--mp-sub); font-size: 13px; cursor: pointer; }
.mpplus-check-label input { accent-color: var(--mp-green); width: 15px; height: 15px; margin: 0; }
.mpplus-link-btn { background: none; border: 0; padding: 2px 4px; color: var(--mp-sub); font-size: 13px; text-decoration: underline; }
.mpplus-link-btn:hover { color: var(--mp-text); }

.mpplus-dd { position: relative; }
.mpplus-dd-btn { display: inline-flex; align-items: center; gap: 8px; border: 0; border-radius: 999px; padding: 10px 16px; background: var(--mp-card); color: var(--mp-text); font-weight: 700; font-size: 14px; }
.mpplus-dd-btn:hover, .mpplus-dd-btn[aria-expanded="true"] { background: var(--mp-pill-hi); }
.mpplus-dd-btn.on { background: var(--spice-button, var(--mp-text)); color: var(--spice-main, #000); }
.mpplus-badge { background: var(--spice-main, #000); color: var(--mp-text); border-radius: 999px; font-size: 11px; line-height: 1; padding: 3px 7px; }
.mpplus-dd-btn.on .mpplus-badge { background: var(--spice-main, #000); }
.gold { color: var(--mp-gold); }
.mpplus-dd-menu { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--mp-card) 22%); --mp-mute: color-mix(in srgb, var(--mp-text) 62%, var(--mp-card) 38%); position: absolute; top: calc(100% + 8px); z-index: 60; min-width: 220px; padding: 8px; border-radius: 14px; background: var(--mp-card); border: 1px solid var(--mp-border); box-shadow: 0 14px 36px rgba(0,0,0,.55); }
.mpplus-dd-menu.right { right: 0; }
.mpplus-dd-menu.left { left: 0; }
.mpplus-dd-menu.wide { width: 300px; }
.mpplus-dd-item { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; border: 0; border-radius: 9px; padding: 10px 12px; background: transparent; font-size: 14px; }
.mpplus-dd-item:hover { background: var(--mp-pill-hi); }
.mpplus-dd-item.sel { background: var(--mp-border); font-weight: 700; }
.mpplus-dd-item > span:first-child { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mpplus-dd-item .tick { color: var(--mp-green); display: flex; margin-left: auto; }
.mpplus-pop-search { width: 100%; margin-bottom: 8px; padding: 9px 12px; border-radius: 9px; border: 1px solid var(--mp-border); background: var(--mp-card); color: var(--mp-text); font-size: 13px; outline: none; }
.mpplus-mode { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; color: var(--mp-sub); font-size: 12px; }
.mpplus-mode button { border: 0; border-radius: 999px; padding: 4px 10px; background: var(--mp-border); font-size: 12px; }
.mpplus-mode button.on { background: var(--spice-button, var(--mp-text)); color: var(--spice-main, #000); font-weight: 700; }
.mpplus-pop-list { max-height: 280px; overflow-y: auto; overscroll-behavior: contain; }
.mpplus-pop-name { flex: 1; }
.mpplus-pop-n { color: var(--mp-mute); font-size: 12px; }

.mpplus-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
.mpplus-card { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--mp-card) 22%); --mp-mute: color-mix(in srgb, var(--mp-text) 62%, var(--mp-card) 38%); position: relative; display: flex; flex-direction: column; gap: 6px; min-height: 230px; padding: 18px; border-radius: 14px; background: var(--mp-card); border: 1px solid var(--mp-border); cursor: pointer; outline: none; content-visibility: auto; contain-intrinsic-size: 320px 240px; }
.mpplus-card:hover { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--mp-card-hi) 22%); --mp-mute: color-mix(in srgb, var(--mp-text) 62%, var(--mp-card-hi) 38%); background: var(--mp-card-hi); border-color: var(--mp-border-hi); }
.mpplus-card:focus-visible { border-color: var(--mp-text); }
.mpplus-card.archived { opacity: .6; }
.mpplus-card-top { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 6px; }
.mpplus-card-tools { display: flex; align-items: center; gap: 6px; }
.mpplus-avatar { display: flex; align-items: center; justify-content: center; flex: none; border-radius: 12px; overflow: hidden; font-weight: 800; color: var(--spice-main, #111); }
.mpplus-avatar img { width: 100%; height: 100%; object-fit: cover; }
.mpplus-star { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--spice-main, #0b0b0c) 22%); display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; padding: 0; border-radius: 50%; border: 1px solid var(--mp-pill); background: var(--spice-main, var(--spice-sidebar, #0b0b0c)); color: var(--mp-sub); }
.mpplus-star:hover { color: var(--mp-text); border-color: var(--mp-border-hi); }
.mpplus-star.active { color: var(--mp-gold); border-color: color-mix(in srgb, var(--mp-gold) 42%, transparent); }
.mpplus-card-action { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--spice-main, #0b0b0c) 22%); display: flex; align-items: center; justify-content: center; flex: none; width: 30px; height: 30px; padding: 0; border-radius: 8px; border: 1px solid transparent; background: transparent; color: var(--mp-mute); opacity: 0; transition: opacity .15s ease, color .15s ease, background .15s ease; }
.mpplus-card:hover .mpplus-card-action, .mpplus-card:focus-within .mpplus-card-action, .mpplus-card-action.installed { opacity: 1; }
.mpplus-card-action:hover { color: var(--mp-text); background: var(--mp-pill); }
.mpplus-card-action.installed { color: var(--mp-green); }
.mpplus-card-action:disabled { opacity: .5; cursor: default; }
.mpplus-card-title { margin: 0; font-size: 18px; font-weight: 800; line-height: 1.25; overflow-wrap: anywhere; }
.mpplus-card-title-btn { background: none; border: 0; padding: 0; text-align: left; font: inherit; color: inherit; cursor: pointer; }
.mpplus-card-title-btn:hover { text-decoration: underline; }
.mpplus-card-title-btn:focus-visible { outline: 2px solid var(--mp-text); outline-offset: 2px; border-radius: 4px; }
.mpplus-card-title a:hover, .mpplus-modal-titles h2 a:hover { text-decoration: underline; }
.mpplus-card-by { color: var(--mp-sub); font-size: 13px; }
.mpplus-card-by a:hover { color: var(--mp-text); text-decoration: underline; }
.mpplus-card-desc { margin: 4px 0 8px; color: var(--mp-sub); font-size: 13px; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.mpplus-card-foot { margin-top: auto; display: flex; flex-direction: column; gap: 10px; }
.mpplus-card-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; }
.mpplus-btn-small { padding: 6px 12px; font-size: 12px; min-height: 30px; }
.mpplus-status-label { color: var(--mp-sub); font-size: 11px; }
.mpplus-update-label { color: var(--spice-bright-accent, var(--mp-green)); font-weight: 700; }
.mpplus-infobar-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.mpplus-installed-theme-toolbar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 12px 14px; margin-bottom: 22px; border: 1px solid var(--mp-border); border-radius: 12px; background: var(--mp-card); color: var(--mp-sub); font-size: 13px; }
.mpplus-card-meta { display: flex; gap: 12px; flex-wrap: wrap; color: var(--mp-mute); font-size: 12px; }
.mpplus-archived { color: var(--mp-gold); }

.mpplus-pills { display: flex; flex-wrap: wrap; gap: 6px; }
.mpplus-pill { border: 1px solid var(--mp-border); border-radius: 999px; padding: 4px 10px; background: color-mix(in srgb, var(--mp-text) 10%, transparent); color: var(--mp-sub); font-size: 12px; line-height: 1.3; }
button.mpplus-pill:hover { background: color-mix(in srgb, var(--mp-text) 16%, transparent); color: var(--mp-text); }
.mpplus-pill.on { background: var(--spice-button, var(--mp-text)); color: var(--spice-main, #000); font-weight: 700; }
.mpplus-pill.more { color: var(--mp-mute); cursor: default; }
.mpplus-pill.removable { display: inline-flex; align-items: center; }

.mpplus-more { display: flex; justify-content: center; padding: 28px 0 0; }
.mpplus-empty { text-align: center; padding: 80px 0; font-size: 1.1rem; }
.mpplus-btn { display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--mp-border); border-radius: 999px; padding: 10px 22px; background: transparent; color: var(--mp-text); font-weight: 700; font-size: 14px; }
.mpplus-btn:hover { border-color: var(--mp-text); }
.mpplus-btn.primary { background: var(--spice-button, var(--mp-text)); color: var(--spice-main, #000); border-color: var(--mp-text); }
.mpplus-btn:disabled { opacity: .6; cursor: default; }

/* Detail view: rendered in a portal on <body>, fixed to the window, so the page behind cannot scroll out from under it. */
.mpplus-overlay { position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(0,0,0,.72); overscroll-behavior: contain; }
.mpplus-modal { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--mp-card) 22%); --mp-mute: color-mix(in srgb, var(--mp-text) 62%, var(--mp-card) 38%); width: min(780px, 100%); max-height: calc(100vh - 48px); overflow-y: auto; overscroll-behavior: contain; border-radius: 18px; background: var(--mp-card); border: 1px solid var(--mp-border); box-shadow: 0 24px 64px rgba(0,0,0,.6); outline: none; }
.mpplus-modal-head { display: flex; align-items: center; gap: 16px; padding: 22px 22px 8px; }
.mpplus-modal-titles { flex: 1; min-width: 0; }
.mpplus-modal-titles h2 { margin: 0 0 2px; font-size: 24px; font-weight: 800; overflow-wrap: anywhere; }
.mpplus-modal-tools { display: flex; align-items: center; gap: 8px; flex: none; }
.mpplus-iconbtn { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--spice-main, #0b0b0c) 22%); display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; padding: 0; border-radius: 50%; border: 1px solid var(--mp-pill); background: var(--spice-main, var(--spice-sidebar, #0b0b0c)); color: var(--mp-sub); }
.mpplus-iconbtn:hover { color: var(--mp-text); border-color: var(--mp-border-hi); }
.mpplus-modal-body { display: flex; flex-direction: column; gap: 14px; padding: 8px 22px 24px; }
.mpplus-modal-preview { width: 100%; max-height: 360px; object-fit: contain; border-radius: 12px; background: var(--spice-main, var(--spice-sidebar, #0f0f10)); border: 1px solid var(--mp-pill); }
.mpplus-modal-desc { margin: 0; color: var(--mp-sub); font-size: 15px; line-height: 1.5; }
.mpplus-modal-actions { display: flex; flex-wrap: wrap; gap: 10px; }
.mpplus-app-install-note { border: 1px solid var(--mp-border); border-radius: 14px; padding: 14px 16px; background: var(--mp-card); margin: 14px 0; }
.mpplus-app-install-note strong { color: var(--mp-text); display: block; margin-bottom: 6px; }
.mpplus-app-install-command { border: 1px solid var(--mp-border); border-radius: 12px; background: var(--mp-card); padding: 14px; }
.mpplus-app-install-command-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 10px; }
.mpplus-app-install-command-head h3 { margin: 0; font-size: 14px; font-weight: 750; }
.mpplus-install-command { max-height: 220px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; padding: 12px; border-radius: 8px; background: var(--spice-main, #0f0f10); border: 1px solid var(--mp-border); color: var(--mp-text); user-select: text; }
.mpplus-install-command code { font: 12px/1.55 var(--font-family, monospace); user-select: text; }
.mpplus-app-install-note p { color: var(--mp-sub); line-height: 1.55; margin: 6px 0 0; }
.mpplus-app-installer-actions { display: flex; gap: 10px; flex-wrap: wrap; margin: 16px 0 20px; }
.mpplus-app-installer-steps { border-top: 1px solid var(--mp-border); padding-top: 14px; }
.mpplus-app-installer-steps h3 { margin: 0 0 10px; font-size: 15px; }
.mpplus-app-installer-steps ol { margin: 0; padding-left: 22px; color: var(--mp-sub); line-height: 1.8; }
.mpplus-app-installer-steps code { display: inline-block; padding: 4px 7px; background: var(--mp-card); color: var(--mp-text); border-radius: 6px; user-select: text; overflow-wrap: anywhere; }
.mpplus-app-installer-steps .mpplus-link-btn { margin-left: 8px; }
.mpplus-readme-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.mpplus-readme-head h3 { margin: 0; font-size: 15px; }
.mpplus-readme-box { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--spice-main, #0f0f10) 22%); --mp-mute: color-mix(in srgb, var(--mp-text) 62%, var(--spice-main, #0f0f10) 38%); max-height: 300px; overflow-y: auto; overscroll-behavior: contain; padding: 14px 16px; border-radius: 10px; background: var(--spice-main, var(--spice-sidebar, #0f0f10)); border: 1px solid var(--mp-pill); }
.mpplus-readme-box.expanded { max-height: none; overflow-y: visible; }
.mpplus-md { font-size: 14px; line-height: 1.55; color: var(--mp-sub); overflow-wrap: anywhere; }
.mpplus-md h3, .mpplus-md h4, .mpplus-md h5, .mpplus-md h6 { color: var(--mp-text); margin: 16px 0 8px; line-height: 1.25; }
.mpplus-md h3 { font-size: 18px; } .mpplus-md h4 { font-size: 16px; } .mpplus-md h5, .mpplus-md h6 { font-size: 14px; }
.mpplus-md > :first-child { margin-top: 0; }
.mpplus-md p { margin: 0 0 10px; }
.mpplus-md a { color: var(--spice-accent, var(--spice-bright-accent, #8ab4ff)); text-decoration: underline; }
.mpplus-md code { background: var(--mp-card-hi); padding: 1px 5px; border-radius: 5px; font-size: 12.5px; }
.mpplus-md pre { margin: 0 0 10px; padding: 12px; border-radius: 8px; background: var(--mp-card); overflow-x: auto; }
.mpplus-md pre code { background: none; padding: 0; }
.mpplus-md ul, .mpplus-md ol { margin: 0 0 10px; padding-left: 22px; }
.mpplus-md blockquote { margin: 0 0 10px; padding-left: 12px; border-left: 3px solid var(--mp-border); color: var(--mp-sub); }
.mpplus-md img { max-width: 100%; border-radius: 6px; }
.mpplus-md hr { border: 0; border-top: 1px solid var(--mp-pill); margin: 14px 0; }

.mpplus-spinner { display: inline-block; width: 16px; height: 16px; border: 2px solid var(--mp-border); border-top-color: var(--mp-text); border-radius: 50%; vertical-align: middle; }
.mpplus-loading-row { display: inline-flex; align-items: center; gap: 10px; color: var(--mp-sub); font-size: 14px; }
.mpplus-top-btn { pointer-events: none; display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; padding: 0; border-radius: 50%; border: 1px solid var(--mp-border); background: var(--mp-card); color: var(--mp-text); box-shadow: 0 8px 24px rgba(0,0,0,.55); cursor: pointer; transform: translateY(20px); opacity: 0; transition: transform .25s cubic-bezier(.2,.8,.2,1), opacity .25s ease; }
.mpplus-top-btn.visible { pointer-events: auto; transform: translateY(0); opacity: 1; }
.mpplus-top-btn:hover { background: var(--mp-pill-hi); border-color: var(--mp-text); }
.mpplus-top-wrap { display: flex; justify-content: center; padding-top: 10px; }
.mpplus-overlay-layer { position: fixed; z-index: 2147482000; pointer-events: none; }
.mpplus-compact-clip { overflow: hidden; padding-bottom: 40px; margin-bottom: -40px; }
.mpplus-compactbar { pointer-events: none; padding: 10px 44px 12px; background: color-mix(in srgb, var(--spice-main, #0e0f11) 94%, transparent); backdrop-filter: blur(14px); border-bottom: 1px solid var(--mp-border); box-shadow: 0 12px 30px rgba(0,0,0,.4); transform: translateY(-100%); opacity: 0; transition: transform .25s cubic-bezier(.2,.8,.2,1), opacity .25s ease; }
.mpplus-compactbar.visible { pointer-events: auto; transform: translateY(0); opacity: 1; }
.mpplus-compact-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.mpplus-compact-row + .mpplus-compact-row { margin-top: 10px; }
.mpplus-compact-title { margin: 0; font-size: 1.4rem; font-weight: 800; letter-spacing: -.02em; white-space: nowrap; }
.mpplus-compact-tabs { flex: 1 1 auto; gap: 8px; margin: 0; }
.mpplus-compact-tabs .mpplus-tab { padding: 7px 13px; font-size: 13px; }
.mpplus-compact-row .mpplus-search-wrap { flex: 1 1 280px; max-width: none; }
.mpplus-compact-meta { display: flex; align-items: center; gap: 12px; margin-left: auto; }
.mpplus-compactbar .mpplus-settings-btn { width: 38px; height: 38px; }
.mpplus-compact-refresh:disabled { opacity: .55; cursor: default; }
.mpplus-compact-refresh .mpplus-spinner { width: 14px; height: 14px; }

/* Theme color scheme selector */
.mpplus-scheme-control { display: grid; gap: 8px; margin: 16px 0 4px; max-width: 360px; }
.mpplus-scheme-control label { font-size: 13px; font-weight: 700; color: var(--mp-sub); }
.mpplus-scheme-control select { width: 100%; min-height: 40px; padding: 8px 12px; border: 1px solid var(--mp-border); border-radius: 10px; background: var(--mp-card); color: var(--mp-text); font: inherit; }
.mpplus-scheme-control select:focus-visible { outline: 2px solid var(--spice-accent, var(--spice-text, var(--mp-text))); outline-offset: 2px; }
.mpplus-scheme-control p { margin: 0; font-size: 12px; }

/* Grouped Installed tab */
.mpplus-group { margin-bottom: 34px; }
.mpplus-group:last-child { margin-bottom: 0; }
.mpplus-group-title { display: flex; align-items: baseline; gap: 10px; margin: 0 0 14px; font-size: 1.25rem; font-weight: 800; letter-spacing: -0.01em; }
.mpplus-group-count { color: var(--mp-mute); font-size: 14px; font-weight: 600; }

/* Collections, discovery, history and settings */
.mpplus-card-collect { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--spice-main, #0b0b0c) 22%); display: flex; align-items: center; justify-content: center; width: 34px; height: 34px; padding: 0; border-radius: 50%; border: 1px solid var(--mp-pill); background: var(--spice-main, var(--spice-sidebar, #0b0b0c)); color: var(--mp-sub); opacity: 0; }
.mpplus-card:hover .mpplus-card-collect, .mpplus-card:focus-within .mpplus-card-collect { opacity: 1; }
.mpplus-card-collect:hover { color: var(--mp-text); border-color: var(--mp-border-hi); }
.mpplus-select-box { width: 18px; height: 18px; margin: 0 4px 0 0; accent-color: var(--mp-green); cursor: pointer; }
.mpplus-card.selected { border-color: var(--mp-green); box-shadow: 0 0 0 1px var(--mp-green) inset; }
.mpplus-card.selected .mpplus-card-collect, .mpplus-card.selected .mpplus-card-action { opacity: 1; }
.mpplus-root.compact .mpplus-card { min-height: 170px; padding: 14px; gap: 4px; }
.mpplus-root.compact .mpplus-card-desc { display: none; }
.mpplus-root.compact .mpplus-card-title { font-size: 16px; }

.mpplus-bulkbar { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 10px 14px; margin: -8px 0 18px; border: 1px solid var(--mp-border); border-radius: 12px; background: var(--mp-card); }
.mpplus-bulk-count { color: var(--mp-sub); font-size: 13px; font-weight: 700; margin-right: 4px; }
.mpplus-danger { border-color: color-mix(in srgb, #ff5a5a 45%, var(--mp-border)); color: #ff8a8a; }
.mpplus-danger:hover { border-color: #ff5a5a; color: #ffb0b0; }
.mpplus-error { color: #ff8a8a; font-size: 13px; margin: 4px 0 0; }
.mpplus-success { color: var(--mp-green); font-size: 13px; margin: 4px 0 0; }

/* Settings pop-out, header action and community metrics */
.mpplus-header-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
.mpplus-header-top .mpplus-title { margin: 0; }
.mpplus-settings-btn { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--mp-pill) 22%); display: flex; align-items: center; justify-content: center; flex: none; width: 44px; height: 44px; padding: 0; border-radius: 50%; border: 1px solid var(--mp-pill); background: var(--mp-pill); color: var(--mp-sub); transition: transform .15s ease, background .15s ease, color .15s ease; }
.mpplus-settings-btn:hover { background: var(--mp-pill-hi); color: var(--mp-text); transform: rotate(20deg); }
.mpplus-settings-btn.active { background: var(--spice-button, var(--mp-text)); color: var(--spice-main, #000); border-color: var(--mp-text); }
.mpplus-settings-modal { width: min(880px, 100%); }
.mpplus-settings-body { padding-top: 4px; }

.mpplus-card-bottom { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; }
.mpplus-card-bottom .mpplus-card-meta { flex: 1; min-width: 0; }
.mpplus-metric { display: inline-flex; align-items: baseline; gap: 4px; }
.mpplus-metric strong { color: var(--mp-sub); font-weight: 800; }
.mpplus-metric-community strong { color: var(--mp-green); }
.mpplus-new-badge { display: inline-block; margin-left: 8px; padding: 2px 7px; border-radius: 999px; background: var(--mp-green); color: var(--spice-main, #000); font-size: 10px; font-weight: 800; letter-spacing: .03em; text-transform: uppercase; vertical-align: middle; }
.mpplus-popularity-note { color: var(--mp-mute); font-size: 12px; font-style: italic; }
.mpplus-card-trash:hover { color: #ff8a8a; background: color-mix(in srgb, #ff5a5a 12%, transparent); }
.mpplus-trash-lid { transform-box: fill-box; transform-origin: left center; transition: transform .18s ease; }
.mpplus-card-trash:hover .mpplus-trash-lid, .mpplus-card-trash:focus-visible .mpplus-trash-lid { transform: rotate(-30deg) translateY(-1px); }
.mpplus-confirm { width: min(460px, 100%); padding: 22px; }
.mpplus-confirm-body h2 { margin: 0 0 8px; font-size: 20px; }
.mpplus-confirm-body p { margin: 0 0 10px; color: var(--mp-sub); font-size: 14px; line-height: 1.5; }
.mpplus-confirm .mpplus-modal-actions { margin-top: 16px; }
.mpplus-danger-solid { background: #d93b3b; border-color: #d93b3b; color: #fff; }
.mpplus-danger-solid:hover { background: #f04a4a; border-color: #f04a4a; }
.mpplus-app-update { margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--mp-border); }
.mpplus-app-update h3 { margin: 0 0 6px; font-size: 15px; }
.mpplus-update-result { margin-top: 10px; }
.mpplus-update-result p { margin: 0 0 8px; font-size: 13px; }
.mpplus-update-available { color: var(--spice-bright-accent, var(--mp-green)); font-weight: 700; }
.mpplus-app-update .mpplus-install-command { margin: 8px 0; }

.mpplus-section-title { margin: 0; font-size: 1.5rem; font-weight: 800; letter-spacing: -0.01em; }
.mpplus-discover-head { display: flex; align-items: center; justify-content: space-between; gap: 12px 18px; flex-wrap: wrap; padding-bottom: 14px; margin-bottom: 24px; border-bottom: 1px solid var(--mp-border); }
.mpplus-discover-lead { display: flex; align-items: center; gap: 10px 18px; flex-wrap: wrap; min-width: 0; }
.mpplus-discover-filters { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.mpplus-discover-filter { border: 1px solid transparent; border-radius: 999px; padding: 5px 12px; background: transparent; color: var(--mp-sub); font-size: 13px; font-weight: 600; line-height: 1.4; }
.mpplus-discover-filter:hover { color: var(--mp-text); background: color-mix(in srgb, var(--mp-text) 8%, transparent); }
.mpplus-discover-filter.active { background: color-mix(in srgb, var(--mp-text) 14%, transparent); border-color: var(--mp-border); color: var(--mp-text); font-weight: 800; }
.mpplus-discover-refresh { flex: none; padding: 8px 16px; font-size: 13px; gap: 8px; }
.mpplus-shelf { margin-bottom: 32px; }
.mpplus-shelf-head { display: flex; align-items: center; gap: 10px 16px; flex-wrap: wrap; margin-bottom: 12px; }
.mpplus-shelf-heading { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-width: 0; }
.mpplus-shelf-title { margin: 0; font-size: 1.15rem; font-weight: 800; }
.mpplus-shelf-badge { border: 1px solid var(--mp-border); border-radius: 999px; padding: 3px 9px; background: color-mix(in srgb, var(--mp-text) 10%, transparent); color: var(--mp-sub); font-size: 11px; font-weight: 700; line-height: 1.3; cursor: default; }
.mpplus-shelf-sub { margin: 0; color: var(--mp-mute); font-size: 12px; flex: 1 1 340px; }
.mpplus-shelf-head .mpplus-link-btn { margin-left: auto; }
.mpplus-shelf-nav { display: flex; align-items: center; gap: 8px; margin-left: auto; flex: none; }
.mpplus-shelf-arrow { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; padding: 0; border-radius: 50%; border: 1px solid var(--mp-border); background: var(--mp-card); color: var(--mp-text); }
.mpplus-shelf-arrow:hover:not(:disabled) { background: color-mix(in srgb, var(--mp-text) 14%, transparent); border-color: var(--mp-border-hi); }
.mpplus-shelf-arrow:disabled { opacity: .35; cursor: default; }
.mpplus-shelf-row { display: flex; gap: 14px; overflow-x: auto; padding: 2px 2px 4px; scroll-snap-type: x proximity; overscroll-behavior-x: contain; scrollbar-width: none; -ms-overflow-style: none; }
.mpplus-shelf-row::-webkit-scrollbar { display: none; width: 0; height: 0; }
.mpplus-mini { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--mp-card) 22%); --mp-mute: color-mix(in srgb, var(--mp-text) 62%, var(--mp-card) 38%); flex: 0 0 272px; min-height: 188px; display: flex; flex-direction: column; gap: 14px; padding: 20px; border-radius: 18px; border: 1px solid var(--mp-border); background: var(--mp-card); color: var(--mp-text); text-align: left; scroll-snap-align: start; }
.mpplus-mini:hover { --mp-sub: color-mix(in srgb, var(--mp-text) 78%, var(--mp-card-hi) 22%); --mp-mute: color-mix(in srgb, var(--mp-text) 62%, var(--mp-card-hi) 38%); background: var(--mp-card-hi); border-color: var(--mp-border-hi); }
.mpplus-mini:focus-visible, .mpplus-shelf-arrow:focus-visible, .mpplus-discover-filter:focus-visible { outline: 2px solid var(--mp-text); outline-offset: 2px; }
.mpplus-mini-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; min-height: 56px; }
.mpplus-mini-installed { flex: none; border: 1px solid var(--mp-border); border-radius: 999px; padding: 4px 9px; background: color-mix(in srgb, var(--mp-text) 12%, transparent); color: var(--mp-sub); font-size: 11px; font-weight: 800; letter-spacing: .02em; line-height: 1.3; }
.mpplus-mini-title { font-weight: 800; font-size: 17px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mpplus-mini-foot { margin-top: auto; display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; }
.mpplus-mini-by { color: var(--mp-sub); font-size: 13px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mpplus-mini-meta { flex: none; border: 1px solid var(--mp-border); border-radius: 999px; padding: 4px 10px; background: color-mix(in srgb, var(--mp-text) 12%, transparent); color: var(--mp-sub); font-size: 12px; font-weight: 700; line-height: 1.3; white-space: nowrap; }
.mpplus-mini-meta.growth { color: var(--mp-text); border-color: color-mix(in srgb, var(--mp-gold) 48%, transparent); background: color-mix(in srgb, var(--mp-gold) 14%, transparent); }
.mpplus-shelf-empty { margin: 0; font-size: 13px; }

.mpplus-collections { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.mpplus-collection { border: 1px solid var(--mp-border); border-radius: 12px; background: var(--mp-card); padding: 16px; display: flex; flex-direction: column; gap: 12px; }
.mpplus-collection-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.mpplus-collection-head h3 { margin: 0 0 4px; font-size: 16px; }
.mpplus-collection-head p { margin: 2px 0 0; font-size: 12px; }
.mpplus-collection-actions { display: flex; gap: 6px; flex: none; }
.mpplus-collection-items { display: flex; flex-direction: column; gap: 8px; border-top: 1px solid var(--mp-border); padding-top: 10px; }
.mpplus-collection-item { display: flex; align-items: center; gap: 8px; }
.mpplus-collection-open { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; border: 0; background: transparent; text-align: left; padding: 4px; border-radius: 8px; }
.mpplus-collection-open:hover { background: var(--mp-pill-hi); }
.mpplus-collection-item-title { font-size: 13px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mpplus-collection-open .mpplus-muted { font-size: 11px; }
.mpplus-iconbtn-small { width: 26px; height: 26px; flex: none; }

.mpplus-history-list { display: flex; flex-direction: column; gap: 6px; max-width: 760px; }
.mpplus-history-item { display: flex; align-items: center; gap: 8px; }
.mpplus-history-open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; border: 1px solid var(--mp-border); border-radius: 10px; background: var(--mp-card); padding: 8px 10px; text-align: left; }
.mpplus-history-open:hover { background: var(--mp-card-hi); border-color: var(--mp-border-hi); }
.mpplus-history-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.mpplus-history-title { font-size: 13px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mpplus-history-text .mpplus-muted { font-size: 11px; }
.mpplus-history-subhead { margin-top: 18px; }
.mpplus-search-history { display: flex; flex-wrap: wrap; gap: 8px; }
.mpplus-search-chip { display: inline-flex; align-items: center; gap: 2px; border: 1px solid var(--mp-border); border-radius: 999px; background: var(--mp-card); overflow: hidden; }
.mpplus-search-chip-btn { border: 0; background: transparent; padding: 7px 4px 7px 12px; font-size: 12px; }
.mpplus-search-chip-btn:hover { color: var(--mp-text); }
.mpplus-chip-x { border: 0; background: transparent; color: var(--mp-mute); padding: 6px 10px 6px 4px; font-size: 14px; line-height: 1; }
.mpplus-chip-x:hover { color: #ff8a8a; }

.mpplus-settings { max-width: 980px; display: flex; flex-direction: column; gap: 22px; }
.mpplus-settings-section { border: 1px solid var(--mp-border); border-radius: 14px; background: var(--mp-card); padding: 20px; }
.mpplus-settings-section > p { margin: 8px 0 16px; font-size: 13px; }
.mpplus-settings-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; margin: 12px 0; }
.mpplus-toggle-row { display: flex; align-items: center; gap: 14px; padding: 12px; border: 1px solid var(--mp-border); border-radius: 10px; background: color-mix(in srgb, var(--mp-card) 70%, var(--spice-main, #000) 30%); cursor: pointer; }
.mpplus-toggle-row input[type="checkbox"] { width: 18px; height: 18px; accent-color: var(--mp-green); flex: none; }
.mpplus-toggle-row > span { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.mpplus-toggle-row strong { font-size: 13px; }
.mpplus-toggle-row small { color: var(--mp-mute); font-size: 11.5px; line-height: 1.4; }
.mpplus-select { min-height: 34px; padding: 6px 10px; border: 1px solid var(--mp-border); border-radius: 8px; background: var(--mp-card); color: var(--mp-text); font: inherit; font-size: 12.5px; }
.mpplus-settings-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 12px; }
.mpplus-backup-preview { margin-top: 16px; border: 1px solid var(--mp-border); border-radius: 12px; padding: 16px; background: color-mix(in srgb, var(--mp-card) 70%, var(--spice-main, #000) 30%); }
.mpplus-backup-preview h3 { margin: 0 0 6px; font-size: 15px; }
.mpplus-backup-preview > p { font-size: 12.5px; line-height: 1.5; }
.mpplus-backup-counts { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
.mpplus-stat { display: inline-flex; flex-direction: column; gap: 1px; min-width: 76px; padding: 8px 10px; border: 1px solid var(--mp-border); border-radius: 9px; background: var(--mp-card); }
.mpplus-stat strong { font-size: 16px; }
.mpplus-stat small { color: var(--mp-mute); font-size: 10.5px; text-transform: capitalize; }
.mpplus-warning { border: 1px solid color-mix(in srgb, var(--mp-gold) 40%, var(--mp-border)); border-radius: 10px; padding: 10px 12px; margin: 10px 0; font-size: 12.5px; color: var(--mp-sub); }
.mpplus-warning ul { margin: 6px 0 0; padding-left: 18px; }
.mpplus-picker { width: min(520px, 100%); }
.mpplus-collection-pick-list { display: flex; flex-direction: column; gap: 8px; max-height: 280px; overflow-y: auto; }
.mpplus-collection-pick { display: flex; align-items: center; gap: 10px; width: 100%; padding: 10px 12px; border: 1px solid var(--mp-border); border-radius: 10px; background: var(--mp-card); text-align: left; }
.mpplus-collection-pick:hover { border-color: var(--mp-border-hi); }
.mpplus-collection-pick.on { border-color: var(--mp-green); background: color-mix(in srgb, var(--mp-green) 10%, var(--mp-card)); }
.mpplus-collection-check { width: 20px; height: 20px; border-radius: 6px; border: 1px solid var(--mp-border); display: flex; align-items: center; justify-content: center; flex: none; }
.mpplus-collection-pick.on .mpplus-collection-check { background: var(--mp-green); color: var(--spice-main, #000); border-color: var(--mp-green); }
.mpplus-collection-pick-name { flex: 1; font-size: 13.5px; font-weight: 700; }
.mpplus-collection-count { color: var(--mp-mute); font-size: 12px; }
.mpplus-collection-create { display: flex; gap: 8px; align-items: center; margin-top: 14px; }
.mpplus-collection-create .mpplus-pop-search { margin: 0; flex: 1; }

.mpplus-metadata { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 8px; }
.mpplus-metadata-item { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border: 1px solid var(--mp-border); border-radius: 9px; background: var(--mp-card); min-width: 0; }
.mpplus-metadata-label { color: var(--mp-mute); font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em; }
.mpplus-metadata-value { font-size: 13px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

@media (max-width: 700px) {
  .mpplus-root { padding: 20px 16px 56px; }
  .mpplus-title { font-size: 2rem; }
  .mpplus-grid { grid-template-columns: 1fr; }
  .mpplus-compactbar { padding: 10px 16px 12px; }
  .mpplus-compact-title { font-size: 1.15rem; }
  .mpplus-compact-meta { margin-left: 0; }
  .mpplus-settings-section { padding: 16px; }
  .mpplus-mini { flex-basis: 240px; min-height: 176px; }
  .mpplus-bulkbar { position: sticky; top: 8px; z-index: 30; }
}


@media (prefers-reduced-motion: no-preference) {
  .mpplus-card, .mpplus-tab, .mpplus-pill, .mpplus-dd-btn, .mpplus-card-action, .mpplus-top-btn, .mpplus-mini, .mpplus-discover-filter, .mpplus-shelf-arrow { transition: background .12s, border-color .12s, color .12s, opacity .12s; }
  .mpplus-spinner { animation: mpplus-spin .7s linear infinite; }
}
@keyframes mpplus-spin { to { transform: rotate(360deg); } }
@media (forced-colors: active) { .mpplus-card, .mpplus-modal { border: 1px solid CanvasText; } .mpplus-tab.active { outline: 2px solid Highlight; } }
`;

// ============================================================ UI helpers
const h = React.createElement;
const Fragment = React.Fragment;
const createPortal = (Spicetify.ReactDOM && Spicetify.ReactDOM.createPortal) || null;

function hashHue(str) {
  let x = 0; for (let i = 0; i < str.length; i++) x = (x * 31 + str.charCodeAt(i)) >>> 0;
  return x % 360;
}

const ICONS = {
  star: "M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z",
  close: "M18 6 6 18M6 6l12 12",
  chevron: "m6 9 6 6 6-6",
  chevronLeft: "m15 18-6-6 6-6",
  chevronRight: "m9 18 6-6-6-6",
  search: "M21 21l-4.35-4.35M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z",
  check: "M20 6 9 17l-5-5",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  trash: "M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6",
  arrowUp: "m18 15-6-6-6 6",
  plus: "M12 5v14M5 12h14",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  settings: "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.55-1.11 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2",
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
  external: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3",
  refresh: "M21 12a9 9 0 1 1-3-6.7M21 3v6h-6",
  trend: "M3 17l6-6 4 4 8-8M15 7h6v6",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
};
function Icon({ name, size = 16, filled = false, sw = 2 }) {
  return h("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: filled ? "currentColor" : "none", stroke: "currentColor", strokeWidth: sw, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", focusable: "false" },
    h("path", { d: ICONS[name] }));
}

// Closes a popup on outside press or Escape.
function useOutsideClose(ref, open, onClose) {
  useEffect(() => {
    if (!open) return;
    const down = e => { if (ref.current && !ref.current.contains(e.target)) onClose(); };
    const key = e => { if (e.key === "Escape") onClose(); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
}

// ============================================================ Markdown (safe: builds React elements, never HTML)
function safeUrl(u, base) {
  u = String(u || "").trim();
  if (!u) return "";
  if (u.startsWith("#")) return u;
  if (u.startsWith("//")) u = "https:" + u;
  if (/^(https?:|mailto:)/i.test(u)) return u;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return ""; // blocks javascript:, data:, etc.
  try { return new URL(u, base).href; } catch { return ""; }
}

function mdInline(text, base, kp, refs = {}) {
  const out = [];
  const re = /`([^`]+)`|!\[([^\]]*)\]\(([^)\s]+)[^)]*\)|\[([^\]]+)\]\(([^)\s]+)[^)]*\)|\[([^\]]+)\]\[([^\]]*)\]|<(https?:\/\/[^>\s]+)>|~~([^~]+)~~|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_/g;
  let last = 0, m, n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const key = kp + "-" + n++;
    if (m[1] != null) out.push(h("code", { key }, m[1]));
    else if (m[3] != null) { const src = safeUrl(m[3], base); if (src) out.push(h("img", { key, src, alt: m[2], loading: "lazy" })); }
    else if (m[5] != null) { const href = safeUrl(m[5], base); out.push(href ? h("a", { key, href, target: href.startsWith("#") ? undefined : "_blank", rel: href.startsWith("#") ? undefined : "noopener noreferrer" }, m[4]) : m[4]); }
    else if (m[6] != null) {
      const refUrl = refs[(m[7] || m[6]).trim().toLowerCase()];
      const href = refUrl ? safeUrl(refUrl, base) : "";
      out.push(href ? h("a", { key, href, target: href.startsWith("#") ? undefined : "_blank", rel: href.startsWith("#") ? undefined : "noopener noreferrer" }, m[6]) : m[0]);
    }
    else if (m[8] != null) { const href = safeUrl(m[8], base); out.push(href ? h("a", { key, href, target: "_blank", rel: "noopener noreferrer" }, m[8]) : m[8]); }
    else if (m[9] != null) out.push(h("del", { key }, m[9]));
    else if (m[10] != null || m[11] != null) out.push(h("strong", { key }, m[10] != null ? m[10] : m[11]));
    else out.push(h("em", { key }, m[12] != null ? m[12] : m[13]));
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function renderMarkdown(md, base) {
  const rawLines = String(md || "")
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, "") // badge links
    .split("\n");
  const refs = {};
  const lines = [];
  for (const l of rawLines) {
    const rm = /^\s*\[([^\]]+)\]:\s*(\S+)/.exec(l);
    if (rm) { refs[rm[1].trim().toLowerCase()] = rm[2].replace(/^<|>$/g, ""); continue; }
    lines.push(l);
  }
  const out = [];
  let i = 0, k = 0;
  const strip = s => s.replace(/<((?:https?:\/\/)[^>\s]+)>/g, "$1").replace(/<[^>]+>/g, "");
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^\s*```/.exec(line);
    if (fence) {
      const buf = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      out.push(h("pre", { key: k++ }, h("code", null, buf.join("\n"))));
      continue;
    }
    const hd = /^(#{1,6})\s+(.*)$/.exec(line);
    if (hd) { out.push(h("h" + Math.min(hd[1].length + 2, 6), { key: k++ }, mdInline(strip(hd[2]), base, "h" + k, refs))); i++; continue; }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { out.push(h("hr", { key: k++ })); i++; continue; }
    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(h("blockquote", { key: k++ }, mdInline(strip(buf.join(" ")), base, "q" + k, refs)));
      continue;
    }
    const li = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (li) {
      const ordered = /\d/.test(li[1]);
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        const mm = /^\s*([-*+]|\d+\.)\s+(.*)$/.exec(lines[i++]);
        items.push(h("li", { key: items.length }, mdInline(strip(mm[2]), base, "l" + k + "-" + items.length, refs)));
      }
      out.push(h(ordered ? "ol" : "ul", { key: k++ }, items));
      continue;
    }
    if (/^\s*\|/.test(line)) { // tables: shown as plain preformatted rows
      const buf = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) buf.push(lines[i++]);
      out.push(h("pre", { key: k++ }, h("code", null, buf.join("\n"))));
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const buf = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(```|#{1,6}\s|>|([-*+]|\d+\.)\s|\|)/.test(lines[i])) buf.push(lines[i++]);
    const text = strip(buf.join(" ")).trim();
    if (text) out.push(h("p", { key: k++ }, mdInline(text, base, "p" + k, refs)));
  }
  return out;
}

const failedTextUrls = new Set();
async function fetchText(url) {
  if (!url || failedTextUrls.has(url)) return "";
  const failKey = "mpplus:text-fail:" + url;
  const key = "mpplus:text:" + url;
  try {
    if (sessionStorage.getItem(failKey)) { failedTextUrls.add(url); return ""; }
    const c = sessionStorage.getItem(key);
    if (c != null) return c;
  } catch {}
  try {
    const res = await fetch(url);
    if (!res.ok) {
      failedTextUrls.add(url);
      try { sessionStorage.setItem(failKey, "1"); } catch {}
      return "";
    }
    let t = await res.text();
    if (t.length > 120000) t = t.slice(0, 120000) + "\n\n...";
    try { sessionStorage.setItem(key, t); } catch {}
    return t;
  } catch {
    failedTextUrls.add(url);
    try { sessionStorage.setItem(failKey, "1"); } catch {}
    return "";
  }
}

// ============================================================ Components
function Avatar({ name, src, size = 48 }) {
  const [bad, setBad] = useState(false);
  useEffect(() => { setBad(false); }, [src]);
  const hue = hashHue(name || "");
  const img = src && !bad;
  return h("div", {
    className: "mpplus-avatar",
    style: { width: size, height: size, fontSize: size * 0.36, background: img ? "#222" : `linear-gradient(135deg, hsl(${hue},85%,68%), hsl(${(hue + 40) % 360},85%,56%))` },
  }, img ? h("img", { src, alt: "", loading: "lazy", onError: () => setBad(true) }) : initials(name || "?"));
}

function StarButton({ item }) {
  const hash = computeCardHash(item);
  const fav = isFav(hash);
  const label = fav ? "Remove from favorites" : "Add to favorites";
  return h("button", {
    type: "button", className: "mpplus-star" + (fav ? " active" : ""), title: label, "aria-label": label, "aria-pressed": fav,
    onClick: e => {
      e.stopPropagation();
      const favorited = toggleFav(hash, item.title || item.manifest?.name, item.type);
      recordFavoritePopularity(item, favorited);
    },
  }, h(Icon, { name: "star", size: 18, filled: fav }));
}

function TagPills({ tags, max, selected, onTag }) {
  const shown = tags.slice(0, max);
  const rest = tags.length - shown.length;
  return h("div", { className: "mpplus-pills" },
    shown.map(t => h("button", {
      key: t, type: "button", className: "mpplus-pill" + (selected.includes(t.toLowerCase()) ? " on" : ""), title: "Filter by " + t,
      onClick: e => { e.stopPropagation(); onTag(t); },
    }, t)),
    rest > 0 && h("span", { className: "mpplus-pill more", title: tags.slice(max).join(", ") }, "+" + rest));
}

function Authors({ authors }) {
  return authors.map((a, i) => h(Fragment, { key: i },
    i > 0 && ", ",
    a.url ? h("a", { href: a.url, target: "_blank", rel: "noopener noreferrer", onClick: e => e.stopPropagation() }, a.name) : a.name));
}

function repoPage(item) { return item.user && item.repo ? `https://github.com/${item.user}/${item.repo}` : ""; }

function TrashButton({ label, onClick }) {
  return h("button", {
    type: "button", className: "mpplus-card-action mpplus-card-trash", title: label, "aria-label": label,
    onClick: e => { e.stopPropagation(); onClick(e); },
  },
    h("svg", { viewBox: "0 0 24 24", width: 16, height: 16, fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", focusable: "false" },
      h("path", { className: "mpplus-trash-lid", d: "M3 6h18M9 6V4h6v2" }),
      h("path", { d: "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" })));
}

function Card({ item, onOpen, onTag, selectedTags, installed, isInstalling, onInstall, onRemove, onRequestRemove, management = false, activeTheme = false, updateAvailable = false, onToggleEnabled, onActivateTheme, onDeactivateTheme, onUpdate, onAppInstructions, onAppToggle, onRollback, onCollect, selectable = false, selected = false, onToggleSelect }) {
  const title = item.title || item.manifest?.name || "Unknown";
  const desc = item.subtitle || item.manifest?.description || item.description || "";
  const authors = item.authors || [];
  const tags = item.tags || [];
  const updated = item.lastUpdated || item.pushed_at;
  const open = () => onOpen(item);
  const instLabel = installed ? (item.type === "app" ? (item._mpplusAppDisabled ? `Enable ${title}` : `Disable ${title}`) : `Remove ${title}`) : (item.type === "app" ? `View install instructions for ${title}` : (isInstalling ? `Installing ${title}` : `Install ${title}`));
  const showInstallButton = !installed || item.type === "app";
  const removable = installed && item.type !== "app";
  const mpplusCount = popularityCountFor(item);
  return h("article", {
    className: "mpplus-card" + (item.archived ? " archived" : "") + (selected ? " selected" : ""), "data-hash": computeCardHash(item),
    onClick: open,
  },
    h("div", { className: "mpplus-card-top" },
      h(Avatar, { name: title, src: item.imageURL, size: 48 }),
      h("div", { className: "mpplus-card-tools" },
        selectable && h("input", {
          type: "checkbox", className: "mpplus-select-box", checked: selected,
          "aria-label": `${selected ? "Deselect" : "Select"} ${title}`,
          onChange: () => onToggleSelect && onToggleSelect(item),
          onClick: e => e.stopPropagation(),
        }),
        onCollect && h("button", {
          type: "button", className: "mpplus-card-collect", title: `Save ${title} to a collection`, "aria-label": `Save ${title} to a collection`,
          onClick: e => { e.stopPropagation(); onCollect(item); },
        }, h(Icon, { name: "folder", size: 16 })),
        h(StarButton, { item }))),
    h("h3", { className: "mpplus-card-title" },
      h("button", { type: "button", className: "mpplus-card-title-btn", onClick: e => { e.stopPropagation(); open(); } }, title)),
    authors.length > 0 && h("div", { className: "mpplus-card-by" }, "by ", h(Authors, { authors })),
    h("p", { className: "mpplus-card-desc" }, desc),
    h("div", { className: "mpplus-card-foot" },
      tags.length > 0 && h(TagPills, { tags, max: 4, selected: selectedTags, onTag }),
      management && h("div", { className: "mpplus-card-actions" },
        item.type === "theme" && h("button", { type: "button", className: "mpplus-btn mpplus-btn-small" + (activeTheme ? " primary" : ""), disabled: isInstalling || activeTheme, onClick: e => { e.stopPropagation(); onActivateTheme && onActivateTheme(item); } }, activeTheme ? "Active theme" : "Apply theme"),
        (item.type === "extension" || item.type === "snippet") && h("button", { type: "button", className: "mpplus-btn mpplus-btn-small", disabled: isInstalling, onClick: e => { e.stopPropagation(); onToggleEnabled && onToggleEnabled(item, Boolean(item._mpplusDisabled)); } }, item._mpplusDisabled ? "Enable" : "Disable"),
        item.type === "app" && h("button", { type: "button", className: "mpplus-btn mpplus-btn-small", disabled: isInstalling, onClick: e => { e.stopPropagation(); onAppToggle && onAppToggle(item, Boolean(item._mpplusAppDisabled)); } }, item._mpplusAppDisabled ? "Enable" : "Disable"),
        item.type === "app" && h("button", { type: "button", className: "mpplus-btn mpplus-btn-small", disabled: isInstalling, onClick: e => { e.stopPropagation(); onAppInstructions && onAppInstructions(item); } }, "README commands"),
        updateAvailable && (item.type === "extension" || item.type === "theme") && h("button", { type: "button", className: "mpplus-btn mpplus-btn-small primary", disabled: isInstalling, onClick: e => { e.stopPropagation(); onUpdate && onUpdate(item); } }, "Update"),
        item._mpplusCanRollback && (item.type === "extension" || item.type === "theme") && h("button", { type: "button", className: "mpplus-btn mpplus-btn-small", disabled: isInstalling, onClick: e => { e.stopPropagation(); onRollback && onRollback(item); } }, "Rollback"),
        activeTheme && h("span", { className: "mpplus-status-label" }, "Currently applied"),
        (item._mpplusDisabled || item._mpplusAppDisabled) && h("span", { className: "mpplus-status-label" }, "Disabled")),
      h("div", { className: "mpplus-card-bottom" },
        h("div", { className: "mpplus-card-meta" },
          typeof item.stars === "number" && h("span", { className: "mpplus-metric", title: "GitHub stars" }, h("strong", null, formatCount(item.stars)), " Stars"),
          mpplusCount != null && h("span", { className: "mpplus-metric mpplus-metric-community", title: "Marketplace+ favorites across the community (not GitHub stars)" }, h("strong", null, formatCount(mpplusCount)), " Marketplace+"),
          item.commitSha && h("span", { title: "Pinned to an exact Git commit" }, "Commit ", item.commitSha.slice(0, 7)),
          updated && h("span", null, relativeTime(updated)),
          updateAvailable && h("span", { className: "mpplus-update-label" }, "Repository updated"),
          item.archived && h("span", { className: "mpplus-archived" }, "Archived")),
        removable
          ? h(TrashButton, {
              label: `Remove ${title}`,
              onClick: e => {
                if (e.ctrlKey || e.metaKey) onRemove(item);
                else if (onRequestRemove) onRequestRemove(item);
                else onRemove(item);
              },
            })
          : showInstallButton && h("button", {
              type: "button",
              className: "mpplus-card-action" + (installed ? " installed" : ""),
              title: instLabel,
              "aria-label": instLabel,
              disabled: isInstalling,
              onClick: e => { e.stopPropagation();
                if (installed && item.type === "app" && item._mpplusAppDisabled) onAppToggle && onAppToggle(item, true);
                else if (installed) onRemove(item);
                else onInstall(item);
              },
            }, h(Icon, { name: installed && !(item.type === "app" && item._mpplusAppDisabled) ? "trash" : (installed ? "check" : "download"), size: 16 })))));
}

function SortDropdown({ sort, setSort }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useOutsideClose(ref, open, () => setOpen(false));
  const cur = SORT_OPTIONS.find(o => o.id === sort) || SORT_OPTIONS[0];
  const label = o => o.id === "favorites"
    ? [h("span", { key: "s", className: "gold" }, "\u2605 "), "Favorites first"]
    : o.id === "mpplus-favs"
      ? [h("span", { key: "l" }, o.label), h("span", { key: "n", className: "mpplus-new-badge" }, "New")]
      : o.label;
  return h("div", { className: "mpplus-dd", ref },
    h("button", { type: "button", className: "mpplus-dd-btn", "aria-haspopup": "listbox", "aria-expanded": open, onClick: () => setOpen(o => !o) }, label(cur), h(Icon, { name: "chevron", size: 14 })),
    open && h("div", { className: "mpplus-dd-menu right", role: "listbox" },
      SORT_OPTIONS.map(o => h("button", {
        key: o.id, type: "button", role: "option", "aria-selected": o.id === sort, className: "mpplus-dd-item" + (o.id === sort ? " sel" : ""),
        onClick: () => { setSort(o.id); setOpen(false); },
      }, h("span", null, label(o)), o.id === sort && h("span", { className: "tick" }, h(Icon, { name: "check", size: 16 }))))));
}

function TagsMenu({ tagCounts, selected, onToggle, mode, setMode, onClear, activeTab }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef(null);
  useOutsideClose(ref, open, () => setOpen(false));
  useEffect(() => { setQ(""); setOpen(false); }, [activeTab]);
  const list = tagCounts.filter(t => t.label.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  return h("div", { className: "mpplus-dd", ref },
    h("button", { type: "button", className: "mpplus-dd-btn" + (selected.length ? " on" : ""), "aria-expanded": open, onClick: () => setOpen(o => !o) },
      "Tags", selected.length > 0 && h("span", { className: "mpplus-badge" }, selected.length), h(Icon, { name: "chevron", size: 14 })),
    open && h("div", { className: "mpplus-dd-menu left wide" },
      h("input", { className: "mpplus-pop-search", placeholder: "Find a tag", value: q, autoFocus: true, onChange: e => setQ(e.target.value) }),
      h("div", { className: "mpplus-mode" }, "Match",
        h("button", { type: "button", className: mode === "AND" ? "on" : "", onClick: () => setMode("AND") }, "all selected"),
        h("button", { type: "button", className: mode === "OR" ? "on" : "", onClick: () => setMode("OR") }, "any selected")),
      h("div", { className: "mpplus-pop-list" },
        list.length ? list.map(t => h("button", {
          key: t.key, type: "button", className: "mpplus-dd-item" + (selected.includes(t.key) ? " sel" : ""), onClick: () => onToggle(t.key),
        }, h("span", { className: "mpplus-pop-name" }, t.label), h("span", { className: "mpplus-pop-n" }, t.n), selected.includes(t.key) && h("span", { className: "tick" }, h(Icon, { name: "check", size: 16 }))))
          : h("p", { className: "mpplus-muted", style: { padding: 8 } }, "No tags")),
      selected.length > 0 && h("button", { type: "button", className: "mpplus-link-btn", onClick: onClear }, "Clear tags")));
}

function Readme({ item }) {
  const [state, setState] = useState({ loading: true, text: "", base: "", error: "" });
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let dead = false;
    setState({ loading: true, text: "", base: "", error: "" });
    const urls = [item.readmeURL, ...(item.user && item.repo && item.branch ? [`${RAW_GH}/${item.user}/${item.repo}/${item.branch}/README.md`, `${RAW_GH}/${item.user}/${item.repo}/${item.branch}/readme.md`] : [])].filter((u, i, a) => u && a.indexOf(u) === i);
    (async () => {
      for (const u of urls) {
        try { const t = await fetchText(u); if (t) { if (!dead) setState({ loading: false, text: t, base: u, error: "" }); return; } } catch {}
      }
      if (!dead) setState({ loading: false, text: "", base: "", error: "No README found." });
    })();
    return () => { dead = true; };
  }, [item.id]);
  if (!item.readmeURL && !(item.user && item.repo)) return null;
  return h("section", { className: "mpplus-readme" },
    h("div", { className: "mpplus-readme-head" }, h("h3", null, "README"),
      h("button", { type: "button", className: "mpplus-link-btn", onClick: () => setExpanded(v => !v), "aria-expanded": expanded }, expanded ? "Collapse" : "Expand")),
    h("div", { className: "mpplus-readme-box mpplus-md" + (expanded ? " expanded" : "") },
      state.loading ? h("p", { className: "mpplus-muted" }, "Loading README...")
        : state.error ? h("p", { className: "mpplus-muted" }, state.error)
        : renderMarkdown(state.text, state.base)));
}

function platformsInLabel(label) {
  const value = String(label || "").toLowerCase();
  const platforms = [];
  if (/\b(windows?|win32|powershell|pwsh)\b/.test(value)) platforms.push("windows");
  if (/\b(mac(?:os)?|mac\s*os|osx|darwin)\b/.test(value)) platforms.push("macos");
  if (/\b(linux|unix)\b/.test(value)) platforms.push("linux");
  return [...new Set(platforms)];
}

function platformsInFenceLanguage(language) {
  const value = String(language || "").toLowerCase();
  if (/^(powershell|pwsh|ps1)(\b|$)/.test(value)) return ["windows"];
  if (/^(bash|sh|shell|zsh|fish)(\b|$)/.test(value)) return ["macos", "linux"];
  return [];
}

function looksLikeInstallCommand(command) {
  const value = String(command || "").trim();
  if (!value || value.length > 12000) return false;
  return /\b(iwr|irm|invoke-webrequest|invoke-restmethod|invoke-expression|iex|curl|wget|bash|sh|pwsh|powershell|spicetify|git\s+clone)\b|\.(?:ps1|sh)(?:\b|\s)/i.test(value);
}

function extractCustomAppFolderHints(readme) {
  const hints = new Set();
  const text = String(readme || "");
  const patterns = [
    /spicetify\s+config\s+custom_apps\s+["']?([a-z0-9._-]+)/gi,
    /CustomApps[\\/]+([a-z0-9._-]+)/gi,
    /custom-app[\\/]+([a-z0-9._-]+)/gi,
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(text))) {
      const value = String(match[1] || "").replace(/["'`,.;:)\]]+$/g, "").replace(/-+$/, "").trim();
      if (value && value.length <= 80 && !["folder", "name", "path"].includes(value.toLowerCase())) hints.add(value);
    }
  }
  return [...hints];
}

function extractInstallCommands(readme) {
  const result = { windows: "", macos: "", linux: "" };
  const lines = String(readme || "").replace(/\r\n?/g, "\n").split("\n");
  const stack = [];
  let boldPlatforms = [];
  for (let i = 0; i < lines.length; i++) {
    const heading = /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(lines[i]);
    if (heading) {
      const level = heading[1].length;
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      const inherited = stack.length ? stack[stack.length - 1].platforms : [];
      const direct = platformsInLabel(heading[2]);
      stack.push({ level, platforms: direct.length ? direct : inherited });
      boldPlatforms = [];
      continue;
    }

    const boldLabel = /^\s*(?:\*\*|__)(.+?)(?:\*\*|__)\s*:?\s*$/.exec(lines[i]);
    if (boldLabel) {
      const detected = platformsInLabel(boldLabel[1]);
      if (detected.length) boldPlatforms = detected;
      continue;
    }

    const fence = /^\s*```([^`]*)\s*$/.exec(lines[i]);
    if (!fence) continue;
    const codeLines = [];
    i++;
    while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) codeLines.push(lines[i++]);
    const command = codeLines.join("\n").trim();
    if (!looksLikeInstallCommand(command)) continue;

    const sectionPlatforms = stack.length ? stack[stack.length - 1].platforms : [];
    const contextPlatforms = sectionPlatforms.length ? sectionPlatforms : boldPlatforms;
    const platforms = contextPlatforms.length ? contextPlatforms : platformsInFenceLanguage(fence[1]);
    for (const platform of platforms) {
      if (!result[platform]) result[platform] = command;
    }
  }
  return result;
}

async function loadAppInstallCommands(item) {
  const urls = [
    item.readmeURL,
    item.user && item.repo && item.branch ? `${RAW_GH}/${item.user}/${item.repo}/${item.branch}/README.md` : "",
    item.user && item.repo && item.branch ? `${RAW_GH}/${item.user}/${item.repo}/${item.branch}/readme.md` : "",
  ].filter((url, index, all) => url && all.indexOf(url) === index);
  let appFolderAliases = [];
  let readmeURL = "";
  for (const url of urls) {
    const readme = await fetchText(url);
    if (!readme) continue;
    readmeURL = url;
    const commands = extractInstallCommands(readme);
    appFolderAliases = [...new Set([...appFolderAliases, ...extractCustomAppFolderHints(readme)])];
    if (commands.windows || commands.macos || commands.linux) return { commands, readmeURL: url, appFolderAliases };
  }
  return { commands: { windows: "", macos: "", linux: "" }, readmeURL, appFolderAliases };
}

function AppInstallerModal({ item, onClose }) {
  const title = item.title || item.manifest?.name || item.repo || "Custom app";
  const removing = item._mpplusAction === "remove";
  const enabling = item._mpplusAction === "enable";
  const changingEnabledState = removing || enabling;
  const reviewing = item._mpplusAction === "instructions";
  const [instructions, setInstructions] = useState({ loading: !removing, commands: { windows: "", macos: "", linux: "" }, readmeURL: "" });
  const [copiedPlatform, setCopiedPlatform] = useState("");
  const osName = String(Spicetify.Platform?.PlatformData?.os_name || "").toLowerCase();
  const preferred = osName.includes("win") ? "windows" : (osName.includes("mac") || osName.includes("darwin") ? "macos" : osName.includes("linux") ? "linux" : "windows");

  useEffect(() => {
    if (changingEnabledState) return;
    let cancelled = false;
    setInstructions({ loading: true, commands: { windows: "", macos: "", linux: "" }, readmeURL: "" });
    loadAppInstallCommands(item).then(async result => {
      if (result.appFolderAliases?.length) {
        try { await rememberPreparedApp({ ...item, appFolderAliases: result.appFolderAliases }); }
        catch (error) { console.warn("[Marketplace+] could not save app folder aliases", error); }
      }
      if (!cancelled) setInstructions({ loading: false, ...result });
    }).catch(error => {
      console.warn("[Marketplace+] could not read app install instructions", error);
      if (!cancelled) setInstructions({ loading: false, commands: { windows: "", macos: "", linux: "" }, readmeURL: "" });
    });
    return () => { cancelled = true; };
  }, [item.id, item.readmeURL, item.branch, changingEnabledState]);

  const copy = async (value, platform) => {
    try {
      if (Spicetify.Platform?.ClipboardAPI?.copy) await Spicetify.Platform.ClipboardAPI.copy(value);
      else await navigator.clipboard.writeText(value);
      setCopiedPlatform(platform);
      Spicetify.showNotification("Command copied", false, 2000);
    } catch (error) {
      Spicetify.showNotification("Could not copy command: " + (error?.message || "Unknown error"), true, 3000);
    }
  };

  const folder = String(item._mpplusInstalledFolder || item._mpplusAppSlug || installerSlug(item)).trim();
  const appToggleCommands = {
    windows: `spicetify config custom_apps ${powershellQuote(folder + (enabling ? "" : "-"))}; if ($LASTEXITCODE -ne 0) { throw "Spicetify config failed" }; spicetify apply`,
    macos: `spicetify config custom_apps ${shellQuote(folder + (enabling ? "" : "-"))} && spicetify apply`,
    linux: `spicetify config custom_apps ${shellQuote(folder + (enabling ? "" : "-"))} && spicetify apply`,
  };
  const commandBlocks = [];
  if (instructions.commands.windows) commandBlocks.push({ id: "windows", label: "Windows — PowerShell", command: instructions.commands.windows });
  const unixSame = instructions.commands.macos && instructions.commands.linux && instructions.commands.macos === instructions.commands.linux;
  if (unixSame) commandBlocks.push({ id: "macos", label: "macOS / Linux — Terminal", command: instructions.commands.macos });
  else {
    if (instructions.commands.macos) commandBlocks.push({ id: "macos", label: "macOS — Terminal", command: instructions.commands.macos });
    if (instructions.commands.linux) commandBlocks.push({ id: "linux", label: "Linux — Terminal", command: instructions.commands.linux });
  }
  commandBlocks.sort((a, b) => (a.id === preferred ? -1 : b.id === preferred ? 1 : ["windows", "macos", "linux"].indexOf(a.id) - ["windows", "macos", "linux"].indexOf(b.id)));

  const node = h("div", { className: "mpplus-overlay", onMouseDown: e => { if (e.target === e.currentTarget) onClose(); } },
    h("div", { className: "mpplus-modal mpplus-app-install-instructions", role: "dialog", "aria-modal": "true", "aria-labelledby": "mpplus-app-install-title" },
      h("div", { className: "mpplus-modal-head" },
        h(Avatar, { name: title, src: item.imageURL, size: 56 }),
        h("div", { className: "mpplus-modal-titles" }, h("h2", { id: "mpplus-app-install-title" }, removing ? "Disable " : enabling ? "Enable " : reviewing ? "README commands — " : "Install ", title), h("div", { className: "mpplus-card-by" }, `${item.user}/${item.repo}`)),
        h("button", { type: "button", className: "mpplus-iconbtn", onClick: onClose, "aria-label": "Close" }, h(Icon, { name: "close", size: 18 }))),
      h("div", { className: "mpplus-modal-body" },
        changingEnabledState
          ? h("div", { className: "mpplus-app-install-note" },
              h("strong", null, enabling ? "Enable custom app" : "Disable custom app"),
              h("p", null, enabling
                ? "Run the Spicetify CLI command below to add this app back to the enabled custom-app list, then restart Spotify. Its existing files in CustomApps are reused."
                : "Run the Spicetify CLI command below to disable this app, then restart Spotify. This removes it from the enabled app list but leaves its files in CustomApps."),
              h("pre", { className: "mpplus-install-command" }, h("code", null, appToggleCommands[preferred] || appToggleCommands.windows)),
              h("button", { type: "button", className: "mpplus-btn primary", onClick: () => copy(appToggleCommands[preferred] || appToggleCommands.windows, enabling ? "enable" : "remove") }, enabling ? "Copy enable command" : "Copy disable command"))
          : instructions.loading
            ? h("div", { className: "mpplus-loading-row" }, h("span", { className: "mpplus-spinner" }), "Checking the repository README for install commands…")
            : commandBlocks.length
              ? h(Fragment, null,
                  h("p", { className: "mpplus-modal-desc" }, reviewing
                    ? "These commands come from the project's README. Check the repository for update guidance before rerunning an install command; Marketplace+ does not assume every installer is also a safe updater."
                    : "Run the installation command published by the app's author. Marketplace+ displays the repository's own instructions without generating or modifying an installer."),
                  commandBlocks.map(block => h("section", { className: "mpplus-app-install-command", key: block.id },
                    h("div", { className: "mpplus-app-install-command-head" }, h("h3", null, block.label),
                      h("button", { type: "button", className: "mpplus-btn primary", onClick: () => copy(block.command, block.id) }, copiedPlatform === block.id ? "Copied" : "Copy command")),
                    h("pre", { className: "mpplus-install-command" }, h("code", null, block.command)),
                    h("p", { className: "mpplus-muted" }, "Open the matching terminal, paste the command, and run it."))),
                  h("p", { className: "mpplus-muted" }, "Only run commands from projects you trust. Review the command and repository before executing it."))
              : h("div", { className: "mpplus-app-install-note" },
                  h("strong", null, instructions.readmeURL ? "No install command found" : "README unavailable"),
                  h("p", null, instructions.readmeURL
                    ? "This repository README does not contain a recognizable Windows PowerShell, macOS, or Linux installation command. Marketplace+ will not generate a substitute installer. Open the project's GitHub page for its current installation instructions."
                    : "Marketplace+ could not retrieve a README with installation instructions. Open the project's GitHub page to find its current installation method."),
                  h("a", { className: "mpplus-btn primary", href: repoPage(item), target: "_blank", rel: "noopener noreferrer" }, "Open GitHub repository")),
        h("div", { className: "mpplus-modal-actions" },
          h("button", { type: "button", className: "mpplus-btn", onClick: onClose }, "Done"),
          h("a", { className: "mpplus-btn", href: repoPage(item), target: "_blank", rel: "noopener noreferrer" }, "View on GitHub")))));
  return createPortal ? createPortal(node, document.body) : node;
}

function DetailModal({ item, onClose, onInstall, onRemove, onTag, onSchemeChange, onToggleEnabled, onActivateTheme, onDeactivateTheme, onAppInstructions, onAppToggle, onRollback, installedRecord, isActiveTheme, installed, isInstalling, selectedTags, onCollect }) {
  const ref = useRef(null);
  const [previewErr, setPreviewErr] = useState(false);
  useEffect(() => { setPreviewErr(false); }, [item.id, item.imageURL]);
  useEffect(() => {
    const prev = document.activeElement;
    if (ref.current) ref.current.focus({ preventScroll: true });
    const key = e => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
      if (e.key !== "Tab" || !ref.current) return;
      const f = Array.prototype.slice.call(ref.current.querySelectorAll('a[href],button:not([disabled]),input,[tabindex]:not([tabindex="-1"])'));
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      if (prev && prev.focus) prev.focus({ preventScroll: true });
    };
  }, []);
  const title = item.title || item.manifest?.name || "Unknown";
  const tags = item.tags || [];
  const page = repoPage(item);
  const isSnippet = item.type === "snippet";
  const isApp = item.type === "app";
  const isTheme = item.type === "theme" || Boolean(item.manifest?.usercss);
  const snapshotOnly = Boolean(item._mpplusSnapshot);
  const schemeNames = installedRecord?.schemes && typeof installedRecord.schemes === "object" ? Object.keys(installedRecord.schemes) : [];
  const selectedScheme = installedRecord?.activeScheme || schemeNames[0] || "";
  const isItemDisabled = Boolean(installedRecord?._mpplusDisabled ?? item._mpplusDisabled);
  const previewSrc = item.preview || item.imageURL;
  const metadata = repoMetadata(item);
  const node = h("div", { className: "mpplus-overlay", onMouseDown: e => { if (e.target === e.currentTarget) onClose(); }, onWheel: e => e.stopPropagation() },
    h("div", { className: "mpplus-modal", ref, tabIndex: -1, role: "dialog", "aria-modal": "true", "aria-labelledby": "mpplus-modal-title" },
      h("div", { className: "mpplus-modal-head" },
        h(Avatar, { name: title, src: item.imageURL, size: 64 }),
        h("div", { className: "mpplus-modal-titles" },
          h("h2", { id: "mpplus-modal-title" }, page ? h("a", { href: page, target: "_blank", rel: "noopener noreferrer" }, title) : title),
          (item.authors || []).length > 0 && h("div", { className: "mpplus-card-by" }, "by ", h(Authors, { authors: item.authors }))),
        h("div", { className: "mpplus-modal-tools" },
          onCollect && h("button", { type: "button", className: "mpplus-iconbtn", title: "Save to collection", "aria-label": `Save ${title} to a collection`, onClick: () => onCollect(item) }, h(Icon, { name: "folder", size: 18 })),
          h(StarButton, { item }),
          h("button", { type: "button", className: "mpplus-iconbtn", onClick: onClose, "aria-label": "Close", title: "Close" }, h(Icon, { name: "close", size: 18 })))),
      h("div", { className: "mpplus-modal-body" },
        previewSrc && !previewErr && h("img", { className: "mpplus-modal-preview", src: previewSrc, alt: title + " preview", onError: () => setPreviewErr(true) }),
        h("p", { className: "mpplus-modal-desc" }, item.subtitle || item.manifest?.description || item.description || ""),
        tags.length > 0 && h(TagPills, { tags, max: 50, selected: selectedTags, onTag }),
        metadata.length > 0 && h("div", { className: "mpplus-metadata" }, metadata.map(row =>
          h("div", { key: row.label, className: "mpplus-metadata-item", title: row.title || undefined },
            h("span", { className: "mpplus-metadata-label" }, row.label),
            h("span", { className: "mpplus-metadata-value" }, row.value)))),
        h("div", { className: "mpplus-card-meta" },
          item.commitSha && h("span", { title: "Pinned to an exact Git commit" }, "Commit ", item.commitSha.slice(0, 7)),
          item.archived && h("span", { className: "mpplus-archived" }, "Archived")),
        isApp && h("div", { className: "mpplus-app-install-note" },
          h("strong", null, "Custom app installation"),
          h("p", null, "Marketplace+ checks the project README for the author's platform-specific install command. You can copy and run that command yourself; when no command is published, Marketplace+ links directly to the GitHub repository.")),
        installed && isTheme && schemeNames.length > 0 && h("div", { className: "mpplus-scheme-control" },
          h("label", { htmlFor: "mpplus-theme-scheme" }, "Color scheme"),
          h("select", {
            id: "mpplus-theme-scheme",
            value: selectedScheme,
            disabled: isInstalling,
            onChange: e => onSchemeChange && onSchemeChange(item, e.target.value).catch(error => {
              console.error("[Marketplace+] color scheme change failed", error);
              Spicetify.showNotification("Could not change color scheme: " + (error?.message || "Unknown error"), true, 4000);
            }),
          }, schemeNames.map(name => h("option", { key: name, value: name }, name))),
          h("p", { className: "mpplus-muted" }, "Applies the selected color.ini palette immediately.")),
        h("div", { className: "mpplus-modal-actions" },
          installed && isTheme && h("button", { type: "button", className: "mpplus-btn primary", disabled: isInstalling || isActiveTheme, onClick: () => onActivateTheme && onActivateTheme(item) }, isActiveTheme ? "Currently active" : "Apply theme"),
          installed && isActiveTheme && isTheme && h("button", { type: "button", className: "mpplus-btn", disabled: isInstalling, onClick: onDeactivateTheme }, "Deactivate theme"),
          installed && isApp && h("button", { type: "button", className: "mpplus-btn primary", onClick: () => onAppToggle && onAppToggle(item, Boolean(item._mpplusAppDisabled)) }, item._mpplusAppDisabled ? "Enable app" : "Disable app"),
          installed && isApp && h("button", { type: "button", className: "mpplus-btn", onClick: () => onAppInstructions && onAppInstructions(item) }, "README commands"),
          installed && installedRecord?._mpplusCanRollback && (item.type === "extension" || item.type === "theme") && h("button", { type: "button", className: "mpplus-btn", disabled: isInstalling, onClick: () => onRollback && onRollback({ ...item, _installedKey: installedRecord._installedKey || item._installedKey, _mpplusDisabled: isItemDisabled }) }, "Rollback previous version"),
          installed && (item.type === "extension" || item.type === "snippet") && h("button", { type: "button", className: "mpplus-btn", disabled: isInstalling, onClick: () => onToggleEnabled && onToggleEnabled({ ...item, _installedKey: installedRecord?._installedKey || item._installedKey, _mpplusDisabled: isItemDisabled }, isItemDisabled) }, isItemDisabled ? "Enable" : "Disable"),
          installed
            ? (!isApp && h("button", { type: "button", className: "mpplus-btn", onClick: onRemove, disabled: isInstalling }, "Uninstall"))
            : snapshotOnly
              ? h("span", { className: "mpplus-status-label" }, "Open this saved item from its repository to install it.")
              : h("button", { type: "button", className: "mpplus-btn primary", onClick: onInstall, disabled: isInstalling }, isInstalling ? "Preparing..." : (isApp ? "View install instructions" : "Install")),
          page && h("a", { className: "mpplus-btn", href: page, target: "_blank", rel: "noopener noreferrer" }, "Open on GitHub")),
        isSnippet && item.code && h("section", { className: "mpplus-readme" }, h("div", { className: "mpplus-readme-head" }, h("h3", null, "CSS")), h("div", { className: "mpplus-readme-box mpplus-md" }, h("pre", null, h("code", null, String(item.code))))),
        !isSnippet && h(Readme, { item }))));
  return createPortal ? createPortal(node, document.body) : node;
}

function Grid({ items, loadMore, hasMore, loading, auto, onOpen, onTag, selectedTags, installedKeys, installedItems = [], installingKey, onInstall, onRemove, onRequestRemove, management = false, activeThemeKey = "", updateStatus = {}, onToggleEnabled, onActivateTheme, onUpdate, onAppInstructions, onAppToggle, onRollback, onCollect, selectable = false, selectedKeys = new Set(), onToggleSelect }) {
  const sentinelRef = useRef(null);
  // Auto-load as the end comes into view, but only while no filter is active;
  // with a filter the Load more button is used so a narrow search never
  // pulls every page from GitHub.
  useEffect(() => {
    if (!auto || !hasMore || loading) return;
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) { loadMore(); break; }
    }, { rootMargin: "400px" });
    obs.observe(el);
    return () => obs.disconnect();
  }, [auto, hasMore, loading, items.length]);
  return h(Fragment, null,
    h("div", { className: "mpplus-grid" },
      items.map(item => {
        const installedRecord = installedItems.find(record => installedItemMatches(record, item));
        const cardItem = installedRecord ? {
          ...item,
          _installedKey: installedRecord._installedKey,
          _mpplusDisabled: installedRecord._mpplusDisabled,
          _mpplusCanRollback: installedRecord._mpplusCanRollback,
          _mpplusAppDisabled: installedRecord._mpplusAppDisabled,
          _mpplusInstalledFolder: installedRecord._mpplusInstalledFolder,
          commitSha: installedRecord.commitSha || item.commitSha,
        } : item;
        const key = installedKey(cardItem);
        return h(Card, {
          key: item.id || item._installedKey || item.html_url || computeCardHash(item),
          item: cardItem, onOpen: () => onOpen(cardItem), onTag, selectedTags,
          installed: installedKeys.has(key),
          isInstalling: installingKey === key,
          management,
          activeTheme: item.type === "theme" && activeThemeKey === key,
          updateAvailable: Boolean(updateStatus[updateStatusKey(cardItem)]?.available),
          onToggleEnabled, onActivateTheme, onUpdate, onAppInstructions, onAppToggle, onRollback,
          onInstall, onRemove, onRequestRemove, onCollect,
          selectable,
          selected: selectedKeys.has(key),
          onToggleSelect: onToggleSelect ? () => onToggleSelect(cardItem) : undefined,
        });
      })),
    h("div", { ref: sentinelRef, style: { height: 1 } }));
}

// ============================================================ Main App Component
const NOUNS = {
  extensions: ["extension", "extensions"],
  themes: ["theme", "themes"],
  snippets: ["snippet", "snippets"],
  apps: ["app", "apps"],
  installed: ["installed item", "installed items"],
  discover: ["recommendation", "recommendations"],
};

const INSTALLED_GROUPS = [
  { type: "theme", label: "Themes" },
  { type: "snippet", label: "Snippets" },
  { type: "extension", label: "Extensions" },
  { type: "app", label: "Apps" },
];
function groupInstalled(items) {
  const buckets = new Map(INSTALLED_GROUPS.map(g => [g.type, []]));
  for (const it of items) {
    const t = it.type || it.manifest?.type || "extension";
    (buckets.get(t) || buckets.get("extension")).push(it);
  }
  return INSTALLED_GROUPS.map(g => ({ ...g, items: buckets.get(g.type) })).filter(g => g.items.length);
}

async function mapWithConcurrency(list, limit, fn) {
  const results = new Array(list.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (idx < list.length) {
      const i = idx++;
      results[i] = await fn(list[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

// Nearest vertical scroll container, used to pin the compact header to the
// top of the CustomApp viewport rather than over Spotify's global top bar.
function scrollParentOf(node) {
  if (!node || typeof window === "undefined" || typeof window.getComputedStyle !== "function") return null;
  let el = node.parentElement;
  while (el && el !== document.body && el !== document.documentElement) {
    const style = window.getComputedStyle(el);
    if (/(auto|scroll|overlay)/.test(style.overflowY) && el.scrollHeight > el.clientHeight) return el;
    el = el.parentElement;
  }
  return null;
}

// ============================================================ Collection picker
function CollectionPicker({ item, collections, onClose, onChanged }) {
  const snapshot = stableItemSnapshot(item);
  const [list, setList] = useState(collections || []);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef(null);
  useEffect(() => { setList(collections || []); }, [collections]);
  useEffect(() => {
    const prev = document.activeElement;
    if (ref.current) ref.current.focus({ preventScroll: true });
    const key = e => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("keydown", key, true); if (prev && prev.focus) prev.focus({ preventScroll: true }); };
  }, []);
  const belongs = collection => (collection.items || []).some(entry => entry.id === snapshot.id);
  const refresh = async () => {
    try { const next = await loadCollections(); setList(next); onChanged && onChanged(next); return next; }
    catch { return list; }
  };
  const toggle = async collection => {
    if (busy || !snapshot.id || item?._collectionCreateOnly) return;
    setBusy(true); setError("");
    try {
      if (belongs(collection)) await removeCollectionItems(collection.id, [snapshot.id]);
      else await setCollectionItems(collection.id, [{ ...snapshot, addedAt: Date.now() }]);
      await refresh();
    } catch (e) { setError(e?.message || "Could not update the collection."); }
    finally { setBusy(false); }
  };
  const create = async () => {
    const clean = name.trim();
    if (!clean || busy) return;
    setBusy(true); setError("");
    try {
      const collection = await createCollection(clean);
      if (!item?._collectionCreateOnly && snapshot.id) await setCollectionItems(collection.id, [{ ...snapshot, addedAt: Date.now() }]);
      setName("");
      await refresh();
    } catch (e) { setError(e?.message || "Could not create the collection."); }
    finally { setBusy(false); }
  };
  const node = h("div", { className: "mpplus-overlay", onMouseDown: e => { if (e.target === e.currentTarget) onClose(); } },
    h("div", { className: "mpplus-modal mpplus-picker", ref, tabIndex: -1, role: "dialog", "aria-modal": "true", "aria-labelledby": "mpplus-collection-title" },
      h("div", { className: "mpplus-modal-head" },
        h("div", { className: "mpplus-modal-titles" },
          h("h2", { id: "mpplus-collection-title" }, item?._collectionCreateOnly ? "New collection" : "Save to collection"),
          h("p", { className: "mpplus-muted" }, item?._collectionCreateOnly ? "Give the collection a name." : (snapshot.title || "This item"))),
        h("button", { type: "button", className: "mpplus-iconbtn", onClick: onClose, "aria-label": "Close", title: "Close" }, h(Icon, { name: "close", size: 18 }))),
      h("div", { className: "mpplus-modal-body" },
        list.length ? h("div", { className: "mpplus-collection-pick-list" }, list.map(collection =>
          h("button", {
            key: collection.id, type: "button", className: "mpplus-collection-pick" + (belongs(collection) ? " on" : ""),
            disabled: busy, onClick: () => toggle(collection),
          },
            h("span", { className: "mpplus-collection-check", "aria-hidden": "true" }, belongs(collection) ? h(Icon, { name: "check", size: 14 }) : null),
            h("span", { className: "mpplus-collection-pick-name" }, collection.name),
            h("span", { className: "mpplus-collection-count" }, (collection.items || []).length))))
          : h("p", { className: "mpplus-muted" }, "No collections yet. Create one below."),
        h("div", { className: "mpplus-collection-create" },
          h("input", { className: "mpplus-pop-search", placeholder: "New collection name", value: name, maxLength: 80, onChange: e => setName(e.target.value), onKeyDown: e => { if (e.key === "Enter") create(); } }),
          h("button", { type: "button", className: "mpplus-btn primary", disabled: busy || !name.trim(), onClick: create }, h(Icon, { name: "plus", size: 16 }), "Create")),
        error && h("p", { className: "mpplus-error" }, error),
        h("div", { className: "mpplus-modal-actions" }, h("button", { type: "button", className: "mpplus-btn", onClick: onClose }, "Done")))));
  return createPortal ? createPortal(node, document.body) : node;
}

// ============================================================ Discover
const DISCOVER_TYPE_FILTERS = [
  { id: "all", label: "All" },
  { id: "extension", label: "Extensions" },
  { id: "theme", label: "Themes" },
  { id: "app", label: "Apps" },
  { id: "snippet", label: "Snippets" },
];

function Shelf({ title, badge, badgeTitle, items, onOpen, renderMeta, isInstalled, empty, limit = 12 }) {
  const rowRef = useRef(null);
  const [nav, setNav] = useState({ left: false, right: false });
  const updateNav = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    const max = Math.max(0, row.scrollWidth - row.clientWidth);
    const left = row.scrollLeft > 1;
    const right = max > 1 && row.scrollLeft < max - 1;
    setNav(prev => prev.left === left && prev.right === right ? prev : { left, right });
  }, []);
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    updateNav();
    row.addEventListener("scroll", updateNav, { passive: true });
    let observer = null;
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(updateNav);
      observer.observe(row);
    }
    window.addEventListener("resize", updateNav);
    return () => {
      row.removeEventListener("scroll", updateNav);
      if (observer) observer.disconnect();
      window.removeEventListener("resize", updateNav);
    };
  }, [items.length, updateNav]);
  if (!items.length && !empty) return null;
  const scrollByDir = dir => {
    const row = rowRef.current;
    if (!row) return;
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const amount = Math.max(248, Math.round(row.clientWidth * 0.75)) * dir;
    if (typeof row.scrollBy === "function") row.scrollBy({ left: amount, behavior: reduced ? "auto" : "smooth" });
    else row.scrollLeft += amount;
  };
  return h("section", { className: "mpplus-shelf" },
    h("div", { className: "mpplus-shelf-head" },
      h("div", { className: "mpplus-shelf-heading" },
        h("h2", { className: "mpplus-shelf-title" }, title),
        badge && h("span", { className: "mpplus-shelf-badge", title: badgeTitle || undefined }, badge)),
      items.length > 0 && h("div", { className: "mpplus-shelf-nav" },
        h("button", {
          type: "button", className: "mpplus-shelf-arrow", title: "Scroll left", "aria-label": `Scroll ${title} left`,
          disabled: !nav.left, onClick: () => scrollByDir(-1),
        }, h(Icon, { name: "chevronLeft", size: 16 })),
        h("button", {
          type: "button", className: "mpplus-shelf-arrow", title: "Scroll right", "aria-label": `Scroll ${title} right`,
          disabled: !nav.right, onClick: () => scrollByDir(1),
        }, h(Icon, { name: "chevronRight", size: 16 })))),
    items.length
      ? h("div", { className: "mpplus-shelf-row", ref: rowRef }, items.slice(0, limit).map(item => {
          const meta = renderMeta ? renderMeta(item) : `\u2605 ${formatCount(item.stars || 0)}`;
          const metaText = typeof meta === "string" ? meta : meta.text;
          const metaClass = typeof meta === "string" ? "" : (meta.className || "");
          const titleText = item.title || item.manifest?.name || "Unknown";
          const authorText = (item.authors || []).map(a => typeof a === "string" ? a : (a && (a.name || a.login))).filter(Boolean).slice(0, 2).join(", ") || item.user || "";
          const installed = isInstalled ? isInstalled(item) : false;
          return h("button", { key: stableItemId(item) || item.id, type: "button", className: "mpplus-mini", onClick: () => onOpen(item) },
            h("span", { className: "mpplus-mini-top" },
              h(Avatar, { name: titleText, src: item.imageURL, size: 56 }),
              installed && h("span", { className: "mpplus-mini-installed" }, "Installed")),
            h("span", { className: "mpplus-mini-title", title: titleText }, titleText),
            h("span", { className: "mpplus-mini-foot" },
              h("span", { className: "mpplus-mini-by" }, authorText),
              h("span", { className: "mpplus-mini-meta" + metaClass, title: typeof meta === "string" ? undefined : meta.title }, metaText)));
        }))
      : h("p", { className: "mpplus-muted mpplus-shelf-empty" }, empty));
}

function DiscoverView({
  catalog, snapshots, collections, recentlyViewed, searchHistory, loading, onLoad, onOpen, onOpenSaved,
  onRunSearch, onRemoveRecent, onClearRecent, onRemoveSearch, onClearSearch, onDeleteCollection,
  onRemoveFromCollection, onOpenCollection, onOpenPicker, installedKeys, installedItems = [],
  snippets = [], typeFilter: controlledTypeFilter, onTypeFilterChange,
}) {
  const [localTypeFilter, setLocalTypeFilter] = useState("all");
  const typeFilter = controlledTypeFilter === undefined ? localTypeFilter : controlledTypeFilter;
  const setTypeFilter = typeof onTypeFilterChange === "function" ? onTypeFilterChange : setLocalTypeFilter;
  const items = useMemo(() => {
    const byId = new Map();
    for (const item of [...(catalog || []), ...(snippets || [])]) {
      const id = stableItemId(item);
      if (id && !byId.has(id)) byId.set(id, item);
    }
    return [...byId.values()].filter(item => !item.archived);
  }, [catalog, snippets]);
  const growth = useMemo(() => items
    .map(item => ({ item, growth: measuredStarGrowth(item, snapshots) }))
    .filter(entry => entry.growth && entry.growth.delta > 0)
    .sort((a, b) => (b.growth.delta / b.growth.days) - (a.growth.delta / a.growth.days)), [items, snapshots]);
  const active = useMemo(() => items
    .filter(item => (new Date(item.pushed_at || item.lastUpdated || 0).getTime() || 0) > Date.now() - 30 * 86400000)
    .sort((a, b) => (new Date(b.pushed_at || b.lastUpdated || 0).getTime() || 0) - (new Date(a.pushed_at || a.lastUpdated || 0).getTime())), [items]);
  const newest = useMemo(() => items
    .filter(item => (new Date(item.created_at || item.created || 0).getTime() || 0) > Date.now() - 180 * 86400000)
    .sort((a, b) => (new Date(b.created_at || b.created || 0).getTime() || 0) - (new Date(a.created_at || a.created || 0).getTime())), [items]);
  const starred = useMemo(() => items.slice().sort((a, b) => (b.stars || 0) - (a.stars || 0)), [items]);
  const recommended = useMemo(() => {
    const tagWeights = new Map();
    const bump = tags => { for (const tag of tags) tagWeights.set(tag, (tagWeights.get(tag) || 0) + 1); };
    for (const collection of collections || []) {
      for (const entry of collection.items || []) {
        const known = items.find(item => stableItemId(item) === entry.id);
        if (known) bump(itemTagsForRecommendation(known));
      }
    }
    for (const item of items) if (isFav(computeCardHash(item))) bump(itemTagsForRecommendation(item));
    const favoriteIds = new Set(items.filter(item => isFav(computeCardHash(item))).map(stableItemId));
    if (!tagWeights.size) return [];
    return items
      .filter(item => !favoriteIds.has(stableItemId(item)))
      .map(item => {
        let score = 0;
        for (const tag of itemTagsForRecommendation(item)) score += tagWeights.get(tag) || 0;
        return { item, score };
      })
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score || (b.item.stars || 0) - (a.item.stars || 0))
      .map(entry => entry.item);
  }, [items, collections]);
  const isInstalled = item => {
    const installedRecord = (installedItems || []).find(record => installedItemMatches(record, item));
    const cardItem = installedRecord ? { ...item, _installedKey: installedRecord._installedKey } : item;
    return Boolean(installedKeys && installedKeys.has(installedKey(cardItem)));
  };
  const byType = list => typeFilter === "all" ? list : list.filter(item => (item.type || "extension") === typeFilter);
  const growthItems = byType(growth.map(entry => entry.item));
  const activeItems = byType(active);
  const newestItems = byType(newest);
  const starredItems = byType(starred);
  const recommendedItems = byType(recommended);
  const hasFilteredCatalog = growthItems.length > 0 || activeItems.length > 0 || newestItems.length > 0 || starredItems.length > 0 || recommendedItems.length > 0;
  const growthMeta = item => {
    const entry = measuredStarGrowth(item, snapshots);
    return entry
      ? {
          text: `+${entry.delta} \u2605 / ${entry.days}d`,
          className: " growth",
          title: `Measured GitHub star growth: +${entry.delta} stars over ${entry.days} day${entry.days === 1 ? "" : "s"} on this device`,
        }
      : { text: `\u2605 ${formatCount(item.stars || 0)}`, title: "GitHub stars" };
  };

  return h("div", { className: "mpplus-discover" },
    h("div", { className: "mpplus-discover-head" },
      h("div", { className: "mpplus-discover-lead" },
        h("h2", { className: "mpplus-section-title" }, "Discover"),
        h("div", { className: "mpplus-discover-filters", role: "group", "aria-label": "Filter catalog shelves by type" },
          DISCOVER_TYPE_FILTERS.map(filter => h("button", {
            key: filter.id, type: "button",
            className: "mpplus-discover-filter" + (typeFilter === filter.id ? " active" : ""),
            "aria-pressed": typeFilter === filter.id,
            onClick: () => setTypeFilter(filter.id),
          }, filter.label)))),
      h("button", { type: "button", className: "mpplus-btn mpplus-discover-refresh", title: "Refresh catalog", onClick: onLoad, disabled: loading }, h(Icon, { name: "refresh", size: 16 }), loading ? "Loading…" : "Refresh")),
    !items.length && h("div", { className: "mpplus-empty" },
      loading && h("span", { className: "mpplus-spinner", style: { marginBottom: 12 }, "aria-hidden": "true" }),
      h("p", null, loading ? "Loading discovery catalog…" : "No catalog data loaded yet."),
      h("p", { className: "mpplus-muted" }, "Browse Extensions once, then return here. Discovery reuses the same cached catalog."),
      h("button", { type: "button", className: "mpplus-btn primary", style: { marginTop: 12 }, onClick: onLoad, disabled: loading }, "Load catalog")),
    items.length > 0 && h(Fragment, null,
      h(Shelf, {
        title: "Trending",
        badge: "Star Growth",
        badgeTitle: "Measured from star counts recorded on this device. Gaps are never estimated.",
        items: growthItems,
        onOpen,
        renderMeta: growthMeta,
        isInstalled,
        empty: typeFilter === "all" ? "Not enough star history yet. Keep browsing; this shelf fills in as daily observations accumulate." : "",
      }),
      h(Shelf, {
        title: "Recently Updated",
        badge: "Last Pushed",
        badgeTitle: "Activity-based fallback: sorted by last push, not by star growth.",
        items: activeItems,
        onOpen,
        renderMeta: item => relativeTime(item.pushed_at || item.lastUpdated),
        isInstalled,
        empty: typeFilter === "all" ? "No repositories pushed in the last 30 days." : "",
      }),
      h(Shelf, {
        title: "New repositories",
        badge: "Last 180 Days",
        badgeTitle: "Created in the last 180 days.",
        items: newestItems,
        onOpen,
        renderMeta: item => relativeTime(item.created_at || item.created),
        isInstalled,
      }),
      h(Shelf, {
        title: "Most starred",
        badge: "All-Time Stars",
        badgeTitle: "All-time stars from the loaded catalog.",
        items: starredItems,
        onOpen,
        renderMeta: item => `\u2605 ${formatCount(item.stars || 0)}`,
        isInstalled,
      }),
      recommendedItems.length > 0 && h(Shelf, {
        title: "From your collections and favorites",
        badge: "Tag Match",
        badgeTitle: "Tag overlap with items you save. No behavioral tracking leaves this device.",
        items: recommendedItems,
        onOpen,
        renderMeta: item => `\u2605 ${formatCount(item.stars || 0)}`,
        isInstalled,
      }),
      typeFilter !== "all" && !hasFilteredCatalog && h("p", { className: "mpplus-muted mpplus-shelf-empty" }, loading ? "Loading catalog items…" : "No catalog items match this type.")),
    h("section", { className: "mpplus-shelf" },
      h("div", { className: "mpplus-shelf-head" },
        h("h2", { className: "mpplus-shelf-title" }, "Collections"),
        h("p", { className: "mpplus-shelf-sub" }, "Stable repository IDs keep saved items valid when titles change."),
        h("button", { type: "button", className: "mpplus-link-btn", onClick: () => onOpenPicker(null) }, "New collection")),
      (collections || []).length
        ? h("div", { className: "mpplus-collections" }, collections.map(collection =>
            h("article", { key: collection.id, className: "mpplus-collection" },
              h("div", { className: "mpplus-collection-head" },
                h("div", null,
                  h("h3", null, collection.name),
                  collection.description && h("p", { className: "mpplus-muted" }, collection.description),
                  h("p", { className: "mpplus-muted" }, `${(collection.items || []).length} item${(collection.items || []).length === 1 ? "" : "s"} · updated ${relativeTime(collection.updatedAt)}`)),
                h("div", { className: "mpplus-collection-actions" },
                  h("button", { type: "button", className: "mpplus-link-btn", onClick: () => onDeleteCollection(collection) }, "Delete"))),
              (collection.items || []).length > 0 && h("div", { className: "mpplus-collection-items" }, collection.items.map(entry =>
                h("div", { key: entry.id, className: "mpplus-collection-item" },
                  h("button", { type: "button", className: "mpplus-collection-open", onClick: () => onOpenSaved(entry) },
                    h("span", { className: "mpplus-collection-item-title" }, entry.title || entry.id),
                    h("span", { className: "mpplus-muted" }, [entry.user && entry.repo ? `${entry.user}/${entry.repo}` : entry.type, relativeTime(entry.addedAt)].filter(Boolean).join(" · "))),
                  h("button", { type: "button", className: "mpplus-iconbtn mpplus-iconbtn-small", title: "Remove from collection", "aria-label": `Remove ${entry.title || "item"} from ${collection.name}`, onClick: () => onRemoveFromCollection(collection, entry) }, h(Icon, { name: "close", size: 14 }))))))
          ))
        : h("p", { className: "mpplus-muted" }, "No collections yet. Use the folder button on any card or in the detail view.")),
    h("section", { className: "mpplus-shelf" },
      h("div", { className: "mpplus-shelf-head" },
        h("h2", { className: "mpplus-shelf-title" }, "Recently viewed"),
        h("p", { className: "mpplus-shelf-sub" }, "Kept locally. Stable IDs deduplicate repeat visits."),
        (recentlyViewed || []).length > 0 && h("button", { type: "button", className: "mpplus-link-btn", onClick: onClearRecent }, "Clear")),
      (recentlyViewed || []).length
        ? h("div", { className: "mpplus-history-list" }, recentlyViewed.map(entry =>
            h("div", { key: entry.id, className: "mpplus-history-item" },
              h("button", { type: "button", className: "mpplus-history-open", onClick: () => onOpenSaved(entry) },
                h(Avatar, { name: entry.title || "?", src: entry.imageURL, size: 34 }),
                h("span", { className: "mpplus-history-text" },
                  h("span", { className: "mpplus-history-title" }, entry.title || entry.id),
                  h("span", { className: "mpplus-muted" }, `${entry.type} · ${relativeTime(entry.viewedAt)}`))),
              h("button", { type: "button", className: "mpplus-iconbtn mpplus-iconbtn-small", title: "Remove from history", "aria-label": `Remove ${entry.title || "item"} from history`, onClick: () => onRemoveRecent(entry.id) }, h(Icon, { name: "close", size: 14 })))))
        : h("p", { className: "mpplus-muted" }, "Items you open appear here."),
      (searchHistory || []).length > 0 && h(Fragment, null,
        h("div", { className: "mpplus-shelf-head mpplus-history-subhead" },
          h("h3", { className: "mpplus-shelf-title" }, "Recent searches"),
          h("button", { type: "button", className: "mpplus-link-btn", onClick: onClearSearch }, "Clear")),
        h("div", { className: "mpplus-search-history" }, searchHistory.map(entry =>
          h("span", { key: entry.id, className: "mpplus-search-chip" },
            h("button", { type: "button", className: "mpplus-search-chip-btn", onClick: () => onRunSearch(entry) }, entry.term, h("span", { className: "mpplus-muted" }, ` · ${entry.category}${entry.scope === "all" ? " · wide" : ""}`)),
            h("button", { type: "button", className: "mpplus-chip-x", title: "Remove search", "aria-label": `Remove search ${entry.term}`, onClick: () => onRemoveSearch(entry.id) }, "\u00d7")))))));
}

// ============================================================ Settings
async function previewBackupDocument(backup) {
  const current = await collectBackupData();
  return {
    document: backup,
    warnings: backup.warnings || [],
    counts: backupCounts(backup.backup.data),
    conflicts: analyzeBackupConflicts(current, backup.backup.data),
  };
}

function SettingsModal({ onClose, ...props }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    if (ref.current) ref.current.focus({ preventScroll: true });
    const key = event => {
      if (event.key === "Escape") { event.stopPropagation(); onClose(); }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      if (prev && prev.focus) prev.focus({ preventScroll: true });
    };
  }, []);
  const node = h("div", {
    className: "mpplus-overlay",
    onMouseDown: event => { if (event.target === event.currentTarget) onClose(); },
    onWheel: event => event.stopPropagation(),
  },
    h("div", { className: "mpplus-modal mpplus-settings-modal", ref, tabIndex: -1, role: "dialog", "aria-modal": "true", "aria-labelledby": "mpplus-settings-title" },
      h("div", { className: "mpplus-modal-head" },
        h("div", { className: "mpplus-modal-titles" }, h("h2", { id: "mpplus-settings-title" }, "Settings")),
        h("div", { className: "mpplus-modal-tools" },
          h("button", { type: "button", className: "mpplus-iconbtn", onClick: onClose, title: "Close settings", "aria-label": "Close settings" }, h(Icon, { name: "close", size: 18 })))),
      h("div", { className: "mpplus-modal-body mpplus-settings-body" }, h(SettingsView, props))));
  return createPortal ? createPortal(node, document.body) : node;
}

function ConfirmRemoveDialog({ item, onCancel, onConfirm }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    if (ref.current) ref.current.focus({ preventScroll: true });
    const key = event => {
      if (event.key === "Escape") { event.stopPropagation(); onCancel(); }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      if (prev && prev.focus) prev.focus({ preventScroll: true });
    };
  }, []);
  const title = item.title || item.manifest?.name || item.repo || "this item";
  const node = h("div", {
    className: "mpplus-overlay",
    onMouseDown: event => { if (event.target === event.currentTarget) onCancel(); },
  },
    h("div", { className: "mpplus-modal mpplus-confirm", ref, tabIndex: -1, role: "alertdialog", "aria-modal": "true", "aria-labelledby": "mpplus-confirm-title", "aria-describedby": "mpplus-confirm-desc" },
      h("div", { className: "mpplus-confirm-body" },
        h("h2", { id: "mpplus-confirm-title" }, `Remove ${title}?`),
        h("p", { id: "mpplus-confirm-desc" }, "This removes the installed files from Spotify. Your favorites, collections, and history stay intact."),
        h("p", { className: "mpplus-muted" }, "Tip: Ctrl+click (Cmd+click on macOS) the trash icon to skip this confirmation."),
        h("div", { className: "mpplus-modal-actions" },
          h("button", { type: "button", className: "mpplus-btn", onClick: onCancel }, "Cancel"),
          h("button", { type: "button", className: "mpplus-btn primary mpplus-danger-solid", onClick: onConfirm }, "Remove")))));
  return createPortal ? createPortal(node, document.body) : node;
}

function SettingsView({ preferences, collections, onPreference, onChanged, onClearGithubCache }) {
  const [preview, setPreview] = useState(null);
  const [mode, setMode] = useState("merge");
  const [policy, setPolicy] = useState("existing");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const fileRef = useRef(null);
  const [appUpdate, setAppUpdate] = useState({ status: "idle" });
  const [copiedUpdate, setCopiedUpdate] = useState(false);

  const exportBackup = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const backup = await createBackupDocument();
      downloadBackupFile(backup);
      setMessage(`Backup exported with ${backupCounts(backup.data).favorites} favorites and ${backupCounts(backup.data).extensions + backupCounts(backup.data).themes + backupCounts(backup.data).snippets} installed records.`);
    } catch (e) { setError(e?.message || "Could not create the backup."); }
    finally { setBusy(false); }
  };
  const chooseFile = () => { if (fileRef.current) { fileRef.current.value = ""; fileRef.current.click(); } };
  const readFile = async file => {
    if (!file) return;
    setBusy(true); setError(""); setMessage(""); setPreview(null);
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("That backup file is larger than 10 MB.");
      const text = await file.text();
      const backup = parseBackupText(text);
      setPreview(await previewBackupDocument(backup));
    } catch (e) { setError(e?.message || "Could not read that backup file."); }
    finally { setBusy(false); }
  };
  const apply = async () => {
    if (!preview) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await applyBackup(preview.document, mode, { conflictPolicy: policy });
      setPreview(null);
      setMessage(`Restore complete: ${result.counts.favorites} favorites, ${result.counts.extensions} extensions, ${result.counts.themes} themes, ${result.counts.snippets} snippets, ${result.counts.collections} collections.${result.needsReload ? " Restart Spotify or reload to apply extension changes." : ""}`);
      await onChanged();
    } catch (e) { setError(e?.message || "Restore failed. The previous state was kept or recovered."); }
    finally { setBusy(false); }
  };
  const clearGitHubCache = async () => {
    setBusy(true); setError(""); setMessage("");
    try {
      const count = await onClearGithubCache();
      setMessage(`Cleared ${count} cached GitHub response${count === 1 ? "" : "s"}.`);
    } catch (e) { setError(e?.message || "Could not clear the cache."); }
    finally { setBusy(false); }
  };
  const prefToggle = (key, value) => onPreference({ [key]: value });
  const counts = preview?.counts;
  const conflicts = preview?.conflicts;

  const checkAppUpdate = async () => {
    setAppUpdate({ status: "checking" });
    try { setAppUpdate({ status: "done", ...(await checkMarketplacePlusUpdate({ force: true })) }); }
    catch (e) { setAppUpdate({ status: "error", message: e?.message || "Could not check for Marketplace+ updates." }); }
  };
  const copyUpdateCommand = async () => {
    const command = marketplacePlusUpdateCommand();
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      setCopiedUpdate(true);
    } catch {
      try {
        const area = document.createElement("textarea");
        area.value = command;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
        setCopiedUpdate(true);
      } catch {}
    }
  };
  const popularityStatus = !popularityConfigured()
    ? "Not configured in this build"
    : pendingPopularityEvents() > 0
      ? `Offline — ${pendingPopularityEvents()} change${pendingPopularityEvents() === 1 ? "" : "s"} queued`
      : "Connected";

  return h("div", { className: "mpplus-settings" },
    h("section", { className: "mpplus-settings-section" },
      h("h2", { className: "mpplus-section-title" }, "General"),
      h("p", { className: "mpplus-muted" }, "Preferences are stored in the official Marketplace settings store and included in backups."),
      h("div", { className: "mpplus-settings-grid" },
        h("label", { className: "mpplus-toggle-row" },
          h("input", { type: "checkbox", checked: Boolean(preferences.showArchived), onChange: e => prefToggle("showArchived", e.target.checked) }),
          h("span", null, h("strong", null, "Show archived repositories"), h("small", null, "Include archived projects in catalog lists."))),
        h("label", { className: "mpplus-toggle-row" },
          h("input", { type: "checkbox", checked: Boolean(preferences.compactMode), onChange: e => prefToggle("compactMode", e.target.checked) }),
          h("span", null, h("strong", null, "Compact cards"), h("small", null, "Reduce card height and hide descriptions."))),
        h("label", { className: "mpplus-toggle-row" },
          h("input", { type: "checkbox", checked: Boolean(preferences.shortcutsEnabled), onChange: e => prefToggle("shortcutsEnabled", e.target.checked) }),
          h("span", null, h("strong", null, "Keyboard shortcuts"), h("small", null, "Press / or Ctrl+K to focus search."))),
        h("label", { className: "mpplus-toggle-row" },
          h("span", null, h("strong", null, "Update notifications"), h("small", null, "Which installed item types notify about available updates.")),
          h("select", { className: "mpplus-select", value: preferences.updateNotifications, onChange: e => prefToggle("updateNotifications", e.target.value) },
            h("option", { value: "all" }, "All extensions and themes"),
            h("option", { value: "extensions" }, "Extensions only"),
            h("option", { value: "themes" }, "Themes only"),
            h("option", { value: "none" }, "None"))))),
    h("section", { className: "mpplus-settings-section" },
      h("h2", { className: "mpplus-section-title" }, "Backup & Restore"),
      h("p", { className: "mpplus-muted" }, "Backups contain favorites, installed item records, rollback snapshots, collections, history, and preferences. GitHub caches, rate-limit state, and failed requests are never exported."),
      h("div", { className: "mpplus-settings-actions" },
        h("button", { type: "button", className: "mpplus-btn primary", onClick: exportBackup, disabled: busy }, h(Icon, { name: "download", size: 16 }), "Export backup"),
        h("button", { type: "button", className: "mpplus-btn", onClick: chooseFile, disabled: busy }, h(Icon, { name: "upload", size: 16 }), "Choose backup file"),
        h("input", { ref: fileRef, type: "file", accept: "application/json,.json", style: { display: "none" }, onChange: e => readFile(e.target.files && e.target.files[0]) })),
      preview && h("div", { className: "mpplus-backup-preview" },
        h("h3", null, "Backup preview"),
        h("p", { className: "mpplus-muted" }, `Exported ${preview.document.backup.exportedAt || "unknown time"} · app ${preview.document.backup.appVersion || "unknown"} · schema ${preview.document.backup.schemaVersion}`),
        h("div", { className: "mpplus-backup-counts" },
          counts && Object.entries(counts).map(([key, value]) => h("span", { key, className: "mpplus-stat" }, h("strong", null, value), h("small", null, key.replace(/([A-Z])/g, " $1").toLowerCase())))),
        conflicts && h("p", { className: "mpplus-muted" }, `${conflicts.total} conflicting record${conflicts.total === 1 ? "" : "s"} detected${conflicts.samples.length ? `: ${conflicts.samples.map(sample => sample.label).join(", ")}` : "."}`),
        preview.warnings.length > 0 && h("div", { className: "mpplus-warning" },
          h("strong", null, `${preview.warnings.length} warning${preview.warnings.length === 1 ? "" : "s"}`),
          h("ul", null, preview.warnings.slice(0, 8).map((warning, index) => h("li", { key: index }, warning)))),
        h("div", { className: "mpplus-settings-grid" },
          h("label", { className: "mpplus-toggle-row" },
            h("span", null, h("strong", null, "Import mode"), h("small", null, "Merge keeps existing items and adds missing ones. Replace removes current Marketplace+ data first.")),
            h("select", { className: "mpplus-select", value: mode, onChange: e => setMode(e.target.value) },
              h("option", { value: "merge" }, "Merge (recommended)"),
              h("option", { value: "replace" }, "Replace"))),
          mode === "merge" && h("label", { className: "mpplus-toggle-row" },
            h("span", null, h("strong", null, "Conflicts"), h("small", null, "Choose which side wins when the same item exists in both places.")),
            h("select", { className: "mpplus-select", value: policy, onChange: e => setPolicy(e.target.value) },
              h("option", { value: "existing" }, "Keep this device's version"),
              h("option", { value: "backup" }, "Use the backup's version")))),
        h("p", { className: "mpplus-muted" }, "The destination Spotify theme snapshot is preserved. Replace mode keeps the existing rollback theme when one is present."),
        h("div", { className: "mpplus-settings-actions" },
          h("button", { type: "button", className: "mpplus-btn primary", onClick: apply, disabled: busy }, busy ? "Restoring…" : "Restore this backup"),
          h("button", { type: "button", className: "mpplus-btn", onClick: () => setPreview(null), disabled: busy }, "Cancel"))),
      message && h("p", { className: "mpplus-success", role: "status" }, message),
      error && h("p", { className: "mpplus-error", role: "alert" }, error)),
    h("section", { className: "mpplus-settings-section" },
      h("h2", { className: "mpplus-section-title" }, "Local data"),
      h("p", { className: "mpplus-muted" }, "These actions only affect this Spotify installation. Collections and favorites are not deleted."),
      h("div", { className: "mpplus-settings-actions" },
        h("button", { type: "button", className: "mpplus-btn", onClick: clearGitHubCache, disabled: busy }, h(Icon, { name: "trash", size: 16 }), "Clear GitHub cache"),
        h("button", { type: "button", className: "mpplus-btn", onClick: async () => { setBusy(true); try { await clearSearchHistory(); setMessage("Search history cleared."); await onChanged(); } catch (e) { setError(e?.message || "Could not clear search history."); } finally { setBusy(false); } } }, "Clear search history"),
        h("button", { type: "button", className: "mpplus-btn", onClick: async () => { setBusy(true); try { await clearRecentlyViewed(); setMessage("Recently viewed cleared."); await onChanged(); } catch (e) { setError(e?.message || "Could not clear history."); } finally { setBusy(false); } } }, "Clear recently viewed"))),
    h("section", { className: "mpplus-settings-section" },
      h("h2", { className: "mpplus-section-title" }, "About"),
      h("div", { className: "mpplus-backup-counts" },
        h("span", { className: "mpplus-stat" }, h("strong", null, APP_VERSION), h("small", null, "Marketplace+ version")),
        h("span", { className: "mpplus-stat" }, h("strong", null, DATA_SCHEMA_VERSION), h("small", null, "data schema")),
        h("span", { className: "mpplus-stat" }, h("strong", null, (collections || []).length), h("small", null, "collections"))),
      h("div", { className: "mpplus-app-update" },
        h("h3", null, "Marketplace+ updates"),
        h("p", { className: "mpplus-muted" }, "Checks the published Marketplace+ repository. This is separate from checking for updates to your installed extensions and themes."),
        h("div", { className: "mpplus-settings-actions" },
          h("button", { type: "button", className: "mpplus-btn", onClick: checkAppUpdate, disabled: busy || appUpdate.status === "checking" },
            h(Icon, { name: "refresh", size: 16 }), appUpdate.status === "checking" ? "Checking…" : "Check for Marketplace+ updates")),
        appUpdate.status === "error" && h("p", { className: "mpplus-error", role: "alert" }, appUpdate.message),
        appUpdate.status === "done" && (appUpdate.error
          ? h("p", { className: "mpplus-error", role: "alert" }, appUpdate.error)
          : appUpdate.configured
            ? h("div", { className: "mpplus-update-result" },
                h("p", null, "Installed ", h("strong", null, appUpdate.installed), " · Latest ", h("strong", null, appUpdate.latest || "unknown")),
                appUpdate.available
                  ? h(Fragment, null,
                      h("p", { className: "mpplus-update-available" }, "An update is available. Run this from a terminal (PowerShell on Windows) to update your CustomApp:"),
                      h("pre", { className: "mpplus-install-command" }, h("code", null, marketplacePlusUpdateCommand())),
                      h("button", { type: "button", className: "mpplus-btn", onClick: copyUpdateCommand }, copiedUpdate ? "Copied" : "Copy update command"))
                  : h("p", { className: "mpplus-success" }, "Marketplace+ is up to date."))
            : h("p", { className: "mpplus-muted" }, "The update source is not configured in this build. Once the published Marketplace+ repository is set, this panel shows the installed and latest versions plus a copyable update command.")),
      ),
      h("p", { className: "mpplus-muted" }, "Marketplace+ Favorites service: ", h("strong", null, popularityStatus), ". Community counts are cache state and are never included in backups. Your own favorites stay in the shared Marketplace Favorites record."),
      h("p", { className: "mpplus-muted" }, "Marketplace+ keeps the official Marketplace storage contract authoritative for installed items. Favorites remain compatible with the Marketplace Favorites extension.")));
}

function App() {
  const [activeTab, setActiveTab] = useState("extensions");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [removeConfirm, setRemoveConfirm] = useState(null);
  const [sort, setSort] = useState("stars");
  const [query, setQuery] = useState("");
  const [dq, setDq] = useState("");
  const [remoteSearchTerm, setRemoteSearchTerm] = useState("");
  const [remoteSearchScope, setRemoteSearchScope] = useState("catalog");
  const [searchAllSpicetify, setSearchAllSpicetify] = useState(false);
  const [searchRequestId, setSearchRequestId] = useState(0);
  const [updateStatus, setUpdateStatus] = useState({});
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updatingAll, setUpdatingAll] = useState(false);
  const [selectedTags, setSelectedTags] = useState([]); // lower-case keys
  const [tagMode, setTagMode] = useState("AND");
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);
  const [collections, setCollections] = useState([]);
  const [recentlyViewed, setRecentlyViewed] = useState([]);
  const [searchHistory, setSearchHistory] = useState([]);
  const [trendSnapshots, setTrendSnapshots] = useState({ repositories: {} });
  const [catalog, setCatalog] = useState([]);
  const [discoverType, setDiscoverType] = useState("all");
  const [discoverLoadingTypes, setDiscoverLoadingTypes] = useState(() => new Set());
  const discoverLoadedRef = useRef(new Set());
  const discoverLoadsRef = useRef(new Set());
  const discoverLoading = discoverLoadingTypes.size > 0;
  const [pickerItem, setPickerItem] = useState(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const searchInputRef = useRef(null);
  const pendingSearchRef = useRef(null);
  const preferencesRef = useRef(DEFAULT_PREFERENCES);
  preferencesRef.current = preferences;
  const [showArchived, setShowArchived] = useState(() => {
    try { return localStorage.getItem("mpplus:show-archived") === "1"; } catch { return false; }
  });
  const prefsReadyRef = useRef(false);
  const initialTabRef = useRef(false);
  const applyPreferencesToTab = useCallback((prefs, tabId) => {
    setSort(prefs.sortByCategory?.[tabId] || "stars");
    setSelectedTags(Array.isArray(prefs.tagsByCategory?.[tabId]) ? prefs.tagsByCategory[tabId] : []);
    setTagMode(prefs.tagModeByCategory?.[tabId] === "OR" ? "OR" : "AND");
  }, []);
  useEffect(() => {
    let cancelled = false;
    loadPreferences()
      .then(prefs => {
        if (cancelled) return;
        prefsReadyRef.current = true;
        preferencesRef.current = prefs;
        setPreferences(prefs);
        setShowArchived(prev => prev === prefs.showArchived ? prev : prefs.showArchived);
        if (!initialTabRef.current) {
          initialTabRef.current = true;
          const tabId = TABS.some(tab => tab.id === prefs.selectedTab) ? prefs.selectedTab : "extensions";
          setActiveTab(tabId);
          applyPreferencesToTab(prefs, tabId);
        }
      })
      .catch(() => { prefsReadyRef.current = true; });
    return () => { cancelled = true; };
  }, [applyPreferencesToTab]);
  useEffect(() => {
    try { localStorage.setItem("mpplus:show-archived", showArchived ? "1" : "0"); } catch {}
    if (!prefsReadyRef.current) return;
    savePreferences({ showArchived }).then(next => {
      preferencesRef.current = next;
      setPreferences(next);
    }).catch(() => {});
  }, [showArchived]);

  const reloadUserData = useCallback(async () => {
    try {
      const [prefs, cols, recent, history, snapshots] = await Promise.all([
        loadPreferences({ force: true }),
        loadCollections(),
        loadRecentlyViewed(),
        loadSearchHistory(),
        loadTrendSnapshots(),
      ]);
      preferencesRef.current = prefs;
      setPreferences(prefs);
      setCollections(cols);
      setRecentlyViewed(recent);
      setSearchHistory(history);
      setTrendSnapshots(snapshots);
      setShowArchived(prefs.showArchived);
    } catch (error) {
      console.warn("[Marketplace+] Could not reload Marketplace+ user data", error);
    }
  }, []);
  useEffect(() => { reloadUserData(); }, [reloadUserData]);
  useEffect(() => {
    const onChange = event => {
      if (event?.detail) { preferencesRef.current = event.detail; setPreferences(event.detail); }
      else reloadUserData();
    };
    window.addEventListener("mpplus:prefs-changed", onChange);
    return () => window.removeEventListener("mpplus:prefs-changed", onChange);
  }, [reloadUserData]);

  const persistPreferences = useCallback(async patch => {
    try {
      const next = await savePreferences(patch);
      preferencesRef.current = next;
      setPreferences(next);
      // The toolbar keeps showArchived in local state for cheap filtering, so
      // keep it in sync when the Settings pop-out changes it.
      if (patch && Object.prototype.hasOwnProperty.call(patch, "showArchived")) {
        setShowArchived(Boolean(next.showArchived));
      }
      return next;
    } catch (error) {
      console.warn("[Marketplace+] Could not save preferences", error);
      return preferencesRef.current;
    }
  }, []);
  const [items, setItems] = useState([]);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);
  const [appInstallerItem, setAppInstallerItem] = useState(null);
  const [installingKey, setInstallingKey] = useState(null);
  const [blacklist, setBlacklist] = useState([]);
  const [snippets, setSnippets] = useState([]);
  const [installedKeys, setInstalledKeys] = useState(new Set());
  const [installedItems, setInstalledItems] = useState([]);
  const [activeThemeKey, setActiveThemeKey] = useState("");
  const [fetchError, setFetchError] = useState(null);
  const [showTop, setShowTop] = useState(false);
  const [compact, setCompact] = useState(false);
  const [overlayBox, setOverlayBox] = useState(null);
  const [chaseStatus, setChaseStatus] = useState("");
  const rootRef = useRef(null);
  const topSentinelRef = useRef(null);
  const compactSentinelRef = useRef(null);
  const compactSearchRef = useRef(null);
  const scrollTargetRef = useRef(window);

  // The compact header and the back-to-top button live in a fixed overlay.
  // Spotify puts the CustomApp inside a scroll container (and sometimes a
  // transformed/overflow-hidden wrapper), so resolve that container from the
  // root node and pin the overlay to its content box. A light interval plus
  // listeners on every ancestor guarantees the state updates even when the
  // scroll event does not reach document.
  const updateScrollState = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    // Custom app pages stay mounted when another Spotify page is showing. The
    // overlay is portaled to document.body, so hide it unless this page has
    // layout boxes (i.e. it is genuinely on screen).
    const visible = root.isConnected && (typeof root.getClientRects !== "function" || root.getClientRects().length > 0);
    if (!visible) { setCompact(false); setShowTop(false); return; }
    const inner = scrollParentOf(root);
    const scroller = inner || window;
    scrollTargetRef.current = scroller;
    const rect = root.getBoundingClientRect();
    const edge = inner ? inner.getBoundingClientRect().top : 0;
    const sentinel = compactSentinelRef.current;
    const sentinelTop = sentinel ? sentinel.getBoundingClientRect().top : rect.top;
    const scrolled = inner
      ? (inner.scrollTop || 0)
      : (window.scrollY || document.documentElement.scrollTop || 0);
    // When the viewport itself scrolls, leave room for Spotify's top bar.
    const compactNow = sentinelTop <= (inner ? edge + 4 : 64);
    setCompact(prev => prev === compactNow ? prev : compactNow);
    setShowTop(prev => {
      const next = compactNow || scrolled > 200;
      return prev === next ? prev : next;
    });
    const top = inner ? Math.max(0, edge) : 64;
    setOverlayBox(prev => prev && Math.abs(prev.left - rect.left) < 1 && Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.top - top) < 1 ? prev : { left: rect.left, width: rect.width, top });
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    const run = () => updateScrollState();
    const later = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn => setTimeout(fn, 16));
    const cancel = typeof cancelAnimationFrame === "function" ? cancelAnimationFrame : clearTimeout;
    const rafA = later(run);
    const rafB = later(run);
    const timer = setTimeout(run, 400);

    const nodes = [];
    let el = root ? root.parentElement : null;
    while (el && el !== document.body && el !== document.documentElement) { nodes.push(el); el = el.parentElement; }
    nodes.forEach(node => node.addEventListener("scroll", run, { passive: true }));
    window.addEventListener("scroll", run, { passive: true });
    window.addEventListener("resize", run);
    document.addEventListener("scroll", run, { passive: true, capture: true });

    let sizeObserver = null;
    if (typeof ResizeObserver !== "undefined" && root) {
      sizeObserver = new ResizeObserver(run);
      sizeObserver.observe(root);
    }
    const interval = setInterval(run, 250);
    return () => {
      cancel(rafA); cancel(rafB); clearTimeout(timer);
      nodes.forEach(node => node.removeEventListener("scroll", run));
      window.removeEventListener("scroll", run);
      window.removeEventListener("resize", run);
      document.removeEventListener("scroll", run, { capture: true });
      if (sizeObserver) sizeObserver.disconnect();
      clearInterval(interval);
    };
  }, [updateScrollState]);

  const refreshInstalled = useCallback(async () => {
    try {
      const { keys, items: recs, activeThemeKey: activeKey } = await loadInstalledRecords();
      setInstalledKeys(keys);
      setInstalledItems(recs);
      setActiveThemeKey(activeKey || "");
    } catch (e) {
      console.error("[Marketplace+] failed to load installed state", e);
    }
  }, []);

  useEffect(() => { refreshInstalled(); }, [refreshInstalled]);
  // Apply snippet/theme CSS the first time the app mounts, so the effect is
  // visible without waiting for the next install/uninstall.
  useEffect(() => { syncInjectedCss().catch(() => {}); }, []);

  // Re-render when a favorite changes here, or when the shared record changed
  // elsewhere (Marketplace Favorites) while this app was open.
  const [favVersion, bumpFavs] = useState(0);
  useEffect(() => {
    loadFavs();
    let lastRaw = null;
    try { lastRaw = localStorage.getItem(STORE_KEY); } catch {}
    const onChange = () => {
      try { lastRaw = localStorage.getItem(STORE_KEY); } catch {}
      bumpFavs(n => n + 1);
    };
    const onStorage = e => {
      if (e && e.key && e.key !== STORE_KEY) return;
      let curRaw = null;
      try { curRaw = localStorage.getItem(STORE_KEY); } catch {}
      if (curRaw !== lastRaw) {
        lastRaw = curRaw;
        loadFavs();
        bumpFavs(n => n + 1);
      }
    };
    window.addEventListener("mpplus:favs-changed", onChange);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onStorage);
    return () => { window.removeEventListener("mpplus:favs-changed", onChange); window.removeEventListener("storage", onStorage); window.removeEventListener("focus", onStorage); };
  }, []);

  // Community counts are cache state: re-render when a batched fetch lands, and
  // retry queued favorite events made while the service was offline.
  const [popularityVersion, bumpPopularity] = useState(0);
  useEffect(() => {
    const onChange = () => bumpPopularity(n => n + 1);
    window.addEventListener("mpplus:popularity-changed", onChange);
    return () => window.removeEventListener("mpplus:popularity-changed", onChange);
  }, []);
  useEffect(() => {
    if (!popularityConfigured()) return;
    const flush = () => flushPopularityQueue().catch(() => {});
    const timer = setTimeout(flush, 1500);
    window.addEventListener("online", flush);
    return () => { clearTimeout(timer); window.removeEventListener("online", flush); };
  }, []);

  // Mutable paging state lives in a ref so async callbacks never read a stale page/token.
  const pg = useRef({ page: 0, hasMore: true, loading: false, token: 0 });
  const blacklistRef = useRef([]);
  blacklistRef.current = blacklist;

  useEffect(() => { const t = setTimeout(() => setDq(query), 120); return () => clearTimeout(t); }, [query]);
  useEffect(() => { loadBlacklist().then(setBlacklist).catch(() => {}); }, []);
  useEffect(() => { fetchSnippets().then(setSnippets).catch(() => {}); }, []);

  const tabItems = activeTab === "snippets" ? snippets : activeTab === "installed" ? installedItems : items;

  // Fetch aggregate counts in batches for the items actually on screen. The
  // loader deduplicates per stable item id and caches results, so scrolling,
  // Discover, and the Installed tab never trigger per-card requests.
  useEffect(() => {
    if (!popularityConfigured()) return;
    const visible = (activeTab === "discover" ? catalog : tabItems).slice(0, 120);
    if (!visible.length) return undefined;
    const timer = setTimeout(() => { loadPopularityCounts(visible).catch(() => {}); }, 700);
    return () => clearTimeout(timer);
  }, [activeTab, tabItems, catalog]);

  // Tag list for the Tags menu: most used first, case-insensitive.
  const tagCounts = useMemo(() => {
    const m = new Map();
    for (const item of tabItems) for (const t of (item.tags || [])) {
      const key = t.toLowerCase();
      const e = m.get(key);
      if (e) e.n++; else m.set(key, { key, label: t, n: 1 });
    }
    return [...m.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  }, [tabItems]);

  const filteredItems = useMemo(() => {
    let list = tabItems.slice(); // copy: never sort state in place
    const q = dq.toLowerCase();
    if (q && !remoteSearchTerm) list = list.filter(item => [item.title || "", item.manifest?.name || "", (item.authors || []).map(a => a.name).join(" "), (item.tags || []).join(" "), item.subtitle || item.manifest?.description || item.description || ""].join(" ").toLowerCase().includes(q));
    if (selectedTags.length) list = list.filter(item => { const t = (item.tags || []).map(x => x.toLowerCase()); return tagMode === "AND" ? selectedTags.every(x => t.includes(x)) : selectedTags.some(x => t.includes(x)); });
    if (!showArchived) list = list.filter(item => !item.archived);
    const nm = x => String(x.title || x.manifest?.name || "");
    const auth = x => String(x.authors?.[0]?.name || "");
    const createdAt = x => new Date(x.created_at || x.created || 0).getTime() || 0;
    const updatedAt = x => new Date(x.pushed_at || x.lastUpdated || 0).getTime() || 0;
    switch (sort) {
      case "favorites": list.sort((a, b) => ((isFav(computeCardHash(b)) ? 1 : 0) - (isFav(computeCardHash(a)) ? 1 : 0)) || ((b.stars || 0) - (a.stars || 0))); break;
      case "mpplus-favs": {
        // Sort by the community count only where a count is actually known.
        // Items without a count keep a stable GitHub-stars order at the end,
        // so partial availability never looks like a measured zero.
        const count = item => { const value = popularityCountFor(item); return Number.isFinite(value) ? value : null; };
        list.sort((a, b) => {
          const ca = count(a), cb = count(b);
          if (ca == null && cb == null) return (b.stars || 0) - (a.stars || 0);
          if (ca == null) return 1;
          if (cb == null) return -1;
          return cb - ca;
        });
        break;
      }
      case "recent": list.sort((a, b) => createdAt(b) - createdAt(a)); break;
      case "oldest": list.sort((a, b) => createdAt(a) - createdAt(b)); break;
      case "updated": list.sort((a, b) => updatedAt(b) - updatedAt(a)); break;
      case "name-asc": list.sort((a, b) => nm(a).localeCompare(nm(b))); break;
      case "name-desc": list.sort((a, b) => nm(b).localeCompare(nm(a))); break;
      case "author-asc": list.sort((a, b) => auth(a).localeCompare(auth(b))); break;
      case "author-desc": list.sort((a, b) => auth(b).localeCompare(auth(a))); break;
      case "stars": default: list.sort((a, b) => (b.stars || 0) - (a.stars || 0));
    }
    return list;
  }, [tabItems, dq, remoteSearchTerm, selectedTags, tagMode, showArchived, sort, favVersion, popularityVersion]);

  const apiSort = sort === "recent" || sort === "updated" ? "recent" : sort === "oldest" ? "oldest" : "stars";

  const loadMore = useCallback(async () => {
    const s = pg.current;
    if (s.loading || !s.hasMore) return;
    const tab = TABS.find(t => t.id === activeTab);
    if (!tab || !tab.topic) return; // snippets and installed have no GitHub search
    const token = s.token;
    s.loading = true; setLoading(true); setFetchError(null);
    try {
      const { data, error } = await fetchWithCache(buildSearchUrl(tab.topic, apiSort, s.page + 1, remoteSearchTerm, remoteSearchScope));
      if (token !== s.token) return;
      if (error === "RATE_LIMIT") {
        setFetchError("rate_limit");
        Spicetify.showNotification(data ? "GitHub is rate limiting requests. Showing cached results." : "GitHub rate limit reached. Requests are paused until the limit resets.", true, 5000);
        if (!data) return;
      }
      if (!data || !Array.isArray(data.items)) {
        if (error) { setFetchError("error"); return; }
        s.hasMore = false; setHasMore(false); return;
      }
      const bl = blacklistRef.current;
      const enriched = await mapWithConcurrency(data.items, 4, repo => enrichRepo(repo, activeTab, bl));
      if (token !== s.token) return;
      s.page += 1;
      const incoming = enriched.flat().filter(Boolean);
      // Accumulate local star observations for the discovery shelves. This
      // never makes an extra GitHub request and is intentionally excluded from
      // portable backups because it is derived, per-installation data.
      recordStarSnapshots(incoming).then(setTrendSnapshots).catch(() => {});
      setCatalog(prev => mergeCatalogItems(prev, incoming));
      setItems(prev => {
        const seen = new Set(prev.map(x => x.id));
        const next = prev.slice();
        for (const it of incoming) {
          if (!seen.has(it.id)) { seen.add(it.id); next.push(it); }
        }
        return next;
      });
      s.hasMore = s.page * PER_PAGE < Math.min(data.total_count || 0, 1000); // GitHub search caps at 1000
      setHasMore(s.hasMore);
    } catch (e) { console.error("[Marketplace+]", e); if (token === s.token) setFetchError("error"); }
    finally { if (token === s.token) { s.loading = false; setLoading(false); } }
  }, [activeTab, apiSort, remoteSearchTerm, remoteSearchScope]);

  useEffect(() => {
    const pending = pendingSearchRef.current;
    if (pending) {
      pendingSearchRef.current = null;
      setDq("");
      setRemoteSearchTerm(pending.term);
      setRemoteSearchScope(pending.scope);
      setSearchAllSpicetify(pending.scope === "all");
      setSearchRequestId(value => value + 1);
      setQuery(pending.term);
      if (prefsReadyRef.current) applyPreferencesToTab(preferencesRef.current, activeTab);
      return;
    }
    setQuery(""); setDq("");
    setRemoteSearchTerm("");
    setRemoteSearchScope("catalog");
    setSearchAllSpicetify(false);
    if (!prefsReadyRef.current) return;
    const prefs = preferencesRef.current;
    applyPreferencesToTab(prefs, activeTab);
    if (prefs.selectedTab !== activeTab) persistPreferences({ selectedTab: activeTab });
  }, [activeTab, applyPreferencesToTab, persistPreferences]);

  useEffect(() => {
    if (!prefsReadyRef.current) return;
    const prefs = preferencesRef.current;
    persistPreferences({ sortByCategory: { ...(prefs.sortByCategory || {}), [activeTab]: sort } });
  }, [sort, activeTab, persistPreferences]);

  useEffect(() => {
    if (!prefsReadyRef.current) return;
    const prefs = preferencesRef.current;
    persistPreferences({ tagsByCategory: { ...(prefs.tagsByCategory || {}), [activeTab]: selectedTags } });
  }, [selectedTags, activeTab, persistPreferences]);

  useEffect(() => {
    if (!prefsReadyRef.current) return;
    const prefs = preferencesRef.current;
    persistPreferences({ tagModeByCategory: { ...(prefs.tagModeByCategory || {}), [activeTab]: tagMode } });
  }, [tagMode, activeTab, persistPreferences]);

  useEffect(() => {
    const tab = TABS.find(t => t.id === activeTab);
    const s = pg.current;
    s.token++; s.page = 0; s.loading = false;
    const topicTab = !!(tab && tab.topic);
    s.hasMore = topicTab;
    setItems([]); setHasMore(topicTab); setLoading(false); setFetchError(null); setChaseStatus("");
    if (topicTab) loadMore();
  }, [activeTab, sort, remoteSearchTerm, remoteSearchScope, searchRequestId]);

  // When "Favorites first" is selected on a topic tab, automatically chase
  // remaining pages (up to five). Once GitHub's 1000-result window is exhausted,
  // any favorite still missing is looked up directly by name so favorites on
  // low-star repos can load even though the search API can't page to them.
  const chaseAttempted = useRef(new Set());
  useEffect(() => { chaseAttempted.current = new Set(); }, [activeTab, sort]);

  useEffect(() => {
    const tab = TABS.find(t => t.id === activeTab);
    if (remoteSearchTerm || sort !== "favorites" || !tab || !tab.topic) { setChaseStatus(""); return; }
    if (fetchError) return;
    const tabType = activeTab === "extensions" ? "extension" : activeTab === "themes" ? "theme" : "app";
    const seen = new Set(items.map(it => computeCardHash(it)));
    const missing = Object.keys(favStore.ids).filter(h => {
      const rec = favStore.ids[h];
      return (!rec || !rec.ty || rec.ty === tabType) && !seen.has(h);
    });
    if (!missing.length) { setChaseStatus(""); return; }

    // Still paging: keep loading while the search has more pages.
    if (hasMore) {
      if (loading) return;
      if (pg.current.page >= 5) {
        setChaseStatus(`Stopped after 5 pages to conserve GitHub requests (${missing.length} favorite${missing.length === 1 ? "" : "s"} not found)`);
        return;
      }
      setChaseStatus(`Loading more to find ${missing.length} favorite${missing.length === 1 ? "" : "s"}...`);
      const t = setTimeout(() => loadMore(), 120);
      return () => clearTimeout(t);
    }

    // Pages exhausted (GitHub caps at 1000). Resolve each remaining favorite
    // directly by name so it can still load regardless of star count.
    const fresh = missing.filter(h => !chaseAttempted.current.has(h));
    if (!fresh.length) {
      setChaseStatus(`All available pages loaded (${missing.length} favorite${missing.length === 1 ? "" : "s"} not found)`);
      return;
    }
    const remainingLookupBudget = Math.max(0, 3 - chaseAttempted.current.size);
    if (!remainingLookupBudget) {
      setChaseStatus(`Paused after 3 direct GitHub searches to conserve search quota (${missing.length} favorite${missing.length === 1 ? "" : "s"} still not found)`);
      return;
    }
    const batch = fresh.slice(0, remainingLookupBudget);
    batch.forEach(h => chaseAttempted.current.add(h));
    setChaseStatus(`Looking up ${batch.length} favorite${batch.length === 1 ? "" : "s"} by name...`);
    let cancelled = false;
    (async () => {
      const found = [];
      for (const h of batch) {
        const got = await findFavoriteRepo(h, activeTab, blacklistRef.current);
        for (const it of got) found.push(it);
      }
      if (cancelled) return;
      if (!found.length) {
        setChaseStatus(`Direct favorite lookup paused after ${chaseAttempted.current.size} extra GitHub searches to conserve quota`);
        return;
      }
      setItems(prev => {
        const have = new Set(prev.map(x => x.id));
        const next = prev.slice();
        for (const it of found) if (!have.has(it.id)) { have.add(it.id); next.push(it); }
        return next;
      });
      if (chaseAttempted.current.size >= 3) {
        setChaseStatus(`Loaded matching favorites; paused after 3 direct GitHub searches to conserve quota`);
      }
    })();
    return () => { cancelled = true; };
  }, [sort, activeTab, remoteSearchTerm, items, loading, hasMore, fetchError, favVersion, loadMore]);

  const handleInstall = useCallback(async (item) => {
    const type = item.type || (activeTab === "extensions" ? "extension" : activeTab === "themes" ? "theme" : activeTab === "apps" ? "app" : "snippet");
    if (type === "app") {
      try { await rememberPreparedApp(item); }
      catch (error) { console.warn("[Marketplace+] could not save custom-app metadata", error); }
      setSelectedItem(null);
      setAppInstallerItem({ ...item, type: "app", _mpplusAction: "install" });
      return;
    }
    const key = installedKey({ ...item, type });
    setInstallingKey(key);
    try {
      setSelectedItem(null);
      await installItem(item, type, { lastUpdated: item.pushed_at, created: item.created_at });
      await refreshInstalled();
    } catch (e) {
      console.error("[Marketplace+] install failed", e);
      Spicetify.showNotification("Install failed: " + (e?.message || "Unknown error"), true, 4000);
    } finally { setInstallingKey(null); }
  }, [activeTab, refreshInstalled]);

  const handleAppInstructions = useCallback(item => {
    setSelectedItem(null);
    setAppInstallerItem({ ...item, type: "app", _mpplusAction: "instructions" });
  }, []);

  const handleAppToggle = useCallback((item, enabled) => {
    setSelectedItem(null);
    setAppInstallerItem({ ...item, type: "app", _mpplusAction: enabled ? "enable" : "remove" });
  }, []);

  const handleRemove = useCallback(async (item) => {
    if (item.type === "app") {
      setSelectedItem(null);
      setAppInstallerItem({ ...item, _mpplusAction: "remove" });
      return;
    }
    const key = installedKey(item);
    setInstallingKey(key);
    try {
      setSelectedItem(null);
      await removeItem(item);
      await refreshInstalled();
    } catch (e) {
      console.error("[Marketplace+] remove failed", e);
      Spicetify.showNotification("Remove failed: " + (e?.message || "Unknown error"), true, 4000);
    } finally { setInstallingKey(null); }
  }, [refreshInstalled]);

  const handleSchemeChange = useCallback(async (item, schemeName) => {
    await setThemeScheme(item, schemeName);
    await refreshInstalled();
  }, [refreshInstalled]);

  const startGitHubSearch = useCallback(() => {
    const term = String(query || "").trim();
    const tab = TABS.find(entry => entry.id === activeTab);
    if (!term || !tab?.topic) return;
    const scope = searchAllSpicetify ? "all" : "catalog";
    setRemoteSearchTerm(term);
    setRemoteSearchScope(scope);
    setSearchRequestId(value => value + 1);
    setSelectedTags([]);
    recordSearch(term, activeTab, scope).then(setSearchHistory).catch(() => {});
    if (prefsReadyRef.current) {
      persistPreferences({
        searchScopeByCategory: { ...(preferencesRef.current.searchScopeByCategory || {}), [activeTab]: scope },
      });
    }
  }, [query, activeTab, searchAllSpicetify, persistPreferences]);

  const returnToCatalog = useCallback(() => {
    setRemoteSearchTerm("");
    setRemoteSearchScope("catalog");
    setSearchAllSpicetify(false);
    setSearchRequestId(value => value + 1);
  }, []);

  const handleToggleEnabled = useCallback(async (item, enabled) => {
    const key = installedKey(item);
    setInstallingKey(key);
    try {
      const reloadRequired = await setItemEnabled(item, enabled);
      // Close the detail modal before surfacing the reload prompt. Spotify's
      // PopupModal sits below this app's portal overlay, so showing it while
      // the detail view is open hides the prompt and makes the user close the
      // dialog themselves.
      setSelectedItem(current => {
        if (!current) return current;
        return sameInstalledKey(installedKey(current), current.type, key, item.type) ? null : current;
      });
      if (reloadRequired) setTimeout(() => Hx("RELOAD"), 0);
      await refreshInstalled();
    } catch (error) {
      console.error("[Marketplace+] toggle failed", error);
      Spicetify.showNotification(`Could not ${enabled ? "enable" : "disable"} item: ${error?.message || "Unknown error"}`, true, 4000);
    } finally { setInstallingKey(null); }
  }, [refreshInstalled]);

  const handleActivateTheme = useCallback(async item => {
    const key = installedKey({ ...item, type: "theme" });
    setInstallingKey(key);
    try {
      await activateTheme(item);
      await refreshInstalled();
    } catch (error) {
      console.error("[Marketplace+] theme activation failed", error);
      Spicetify.showNotification(`Could not apply theme: ${error?.message || "Unknown error"}`, true, 4000);
    } finally { setInstallingKey(null); }
  }, [refreshInstalled]);

  const handleDeactivateTheme = useCallback(async () => {
    setInstallingKey("__active-theme__");
    try { await deactivateTheme(); await refreshInstalled(); }
    catch (error) { Spicetify.showNotification(`Could not deactivate theme: ${error?.message || "Unknown error"}`, true, 4000); }
    finally { setInstallingKey(null); }
  }, [refreshInstalled]);

  const runUpdateCheck = useCallback(async (options = {}) => {
    const auto = Boolean(options.auto);
    const candidates = installedItems.filter(item => item.user && item.repo && ["extension", "theme"].includes(item.type));
    if (!candidates.length) {
      if (!auto) Spicetify.showNotification("No repository-based extensions or themes to check.", false, 2500);
      return;
    }
    if (!auto) setCheckingUpdates(true);
    try {
      const repositories = [...new Map(candidates.map(item => [`${item.user}/${item.repo}`, item])).values()];
      const results = await mapWithConcurrency(repositories, 3, async item => {
        const url = `${GH_API}/repos/${encodeURIComponent(item.user)}/${encodeURIComponent(item.repo)}`;
        const result = await fetchWithCache(url, { force: !auto });
        if (!result.data || result.error) return { item, data: result.data, error: result.error };
        const data = result.data;
        const branch = data.default_branch || item.branch || "main";
        let latestSha = "";
        let remoteTime = new Date(data.pushed_at || 0).getTime() || 0;
        // Compare exact commits when the installed record has a pinned SHA.
        // This is one cached API call per repository and only for update checks.
        if (item.commitSha) {
          const commitUrl = `${GH_API}/repos/${encodeURIComponent(item.user)}/${encodeURIComponent(item.repo)}/commits?per_page=1&sha=${encodeURIComponent(branch)}`;
          const commitResult = await fetchWithCache(commitUrl);
          const commit = Array.isArray(commitResult.data) ? commitResult.data[0] : null;
          if (commit && /^[0-9a-f]{40}$/i.test(commit.sha || "")) {
            latestSha = commit.sha;
            const commitTime = new Date(commit.commit?.committer?.date || commit.commit?.author?.date || "").getTime();
            if (Number.isFinite(commitTime) && commitTime > 0) remoteTime = commitTime;
          }
        }
        return { item, data, error: "", latestSha, remoteTime, defaultBranch: branch };
      });
      const byRepository = new Map();
      for (const result of results) {
        const { item, data, error, latestSha, remoteTime, defaultBranch } = result;
        if (!data || error) continue;
        byRepository.set(`${item.user}/${item.repo}`, {
          pushedAt: data.pushed_at || null,
          latestSha: latestSha || "",
          remoteTime: remoteTime || 0,
          defaultBranch: defaultBranch || data.default_branch || item.branch,
          checkedAt: Date.now(),
        });
      }
      const next = {};
      for (const item of candidates) {
        const info = byRepository.get(`${item.user}/${item.repo}`);
        if (!info) continue;
        const installedTime = new Date(item.lastUpdated || 0).getTime() || 0;
        const available = info.latestSha && item.commitSha
          ? info.latestSha !== item.commitSha
          : info.remoteTime > installedTime;
        next[updateStatusKey(item)] = {
          available,
          pushedAt: info.pushedAt,
          latestSha: info.latestSha || "",
          defaultBranch: info.defaultBranch,
          checkedAt: info.checkedAt,
        };
      }
      setUpdateStatus(next);
      const availableItems = candidates.filter(item => next[updateStatusKey(item)]?.available);
      const mode = preferencesRef.current.updateNotifications || "all";
      const notifiedItems = mode === "none" ? [] : availableItems.filter(item =>
        mode === "themes" ? item.type === "theme" : mode === "extensions" ? item.type === "extension" : true
      );
      const fingerprint = notifiedItems
        .map(item => `${installedKey(item)}@${next[updateStatusKey(item)]?.latestSha || next[updateStatusKey(item)]?.pushedAt || ""}`)
        .sort()
        .join("|");
      await persistPreferences({
        lastUpdateCheckAt: Date.now(),
        lastNotifiedUpdateFingerprint: notifiedItems.length ? fingerprint : "",
      });
      const skipped = results.filter(result => result.error || !result.data).length;
      if (auto) {
        if (notifiedItems.length && fingerprint && fingerprint !== (preferencesRef.current.lastNotifiedUpdateFingerprint || "")) {
          Spicetify.showNotification(`${notifiedItems.length} update${notifiedItems.length === 1 ? "" : "s"} available for installed ${notifiedItems.length === 1 ? "item" : "items"}`, false, 5000);
        }
        return;
      }
      const count = availableItems.length;
      if (count) Spicetify.showNotification(`${count} update${count === 1 ? "" : "s"} available${skipped ? ` · ${skipped} repo${skipped === 1 ? "" : "s"} could not be checked` : ""}`, false, 3500);
      else if (skipped) Spicetify.showNotification(`Could not check ${skipped} repo${skipped === 1 ? "" : "s"}; check your connection or GitHub rate limit.`, true, 4000);
      else Spicetify.showNotification("All installed extensions and themes are up to date", false, 3000);
    } catch (error) {
      console.error("[Marketplace+] update check failed", error);
      if (!auto) Spicetify.showNotification(`Update check failed: ${error?.message || "Unknown error"}`, true, 4000);
    } finally { if (!auto) setCheckingUpdates(false); }
  }, [installedItems, persistPreferences]);

  const handleCheckUpdates = useCallback(() => runUpdateCheck({ auto: false }), [runUpdateCheck]);

  const handleUpdateItem = useCallback(async item => {
    const key = installedKey(item);
    setInstallingKey(key);
    try {
      const updated = await updateInstalledItem(item, blacklistRef.current || []);
      const statusKey = updateStatusKey(item);
      setUpdateStatus(prev => ({ ...prev, [statusKey]: { ...(prev[statusKey] || {}), available: false, pushedAt: updated.lastUpdated } }));
      await refreshInstalled();
    } catch (error) {
      console.error("[Marketplace+] update failed", error);
      Spicetify.showNotification(`Update failed: ${error?.message || "Unknown error"}`, true, 4500);
    } finally { setInstallingKey(null); }
  }, [refreshInstalled]);

  const handleRollbackItem = useCallback(async item => {
    const key = installedKey(item);
    setInstallingKey(key);
    try {
      await rollbackInstalledItem(item);
      await refreshInstalled();
      Spicetify.showNotification(`Restored previous version of ${item.title || "item"}`, false, 3000);
    } catch (error) {
      console.error("[Marketplace+] rollback failed", error);
      Spicetify.showNotification(`Rollback failed: ${error?.message || "Unknown error"}`, true, 4500);
    } finally { setInstallingKey(null); }
  }, [refreshInstalled]);

  const handleUpdateAll = useCallback(async () => {
    const candidates = installedItems.filter(item =>
      item.user && item.repo && ["extension", "theme"].includes(item.type) && updateStatus[updateStatusKey(item)]?.available
    );
    const unique = [...new Map(candidates.map(item => [installedKey(item), item])).values()];
    if (!unique.length) return;
    setUpdatingAll(true);
    let updatedCount = 0;
    const failures = [];
    for (const item of unique) {
      const key = installedKey(item);
      setInstallingKey(key);
      try {
        const updated = await updateInstalledItem(item, blacklistRef.current || []);
        updatedCount++;
        const statusKey = updateStatusKey(item);
      setUpdateStatus(prev => ({ ...prev, [statusKey]: { ...(prev[statusKey] || {}), available: false, pushedAt: updated.lastUpdated } }));
      } catch (error) {
        failures.push(`${item.title || item.repo}: ${error?.message || "Update failed"}`);
      }
    }
    setInstallingKey(null);
    setUpdatingAll(false);
    await refreshInstalled();
    Spicetify.showNotification(
      `${updatedCount} updated${failures.length ? ` · ${failures.length} failed` : ""}`,
      failures.length > 0,
      4500
    );
    if (failures.length) console.warn("[Marketplace+] Update all failures", failures);
  }, [installedItems, updateStatus, refreshInstalled]);

  useEffect(() => {
    if (!prefsReadyRef.current) return;
    const prefs = preferencesRef.current;
    if (prefs.updateNotifications === "none" || !installedItems.length) return;
    const last = Number(prefs.lastUpdateCheckAt) || 0;
    if (Date.now() - last < 24 * 60 * 60 * 1000) return;
    const timer = setTimeout(() => runUpdateCheck({ auto: true }), 3000);
    return () => clearTimeout(timer);
  }, [installedItems.length, preferences.updateNotifications, preferences.lastUpdateCheckAt, runUpdateCheck]);

  useEffect(() => { setSelectedKeys(new Set()); setSelectionMode(false); }, [activeTab]);

  useEffect(() => {
    if (!preferences.shortcutsEnabled) return;
    const focusSearch = () => {
      const target = (compact ? compactSearchRef.current : null) || searchInputRef.current || compactSearchRef.current;
      if (target) target.focus();
    };
    // Custom app pages stay mounted when another page is showing. A hidden
    // page has no layout boxes, so only claim the shortcut while Marketplace+
    // is genuinely on screen.
    const pageVisible = () => {
      const node = rootRef.current;
      if (!node || !node.isConnected) return false;
      if (node.offsetParent) return true;
      return typeof node.getClientRects === "function" && node.getClientRects().length > 0;
    };
    const onKey = event => {
      const target = event.target;
      const tag = target && target.tagName ? target.tagName.toLowerCase() : "";
      const typing = tag === "input" || tag === "textarea" || tag === "select" || (target && target.isContentEditable);
      if (typing) return;
      if (!pageVisible()) return;
      const focusCombo = (event.key === "k" || event.key === "K") && (event.ctrlKey || event.metaKey);
      if (!focusCombo && event.key !== "/") return;
      event.preventDefault();
      // Capture-phase stopPropagation keeps Spotify's own Ctrl/Cmd+K search
      // from opening; "/" keeps its existing Marketplace+ behavior.
      if (focusCombo) event.stopPropagation();
      const needsRender = settingsOpen || activeTab === "discover";
      if (settingsOpen) setSettingsOpen(false);
      // Discover replaces the toolbar, so move to a tab that owns the search box.
      if (activeTab === "discover") setActiveTab("extensions");
      if (needsRender) setTimeout(focusSearch, 0);
      else focusSearch();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preferences.shortcutsEnabled, settingsOpen, activeTab, compact]);

  const toggleTag = useCallback(key => setSelectedTags(prev => prev.includes(key) ? prev.filter(t => t !== key) : [...prev, key]), []);
  const addTag = useCallback(label => { const key = String(label).toLowerCase(); setSelectedTags(prev => prev.includes(key) ? prev : [...prev, key]); setSelectedItem(null); }, []);
  const openDetail = useCallback(item => {
    setSelectedItem(item);
    if (item) recordRecentlyViewed(item).then(setRecentlyViewed).catch(() => {});
  }, []);
  const closeDetail = useCallback(() => setSelectedItem(null), []);
  const openCollectionPicker = useCallback(item => setPickerItem(item || { _collectionCreateOnly: true, title: "" }), []);
  const handleCollectionChanged = useCallback(next => {
    if (Array.isArray(next)) setCollections(next);
    else loadCollections().then(setCollections).catch(() => {});
  }, []);

  const openSavedEntry = useCallback(async entry => {
    if (!entry) return;
    const known = [...catalog, ...items, ...installedItems, ...snippets]
      .find(item => stableItemId(item) === entry.id);
    if (known) { openDetail(known); return; }
    if (entry.user && entry.repo && entry.type !== "snippet") {
      try {
        const url = `${GH_API}/repos/${encodeURIComponent(entry.user)}/${encodeURIComponent(entry.repo)}`;
        const { data } = await fetchWithCache(url);
        if (data) {
          const repo = {
            ...data,
            name: entry.repo,
            owner: data.owner || { login: entry.user },
            default_branch: data.default_branch || "main",
          };
          const tabId = entry.type === "theme" ? "themes" : entry.type === "app" ? "apps" : "extensions";
          const enriched = await enrichRepo(repo, tabId, blacklistRef.current);
          setCatalog(prev => mergeCatalogItems(prev, enriched));
          const match = enriched.find(item => stableItemId(item) === entry.id) || enriched.find(item => item.type === entry.type) || enriched[0];
          if (match) { openDetail(match); return; }
        }
      } catch (error) {
        console.warn("[Marketplace+] Could not resolve saved item", error);
      }
    }
    openDetail({ ...entry, title: entry.title || entry.id, type: entry.type || "extension", subtitle: entry.subtitle || "Saved item. The repository could not be loaded; open it on GitHub for the current version.", _mpplusSnapshot: true });
  }, [catalog, items, installedItems, snippets, openDetail]);

  const loadDiscoveryType = useCallback(async (type = "extension", force = false) => {
    const target = type === "all" ? "extension" : type;
    const spec = DISCOVER_TYPE_TOPICS[target];
    if (!spec) return;
    if (discoverLoadsRef.current.has(target)) return;
    if (!force && discoverLoadedRef.current.has(target)) return;
    discoverLoadedRef.current.add(target);
    discoverLoadsRef.current.add(target);
    setDiscoverLoadingTypes(prev => { const next = new Set(prev); next.add(target); return next; });
    try {
      const { data, error } = await fetchWithCache(buildSearchUrl(spec.topic, "stars", 1, "", "catalog"), { force });
      if (!data || !Array.isArray(data.items)) {
        if (!force) Spicetify.showNotification(error === "RATE_LIMIT" ? "GitHub rate limit reached. Try again after the cooldown." : "Could not load the discovery catalog.", true, 3500);
        return;
      }
      const enriched = await mapWithConcurrency(data.items, 4, repo => enrichRepo(repo, spec.tabId, blacklistRef.current, { force }));
      const flat = enriched.flat().filter(Boolean);
      recordStarSnapshots(flat).then(setTrendSnapshots).catch(() => {});
      setCatalog(prev => mergeCatalogItems(prev, flat));
    } catch (error) {
      console.error("[Marketplace+] discovery load failed", error);
    } finally {
      discoverLoadsRef.current.delete(target);
      setDiscoverLoadingTypes(prev => {
        if (!prev.has(target)) return prev;
        const next = new Set(prev);
        next.delete(target);
        return next;
      });
    }
  }, []);

  const refreshDiscover = useCallback(force => {
    const target = discoverType === "all" ? "extension" : discoverType;
    if (target === "snippet") {
      fetchSnippets().then(setSnippets).catch(() => {});
      return Promise.resolve();
    }
    return loadDiscoveryType(target, force);
  }, [discoverType, loadDiscoveryType]);

  // Lazy-load the selected type's catalog only when Discover is opened or its
  // filter is selected (All uses Extensions), so normal browsing never pays for
  // extra GitHub requests. Themes and Apps share the same cache and queue;
  // Snippets reuse the built-in snippets data already loaded.
  useEffect(() => {
    if (activeTab !== "discover") return;
    const target = discoverType === "all" ? "extension" : discoverType;
    if (!DISCOVER_TYPE_TOPICS[target]) return;
    const hasTypeItems = catalog.some(item => (item.type || "extension") === target);
    if (hasTypeItems) {
      discoverLoadedRef.current.add(target);
      return;
    }
    if (discoverLoadedRef.current.has(target) || discoverLoadsRef.current.has(target)) return;
    loadDiscoveryType(target, false);
  }, [activeTab, discoverType, catalog, loadDiscoveryType]);

  const runSavedSearch = useCallback(entry => {
    if (!entry?.term) return;
    const category = TABS.some(tab => tab.id === entry.category) ? entry.category : "extensions";
    const tab = TABS.find(item => item.id === category);
    const term = String(entry.term);
    const scope = entry.scope === "all" ? "all" : "catalog";
    recordSearch(term, category, scope).then(setSearchHistory).catch(() => {});
    const doSearch = () => {
      setQuery(term);
      if (tab && tab.topic) {
        setRemoteSearchTerm(term);
        setRemoteSearchScope(scope);
        setSearchAllSpicetify(scope === "all");
        setSearchRequestId(value => value + 1);
      }
    };
    if (category !== activeTab) {
      pendingSearchRef.current = { term, scope };
      setActiveTab(category);
    } else doSearch();
  }, [activeTab]);

  const handleDeleteCollection = useCallback(async collection => {
    if (!collection) return;
    if (!window.confirm(`Delete the collection "${collection.name}"? Saved items are not uninstalled.`)) return;
    try { await deleteCollection(collection.id); setCollections(await loadCollections()); }
    catch (error) { Spicetify.showNotification(`Could not delete collection: ${error?.message || "Unknown error"}`, true, 4000); }
  }, []);
  const handleRemoveFromCollection = useCallback(async (collection, entry) => {
    try {
      const next = await removeCollectionItems(collection.id, [entry.id]);
      setCollections(prev => prev.map(item => item.id === collection.id ? next : item));
    } catch (error) { Spicetify.showNotification(`Could not update collection: ${error?.message || "Unknown error"}`, true, 4000); }
  }, []);
  const handleRemoveRecent = useCallback(async id => {
    try { setRecentlyViewed(await clearRecentlyViewed(id)); }
    catch (error) { Spicetify.showNotification(`Could not update history: ${error?.message || "Unknown error"}`, true, 4000); }
  }, []);
  const handleClearRecent = useCallback(async () => {
    try { setRecentlyViewed(await clearRecentlyViewed()); } catch {}
  }, []);
  const handleRemoveSearch = useCallback(async id => {
    try { setSearchHistory(await removeSearchHistoryEntry(id)); } catch {}
  }, []);
  const handleClearSearch = useCallback(async () => {
    try { setSearchHistory(await clearSearchHistory()); } catch {}
  }, []);

  const handleBulk = useCallback(async action => {
    const selected = installedItems.filter(item => selectedKeys.has(item._installedKey || installedKey(item)));
    if (!selected.length) return;
    setBulkBusy(true);
    let changed = 0;
    let reload = false;
    const failures = [];
    for (const item of selected) {
      try {
        if (action === "remove") {
          const result = await removeItem(item, { silent: true, reload: false });
          if (result.type === "extension" || (result.removedActiveTheme && result.hadScripts)) reload = true;
          changed++;
        } else if (action === "enable" || action === "disable") {
          if (!["extension", "snippet"].includes(item.type)) continue;
          const needsReload = await setItemEnabled(item, action === "enable", { silent: true });
          if (needsReload) reload = true;
          changed++;
        } else if (action === "update") {
          if (!updateStatus[updateStatusKey(item)]?.available) continue;
          await updateInstalledItem(item, blacklistRef.current || []);
          changed++;
        }
      } catch (error) {
        failures.push(`${item.title || item.repo || "item"}: ${error?.message || "failed"}`);
      }
    }
    await refreshInstalled();
    setSelectedKeys(new Set());
    setSelectionMode(false);
    setBulkBusy(false);
    if (action === "update") setUpdateStatus(prev => {
      const next = { ...prev };
      for (const item of selected) next[updateStatusKey(item)] = { ...(next[updateStatusKey(item)] || {}), available: false };
      return next;
    });
    Spicetify.showNotification(
      `${changed} ${action === "remove" ? "removed" : action === "update" ? "updated" : action === "enable" ? "enabled" : "disabled"}${failures.length ? ` · ${failures.length} failed` : ""}`,
      failures.length > 0,
      4500
    );
    if (failures.length) console.warn("[Marketplace+] Bulk action failures", failures);
    if (reload) setTimeout(() => Hx("RELOAD"), 0);
  }, [installedItems, selectedKeys, updateStatus, refreshInstalled]);

  const toggleSelectItem = useCallback(item => {
    const key = item._installedKey || installedKey(item);
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }, []);
  const selectedInstalledItems = useMemo(() =>
    installedItems.filter(item => selectedKeys.has(item._installedKey || installedKey(item))),
  [installedItems, selectedKeys]);
  const toggleSelectAll = useCallback(() => {
    setSelectedKeys(prev => prev.size >= filteredItems.length ? new Set() : new Set(filteredItems.map(item => item._installedKey || installedKey(item))));
  }, [filteredItems]);

  const scrollToTop = useCallback(() => {
    const behavior = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (topSentinelRef.current && topSentinelRef.current.scrollIntoView) {
      topSentinelRef.current.scrollIntoView({ behavior, block: "start" });
    }
    const t = scrollTargetRef.current;
    if (t === window) window.scrollTo({ top: 0, behavior });
    else if (t && t.scrollTo) t.scrollTo({ top: 0, behavior });
  }, []);

  const filtersActive = !!dq || !!remoteSearchTerm || selectedTags.length > 0;
  const noun = (NOUNS[activeTab] || ["item", "items"])[filteredItems.length === 1 ? 0 : 1];
  const currentTab = TABS.find(t => t.id === activeTab);
  const isTopicTab = !!(currentTab && currentTab.topic);
  const countText = (loading && tabItems.length === 0) ? "Loading..." : `${filteredItems.length}${hasMore && isTopicTab ? "+" : ""} ${noun}`;
  const countLabel = remoteSearchTerm ? `${countText} · ${remoteSearchScope === "all" ? "Spicetify-wide" : "Marketplace category"} search: ${remoteSearchTerm}` : countText;
  const searchPlaceholder = `Search ${currentTab ? currentTab.label : "Items"}`;
  const searchTitle = isTopicTab
    ? "Filter loaded items. Press Enter to search GitHub; qualifiers such as user:OWNER and org:ORG are supported."
    : "Filter loaded items by name, author, tag, or description.";
  const labelOf = key => (tagCounts.find(t => t.key === key) || { label: key }).label;
  const canLoadMore = hasMore && isTopicTab;

  // Shared props for every card grid (used by the flat tab grid and by the
  // per-type Installed groups).
  const gridCommon = {
    onOpen: openDetail, onTag: addTag, selectedTags, installedKeys, installedItems,
    installingKey, onInstall: handleInstall, onRemove: handleRemove,
    management: activeTab === "installed", activeThemeKey, updateStatus,
    onToggleEnabled: handleToggleEnabled, onActivateTheme: handleActivateTheme, onUpdate: handleUpdateItem,
    onAppInstructions: handleAppInstructions, onAppToggle: handleAppToggle,
    onRollback: handleRollbackItem, onCollect: openCollectionPicker,
    onRequestRemove: setRemoveConfirm,
    selectable: activeTab === "installed" && selectionMode, selectedKeys, onToggleSelect: toggleSelectItem,
  };
  const installedGroups = activeTab === "installed" ? groupInstalled(filteredItems) : null;
  const groupedInstalled = () => h(Fragment, null,
    activeThemeKey && h("div", { className: "mpplus-installed-theme-toolbar" },
      h("span", null, "A Marketplace+ theme is currently active."),
      h("button", { type: "button", className: "mpplus-btn", disabled: installingKey === "__active-theme__", onClick: handleDeactivateTheme }, "Restore previous Spotify theme")),
    (installedGroups || []).map(g =>
      h("section", { key: g.type, className: "mpplus-group" },
        h("h2", { className: "mpplus-group-title" }, g.label,
          h("span", { className: "mpplus-group-count" }, g.items.length)),
        h(Grid, { items: g.items, loadMore: () => {}, hasMore: false, loading: false, auto: false, ...gridCommon }))));

  const renderTabs = (compact = false) => TABS.map(t => h("button", {
    key: t.id, type: "button", role: "tab", "aria-selected": activeTab === t.id,
    className: "mpplus-tab" + (activeTab === t.id ? " active" : ""),
    onClick: () => { setActiveTab(t.id); if (compact) scrollToTop(); },
  }, t.label));
  const renderSettingsButton = () => h("button", {
    type: "button",
    className: "mpplus-settings-btn" + (settingsOpen ? " active" : ""),
    title: "Settings",
    "aria-label": "Settings",
    "aria-haspopup": "dialog",
    "aria-expanded": settingsOpen,
    onClick: () => setSettingsOpen(open => !open),
  }, h(Icon, { name: "settings", size: 20 }));

  const compactBar = h("div", { className: "mpplus-compactbar" + (compact ? " visible" : "") },
    h("div", { className: "mpplus-compact-row" },
      h("h2", { className: "mpplus-compact-title" }, "Marketplace+"),
      h("div", { className: "mpplus-tabbar mpplus-compact-tabs", role: "tablist" }, renderTabs(true)),
      activeTab === "discover" && h("button", {
        type: "button",
        className: "mpplus-settings-btn mpplus-compact-refresh",
        title: "Refresh catalog",
        "aria-label": "Refresh catalog",
        disabled: discoverLoading,
        onClick: () => refreshDiscover(true),
      }, discoverLoading ? h("span", { className: "mpplus-spinner", "aria-hidden": "true" }) : h(Icon, { name: "refresh", size: 18 })),
      renderSettingsButton()),
    activeTab !== "discover" && h("div", { className: "mpplus-compact-row" },
      h("div", { className: "mpplus-search-wrap" },
        h("span", { className: "mpplus-search-icon" }, h(Icon, { name: "search", size: 18 })),
        h("input", {
          ref: compactSearchRef, type: "text", className: "mpplus-search",
          placeholder: searchPlaceholder, value: query,
          onChange: e => setQuery(e.target.value),
          onKeyDown: e => { if (e.key === "Enter" && isTopicTab && query.trim()) startGitHubSearch(); },
          "aria-label": searchPlaceholder, title: searchTitle,
        })),
      h(TagsMenu, { tagCounts, selected: selectedTags, onToggle: toggleTag, mode: tagMode, setMode: setTagMode, onClear: () => setSelectedTags([]), activeTab }),
      h("div", { className: "mpplus-compact-meta" },
        h("span", { className: "mpplus-count" }, countLabel),
        h(SortDropdown, { sort, setSort }))));

  const topBtn = h("button", {
    type: "button", className: "mpplus-top-btn" + (showTop ? " visible" : ""), onClick: scrollToTop, "aria-label": "Back to top", title: "Back to top",
  }, h(Icon, { name: "arrowUp", size: 18 }));
  const overlayLayer = overlayBox && h("div", {
    className: "mpplus-overlay-layer",
    style: { top: overlayBox.top, left: overlayBox.left, width: overlayBox.width },
  }, h("div", { className: "mpplus-compact-clip" }, compactBar), h("div", { className: "mpplus-top-wrap" }, topBtn));

  const selectedType = selectedItem ? (selectedItem.type || (activeTab === "themes" ? "theme" : selectedItem.type)) : "";
  const selectedRecord = selectedItem
    ? installedItems.find(rec => installedItemMatches(rec, { ...selectedItem, type: selectedType }))
    : undefined;
  const selectedInstalledKey = selectedRecord?._installedKey || (selectedItem ? installedKey({ ...selectedItem, type: selectedType }) : "");

  return h("div", { className: "mpplus-root" + (preferences.compactMode ? " compact" : ""), ref: rootRef },
    h("div", { ref: topSentinelRef, style: { height: 1, width: 1, overflow: "hidden" }, "aria-hidden": "true" }),
    h("style", { id: "mpplus-styles" }, CSS),
    h("header", { className: "mpplus-header" },
      h("div", { className: "mpplus-header-top" },
        h("h1", { className: "mpplus-title" }, "Marketplace+"),
        renderSettingsButton()),
      h("div", { className: "mpplus-tabbar", role: "tablist" }, renderTabs())),
    activeTab === "discover" && h("div", { ref: compactSentinelRef, "data-mpplus-compact-sentinel": "1", style: { height: 1, width: 1, overflow: "hidden" }, "aria-hidden": "true" }),
    activeTab !== "discover" && h(Fragment, null,
    h("div", { className: "mpplus-toolbar" },
      h("div", { className: "mpplus-search-wrap" },
        h("span", { className: "mpplus-search-icon" }, h(Icon, { name: "search", size: 18 })),
        h("input", { ref: searchInputRef, type: "text", className: "mpplus-search", placeholder: searchPlaceholder, value: query, onChange: e => setQuery(e.target.value), onKeyDown: e => { if (e.key === "Enter" && isTopicTab && query.trim()) startGitHubSearch(); }, "aria-label": searchPlaceholder, title: searchTitle })),
      isTopicTab && query.trim() && h("label", { className: "mpplus-check-label", title: "Search beyond repositories tagged for this category, including unlisted Spicetify projects." },
        h("input", { type: "checkbox", checked: searchAllSpicetify, onChange: e => setSearchAllSpicetify(e.target.checked) }), "Include unlisted Spicetify projects"),
      isTopicTab && query.trim() && h("button", { type: "button", className: "mpplus-btn primary", onClick: startGitHubSearch, disabled: loading }, "Search GitHub"),
      remoteSearchTerm && h("button", { type: "button", className: "mpplus-btn", onClick: returnToCatalog, disabled: loading }, "Back to catalog"),
      h(TagsMenu, { tagCounts, selected: selectedTags, onToggle: toggleTag, mode: tagMode, setMode: setTagMode, onClear: () => setSelectedTags([]), activeTab })),
    h("div", { className: "mpplus-infobar" },
      h("div", { className: "mpplus-infobar-left" },
        h("span", { className: "mpplus-count" }, countLabel),
        sort === "mpplus-favs" && h("span", { className: "mpplus-popularity-note", role: "status" },
          popularityConfigured() ? "Sorted by Marketplace+ community favorites" : "Marketplace+ Favorites is unavailable right now; showing GitHub-star order"),
        h("label", { className: "mpplus-check-label" },
          h("input", { type: "checkbox", checked: showArchived, onChange: e => setShowArchived(e.target.checked) }), "Show archived"),
        selectedTags.map(k => h("button", { key: k, type: "button", className: "mpplus-pill on removable", title: "Remove filter", onClick: () => toggleTag(k) }, labelOf(k), h("span", { "aria-hidden": "true" }, " \u00d7"))),
        selectedTags.length > 1 && h("button", { type: "button", className: "mpplus-link-btn", onClick: () => setTagMode(m => m === "AND" ? "OR" : "AND") }, tagMode === "AND" ? "Match all" : "Match any"),
        filtersActive && h("button", { type: "button", className: "mpplus-link-btn", onClick: () => { setQuery(""); setDq(""); setSelectedTags([]); setRemoteSearchTerm(""); setRemoteSearchScope("catalog"); setSearchAllSpicetify(false); } }, "Clear filters")),
      h("div", { className: "mpplus-infobar-actions" },
        activeTab === "installed" && h("button", { type: "button", className: "mpplus-btn", onClick: () => { setSelectionMode(value => !value); setSelectedKeys(new Set()); }, disabled: bulkBusy }, selectionMode ? "Done selecting" : "Select items"),
        activeTab === "installed" && h("button", { type: "button", className: "mpplus-btn", onClick: handleCheckUpdates, disabled: checkingUpdates || updatingAll || bulkBusy }, checkingUpdates ? "Checking updates…" : "Check for updates"),
        activeTab === "installed" && Object.values(updateStatus).some(status => status.available) && h("button", { type: "button", className: "mpplus-btn primary", onClick: handleUpdateAll, disabled: updatingAll || checkingUpdates || bulkBusy }, updatingAll ? "Updating…" : `Update all (${Object.values(updateStatus).filter(status => status.available).length})`),
        h(SortDropdown, { sort, setSort }))),
    selectionMode && activeTab === "installed" && h("div", { className: "mpplus-bulkbar", role: "toolbar", "aria-label": "Bulk actions" },
      h("span", { className: "mpplus-bulk-count" }, `${selectedInstalledItems.length} selected`),
      h("button", { type: "button", className: "mpplus-btn mpplus-btn-small", onClick: toggleSelectAll, disabled: bulkBusy }, selectedKeys.size >= filteredItems.length && filteredItems.length ? "Clear selection" : "Select all"),
      h("button", { type: "button", className: "mpplus-btn mpplus-btn-small", onClick: () => handleBulk("enable"), disabled: bulkBusy || !selectedInstalledItems.length }, "Enable"),
      h("button", { type: "button", className: "mpplus-btn mpplus-btn-small", onClick: () => handleBulk("disable"), disabled: bulkBusy || !selectedInstalledItems.length }, "Disable"),
      h("button", { type: "button", className: "mpplus-btn mpplus-btn-small", onClick: () => handleBulk("update"), disabled: bulkBusy || !selectedInstalledItems.some(item => updateStatus[updateStatusKey(item)]?.available) }, `Update${selectedInstalledItems.filter(item => updateStatus[updateStatusKey(item)]?.available).length ? ` (${selectedInstalledItems.filter(item => updateStatus[updateStatusKey(item)]?.available).length})` : ""}`),
      h("button", { type: "button", className: "mpplus-btn mpplus-btn-small mpplus-danger", onClick: () => handleBulk("remove"), disabled: bulkBusy || !selectedInstalledItems.length }, "Remove"),
      bulkBusy && h("span", { className: "mpplus-spinner", "aria-hidden": "true" })),
    h("div", { ref: compactSentinelRef, "data-mpplus-compact-sentinel": "1", style: { height: 1, width: 1, overflow: "hidden" }, "aria-hidden": "true" }),
    ),
    h("main", { className: "mpplus-main" },
      activeTab === "discover"
        ? h(DiscoverView, {
            catalog, snippets, snapshots: trendSnapshots, collections, recentlyViewed, searchHistory,
            installedKeys, installedItems,
            typeFilter: discoverType, onTypeFilterChange: setDiscoverType,
            loading: discoverLoading, onLoad: () => refreshDiscover(true), onOpen: openDetail,
            onOpenSaved: openSavedEntry, onRunSearch: runSavedSearch,
            onRemoveRecent: handleRemoveRecent, onClearRecent: handleClearRecent,
            onRemoveSearch: handleRemoveSearch, onClearSearch: handleClearSearch,
            onDeleteCollection: handleDeleteCollection, onRemoveFromCollection: handleRemoveFromCollection,
            onOpenPicker: openCollectionPicker,
          })
        : filteredItems.length === 0
            ? h("div", { className: "mpplus-empty" },
                loading && h("span", { className: "mpplus-spinner", style: { marginBottom: 12 }, "aria-hidden": "true" }),
                h("p", null, loading ? "Loading..." : filtersActive ? "No results found" : fetchError ? "Could not load data" : activeTab === "installed" ? "No installed items yet" : "Nothing here yet"),
                h("p", { className: "mpplus-muted" }, loading ? "Fetching from GitHub" : filtersActive ? "Try a different search or fewer tags" : fetchError === "rate_limit" ? "GitHub has paused requests until its rate limit resets. Cached catalog data will remain available." : fetchError ? "Check your connection and try again" : ""),
                isTopicTab && hasMore && !loading && h("button", { type: "button", className: "mpplus-btn", style: { marginTop: 12 }, onClick: () => loadMore() }, fetchError ? "Retry" : remoteSearchTerm ? "Load more GitHub results" : "Load more"))
            : activeTab === "installed"
              ? groupedInstalled()
              : h(Grid, { items: filteredItems, loadMore, hasMore: canLoadMore, loading, auto: !filtersActive && canLoadMore && !fetchError, ...gridCommon }),
      canLoadMore && filteredItems.length > 0 && h("div", { className: "mpplus-more" },
        loading ? h("span", { className: "mpplus-loading-row", role: "status" }, h("span", { className: "mpplus-spinner", "aria-hidden": "true" }), chaseStatus || "Loading more...")
          : h("button", { type: "button", className: "mpplus-btn", onClick: () => loadMore() }, fetchError ? "Retry" : "Load more")),
      !loading && chaseStatus && h("p", { className: "mpplus-muted", style: { textAlign: "center", marginTop: 10 } }, chaseStatus),
      fetchError && filteredItems.length > 0 && h("p", { className: "mpplus-muted", style: { textAlign: "center" } }, fetchError === "rate_limit" ? "GitHub rate limit reached. Showing what is already loaded." : "Could not load more from GitHub.")),
    overlayLayer && createPortal ? createPortal(overlayLayer, document.body) : overlayLayer,
    selectedItem && h(DetailModal, {
      item: selectedItem, onClose: closeDetail, onTag: addTag, selectedTags,
      onInstall: () => handleInstall(selectedItem), onRemove: () => handleRemove(selectedItem),
      onSchemeChange: handleSchemeChange,
      onToggleEnabled: handleToggleEnabled, onActivateTheme: handleActivateTheme, onDeactivateTheme: handleDeactivateTheme,
      onAppInstructions: handleAppInstructions, onAppToggle: handleAppToggle,
      onRollback: handleRollbackItem,
      onCollect: openCollectionPicker,
      installedRecord: selectedRecord,
      isActiveTheme: Boolean(selectedItem) && activeThemeKey === installedKey({ ...selectedItem, type: selectedItem.type || "theme" }),
      installed: Boolean(selectedItem) && (installedKeys.has(selectedInstalledKey) || Boolean(selectedRecord)),
      isInstalling: Boolean(selectedItem) && installingKey === selectedInstalledKey,
    }),
    appInstallerItem && h(AppInstallerModal, { item: appInstallerItem, onClose: () => setAppInstallerItem(null) }),
    pickerItem && h(CollectionPicker, { item: pickerItem, collections, onClose: () => setPickerItem(null), onChanged: handleCollectionChanged }),
    settingsOpen && h(SettingsModal, {
      onClose: () => setSettingsOpen(false),
      preferences, collections,
      onPreference: patch => persistPreferences(patch),
      onChanged: async () => { await reloadUserData(); await refreshInstalled(); syncInjectedCss().catch(() => {}); },
      onClearGithubCache: async () => clearGithubCaches(),
    }),
    removeConfirm && h(ConfirmRemoveDialog, {
      item: removeConfirm,
      onCancel: () => setRemoveConfirm(null),
      onConfirm: () => { const target = removeConfirm; setRemoveConfirm(null); handleRemove(target); },
    }));
}

// ============================================================ Top-level exports for Spicetify bundler
// Shows the real error instead of Spotify's generic "Something went wrong".
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { console.error("[Marketplace+] render error", err, info && info.componentStack); }
  render() {
    const e = this.state.err;
    if (!e) return this.props.children;
    return React.createElement("div", { className: "mpplus-root", style: { padding: 24 } },
      React.createElement("h2", null, "Marketplace+ hit an error"),
      React.createElement("pre", { style: { whiteSpace: "pre-wrap", userSelect: "text", fontSize: 12 } }, String((e && e.stack) || e)),
      React.createElement("button", { className: "mpplus-btn install", onClick: () => this.setState({ err: null }) }, "Try again")
    );
  }
}

function render() {
  return React.createElement(ErrorBoundary, null, React.createElement(App));
}

function unmount() {
  // Spicetify unmounts the React tree; no extra teardown is needed.
}

// Apply installed snippet/theme CSS as soon as the module loads, so the active
// theme and any installed snippets are visible without opening this route.
if (typeof document !== "undefined") {
  const runSync = () => { syncInjectedCss().catch(() => {}); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", runSync, { once: true });
  else runSync();
}