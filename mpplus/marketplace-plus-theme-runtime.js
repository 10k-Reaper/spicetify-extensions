// Marketplace+ theme companion runtime.
// This is loaded by Spicetify at Spotify startup through manifest.json's
// subfiles_extension entry, so an activated Marketplace+ theme is restored
// even when the Marketplace+ custom app has not been opened.
(function marketplacePlusThemeRuntime() {
  "use strict";

  const DB_NAME = "spicetify-marketplace";
  const KEYS = {
    installedExtensions: "marketplace:installed-extensions",
    installedThemes: "marketplace:installed-themes",
    themeInstalled: "marketplace:theme-installed",
    localTheme: "mpplus:local-theme",
    legacyLocalTheme: "marketplace:local-theme",
    localColorScheme: "mpplus:local-color-scheme",
  };
  const RAW_GITHUB = "https://raw.githubusercontent.com";

  function parseStored(value, fallback) {
    if (value == null) return fallback;
    if (typeof value === "string") {
      try { return JSON.parse(value); } catch { return value; }
    }
    return value;
  }

  function parseStringArray(value) {
    const parsed = parseStored(value, []);
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === "string") : [];
  }

  function openMarketplaceDatabase() {
    const databaseName = DB_NAME;
    const createSettingsStore = (db, transaction, sourceName) => {
      const settings = db.createObjectStore("settings", { keyPath: "key" });
      if (!sourceName || !db.objectStoreNames.contains(sourceName)) return;
      const cursorRequest = transaction.objectStore(sourceName).openCursor();
      cursorRequest.onsuccess = event => {
        const cursor = event.target.result;
        if (!cursor) return;
        const row = cursor.value;
        const value = row && typeof row === "object" && Object.prototype.hasOwnProperty.call(row, "value")
          ? row.value
          : row;
        if (typeof cursor.primaryKey === "string") {
          try { settings.put({ key: cursor.primaryKey, value }); } catch (error) {
            console.warn("[Marketplace+] Could not migrate a legacy storage row", error);
          }
        }
        cursor.continue();
      };
    };

    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB is unavailable"));
        return;
      }
      const request = indexedDB.open(databaseName);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("settings")) {
          const legacyName = ["keyval", "keyvaluepairs"].find(name => db.objectStoreNames.contains(name));
          createSettingsStore(db, request.transaction, legacyName);
        }
      };
      request.onerror = () => reject(request.error || new Error("Could not open Marketplace storage"));
      request.onsuccess = () => {
        const db = request.result;
        if (db.objectStoreNames.contains("settings")) {
          resolve({ db, storeName: "settings" });
          return;
        }
        const names = Array.from(db.objectStoreNames);
        const legacyName = ["keyval", "keyvaluepairs", ...names].find(name => names.includes(name));
        const nextVersion = db.version + 1;
        db.close();
        const upgrade = indexedDB.open(databaseName, nextVersion);
        upgrade.onupgradeneeded = () => createSettingsStore(upgrade.result, upgrade.transaction, legacyName);
        upgrade.onerror = () => reject(upgrade.error || new Error("Could not create Marketplace settings store"));
        upgrade.onsuccess = () => resolve({ db: upgrade.result, storeName: "settings" });
      };
    });
  }

  function readValue(db, storeName, key) {
    if (!db) return Promise.resolve(window.localStorage ? localStorage.getItem(key) : null);
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const request = tx.objectStore(storeName).get(key);
      request.onsuccess = () => {
        const row = request.result;
        if (row && typeof row === "object" && Object.prototype.hasOwnProperty.call(row, "value")) resolve(row.value);
        else resolve(row);
      };
      request.onerror = () => reject(request.error || new Error(`Could not read ${key}`));
      tx.onerror = () => reject(tx.error || new Error(`Storage read failed for ${key}`));
    });
  }

  function writeValue(db, storeName, key, value) {
    if (!db) {
      if (window.localStorage) localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      const keyPath = store.keyPath;
      if (keyPath) store.put({ [keyPath]: key, value });
      else store.put(value, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error(`Storage write failed for ${key}`));
    });
  }

  function removeValue(db, storeName, key) {
    if (!db) {
      if (window.localStorage) localStorage.removeItem(key);
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error(`Storage removal failed for ${key}`));
    });
  }

  function getThemeRawBase(theme) {
    if (!theme || !theme.user || !theme.repo) return "";
    return `${RAW_GITHUB}/${theme.user}/${theme.repo}/${theme.commitSha || theme.branch || "main"}/`;
  }

  function themeCdnURL(url, theme) {
    if (!url) return url;
    const match = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/i.exec(url);
    if (!match) return url;
    const [, user, repo, branch, path] = match;
    return `https://cdn.jsdelivr.net/gh/${user}/${repo}@${branch}/${path}`;
  }

  function normalizeHex(value) {
    let hex = String(value == null ? "" : value).trim().replace(/^#/, "");
    if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.split("").map(ch => ch + ch).join("");
    return /^[0-9a-f]{6}$/i.test(hex) ? hex.toUpperCase() : null;
  }

  function buildSchemeCss(scheme) {
    if (!scheme || typeof scheme !== "object") return "";
    const declarations = [];
    for (const [rawKey, rawValue] of Object.entries(scheme)) {
      const key = String(rawKey).trim();
      const hex = normalizeHex(rawValue);
      if (!hex || !/^[a-zA-Z0-9_-]+$/.test(key)) continue;
      const red = parseInt(hex.slice(0, 2), 16);
      const green = parseInt(hex.slice(2, 4), 16);
      const blue = parseInt(hex.slice(4, 6), 16);
      declarations.push(`--spice-${key}: #${hex}; --spice-rgb-${key}: ${red}, ${green}, ${blue};`);
    }
    return declarations.length ? `:root { ${declarations.join(" ")} }` : "";
  }

  function ensureStyle(id) {
    let style = document.querySelector(`style[data-mpplus-css="${id}"]`);
    if (!style) {
      style = document.createElement("style");
      style.setAttribute("data-mpplus-css", id);
      (document.body || document.head || document.documentElement).appendChild(style);
    }
    return style;
  }

  function setStyle(id, css) {
    const existing = document.querySelector(`style[data-mpplus-css="${id}"]`);
    if (!css) {
      if (existing) existing.remove();
      return;
    }
    const style = ensureStyle(id);
    if (style.textContent !== css) style.textContent = css;
    (document.body || document.head || document.documentElement).appendChild(style);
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
    if (document.querySelector("link[href='user.css']")) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "user.css";
    link.classList?.add("userCSS");
    (document.body || document.head || document.documentElement).appendChild(link);
  }

  function resolveThemeReference(reference, theme, baseURL) {
    const value = String(reference || "").trim();
    if (!value || /^(?:data:|blob:|https?:|mailto:|\/\/|#)/i.test(value) || /^var\(/i.test(value)) return value;
    if (value.startsWith("/") && theme && theme.user && theme.repo) {
      return getThemeRawBase(theme) + value.replace(/^\/+/, "");
    }
    try { return new URL(value, baseURL || getThemeRawBase(theme)).href; }
    catch { return value; }
  }

  function resolveThemeAssetReference(reference, cssUrl, theme, baseUrl) {
    const value = String(reference || "").trim();
    if (!value || /^(?:data:|blob:|https?:|mailto:|\/\/|#)/i.test(value) || /^var\(/i.test(value)) return value;
    let relative = value;
    if (relative.startsWith("/")) {
      const repoRoot = theme && theme.user && theme.repo
        ? `https://cdn.jsdelivr.net/gh/${theme.user}/${theme.repo}@${theme.commitSha || theme.branch || "main"}/`
        : new URL(".", baseUrl).href;
      relative = relative.replace(/^\/+/, "");
      try { return new URL(relative, repoRoot).href; } catch { return value; }
    }
    if (!relative.includes("/") && !relative.startsWith(".")) relative = `assets/${relative}`;
    return resolveThemeReference(relative, theme, baseUrl);
  }

  function rewriteCssAssets(css, cssUrl, theme) {
    const baseUrl = themeCdnURL(cssUrl, theme);
    let output = String(css || "");
    output = output.replace(/url\(\s*(?:(['"])(.*?)\1|([^)]*?))\s*\)/gi, (whole, quote, quoted, bare) => {
      const original = String(quoted == null ? bare || "" : quoted).trim();
      if (!original || /^(?:data:|blob:|https?:|\/\/|#)/i.test(original) || /^var\(/i.test(original)) return whole;
      const resolved = resolveThemeAssetReference(original, cssUrl, theme, baseUrl);
      return `url(${quote || ""}${resolved}${quote || ""})`;
    });
    output = output.replace(/(@import\s+)(['"])([^'"]+)\2/gi, (whole, prefix, quote, path) => `${prefix}${quote}${resolveThemeReference(path, theme, baseUrl)}${quote}`);
    return output;
  }

  async function fetchThemeCss(theme) {
    const cssUrl = theme.cssURL || (theme.manifest && theme.manifest.usercss
      ? `${getThemeRawBase(theme)}${String(theme.manifest.usercss).replace(/^\//, "")}`
      : `${getThemeRawBase(theme)}user.css`);
    if (!cssUrl || !getThemeRawBase(theme)) return "";
    const requestUrl = themeCdnURL(cssUrl, theme);
    const separator = requestUrl.includes("?") ? "&" : "?";
    const response = await fetch(`${requestUrl}${separator}mpplus=${Date.now()}`, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Theme CSS returned HTTP ${response.status}`);
    return rewriteCssAssets(await response.text(), cssUrl, theme);
  }

  function includeUrls(theme) {
    const includes = Array.isArray(theme && theme.include) ? theme.include : Array.isArray(theme && theme.manifest && theme.manifest.include) ? theme.manifest.include : [];
    return includes.map(path => themeCdnURL(resolveThemeReference(path, theme, getThemeRawBase(theme)), theme))
      .filter(url => /^https?:\/\//i.test(url));
  }

  function injectIncludedScripts(theme) {
    const wanted = new Set(includeUrls(theme));
    for (const script of Array.from(document.querySelectorAll("script[data-mpplus-theme-script]"))) {
      if (!wanted.has(script.getAttribute("data-mpplus-theme-script"))) script.remove();
    }
    for (const src of wanted) {
      if (Array.from(document.querySelectorAll("script[data-mpplus-theme-script]"))
        .some(script => script.getAttribute("data-mpplus-theme-script") === src)) continue;
      const script = document.createElement("script");
      script.src = src;
      // Preserve manifest include order for scripts with dependencies.
      script.async = false;
        script.setAttribute("data-mpplus-theme-script", src);
      if (/\.mjs(?:$|\?)/i.test(src)) script.type = "module";
      (document.body || document.head).appendChild(script);
    }
  }

  async function findActiveTheme(db, storeName) {
    let activeKey = await readValue(db, storeName, KEYS.themeInstalled);
    if (typeof activeKey === "string" && activeKey.startsWith("marketplace:installed:")) {
      const record = parseStored(await readValue(db, storeName, activeKey), null);
      if (record && typeof record === "object") return { key: activeKey, record };
    }

    // One-time compatibility path for Marketplace+ versions that stored themes
    // in installed-extensions and did not write theme-installed.
    const extensionKeys = parseStringArray(await readValue(db, storeName, KEYS.installedExtensions));
    for (const key of extensionKeys.slice().reverse()) {
      const record = parseStored(await readValue(db, storeName, key), null);
      if (record && typeof record === "object" && (record.type === "theme" || record.schemes || record.cssURL)) {
        try { await writeValue(db, storeName, KEYS.themeInstalled, key); } catch {}
        return { key, record };
      }
    }
    return null;
  }

  async function initialize() {
    let storage;
    try {
      storage = await openMarketplaceDatabase();
    } catch (error) {
      if (!window.localStorage) throw error;
      console.warn("[Marketplace+] IndexedDB unavailable; restoring theme from localStorage", error);
      storage = { db: null, storeName: null };
    }
    const { db, storeName } = storage;
    try {
      const active = await findActiveTheme(db, storeName);
      if (!active) {
        setStyle("theme-scheme", "");
        setStyle("theme-usercss", "");
        injectIncludedScripts(null);
        const localTheme = await readValue(db, storeName, KEYS.localTheme);
        const localScheme = await readValue(db, storeName, KEYS.localColorScheme);
        if (localTheme) {
          clearOfficialMarketplaceThemeStyles();
          restoreOriginalUserCss();
          try {
            const config = window.Spicetify && Spicetify.Config;
            if (config) {
              config.current_theme = localTheme;
              config.color_scheme = localScheme || "marketplace";
            }
          } catch (error) {
            console.warn("[Marketplace+] Could not restore the local theme configuration", error);
          }
          await removeValue(db, storeName, KEYS.localTheme);
          await removeValue(db, storeName, KEYS.localColorScheme);
        }
        return;
      }

      const theme = active.record;
      const activeThemeName = (theme.manifest && theme.manifest.name) || theme.title || "";
      const savedTheme = await readValue(db, storeName, KEYS.localTheme);
      if (!savedTheme) {
        const legacyTheme = await readValue(db, storeName, KEYS.legacyLocalTheme);
        const configTheme = window.Spicetify && Spicetify.Config && Spicetify.Config.current_theme;
        const snapshot = [legacyTheme, configTheme].find(value =>
          typeof value === "string" && value.trim() && value !== activeThemeName
        ) || "marketplace";
        await writeValue(db, storeName, KEYS.localTheme, snapshot);
      }
      clearOfficialMarketplaceThemeStyles();
      const schemeName = theme.activeScheme || (theme.schemes && Object.keys(theme.schemes)[0]);
      const scheme = schemeName && theme.schemes ? theme.schemes[schemeName] : null;
      setStyle("theme-scheme", buildSchemeCss(scheme));

      try {
        const css = await fetchThemeCss(theme);
        setStyle("theme-usercss", css);
      } catch (error) {
        console.error("[Marketplace+] Startup theme stylesheet could not be loaded", error);
        setStyle("theme-usercss", "");
      }

      injectIncludedScripts(theme);
      try {
        const config = window.Spicetify && Spicetify.Config;
        if (config) {
          // Leave current_theme untouched during startup so the official
          // Marketplace can snapshot its own base theme before applying its
          // matching theme record. Color variables above already take effect.
          if (schemeName) config.color_scheme = schemeName;
        }
      } catch (error) {
        console.warn("[Marketplace+] Could not update Spicetify.Config", error);
      }
    } finally {
      if (db) db.close();
    }
  }

  function startThemeRuntimeWhenNeeded(attempt = 0) {
    const officialMarketplaceReady = window.Marketplace && typeof window.Marketplace.version === "string";
    const currentTheme = String(Spicetify.Config && Spicetify.Config.current_theme || "").toLowerCase();
    if (officialMarketplaceReady && currentTheme === "marketplace") {
      // The official companion reads the same installed-theme record and
      // restores its CSS, schemes, and include scripts. Let it own startup in
      // this case so included JavaScript is never executed twice.
      return;
    }
    if (officialMarketplaceReady || attempt >= 20) {
      initialize().catch(error => console.error("[Marketplace+] Startup theme restoration failed", error));
      return;
    }
    // Give the official companion a short window to register itself before
    // falling back to Marketplace+'s independent startup implementation.
    window.setTimeout(() => startThemeRuntimeWhenNeeded(attempt + 1), 100);
  }

  function waitForSpicetify(attempt = 0) {
    if (window.Spicetify && Spicetify.Config && document.body) {
      startThemeRuntimeWhenNeeded();
      return;
    }
    if (attempt < 200) window.setTimeout(() => waitForSpicetify(attempt + 1), 100);
  }

  waitForSpicetify();
})();
