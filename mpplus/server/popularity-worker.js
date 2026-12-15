// Marketplace+ community popularity service — reference implementation.
//
// Deploy this as a Cloudflare Worker with a Durable Object binding named
// POPULARITY (see README.md). The client in ../index.js is disabled until
// POPULARITY_ENDPOINT is set to the deployed base URL.
//
// The service stores only:
//   - aggregate counts keyed by a stable Marketplace+ item id,
//   - an anonymous random client id and that client's last action per item,
//   - processed event ids for idempotency.
// It never receives GitHub credentials, names, e-mail addresses, or browsing
// history. Request bodies contain only ids, actions, and random event ids.

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...CORS },
  });
}

function clean(value, max) {
  return String(value || "").slice(0, max);
}

export class PopularityStore {
  constructor(state) {
    this.state = state;
    this.storage = state.storage;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/counts") {
      const ids = [...new Set((url.searchParams.get("ids") || "")
        .split(",").map(value => clean(value.trim(), 400)).filter(Boolean))]
        .slice(0, 100);
      const counts = {};
      for (const id of ids) counts[id] = Number(await this.storage.get(`count:${id}`)) || 0;
      return json({ counts });
    }

    if (request.method === "POST" && url.pathname === "/events") {
      let body;
      try { body = await request.json(); }
      catch { return json({ error: "invalid json" }, 400); }
      const clientId = clean(body && body.clientId, 100);
      if (!clientId) return json({ error: "missing clientId" }, 400);
      const events = Array.isArray(body && body.events) ? body.events.slice(0, 100) : [];
      let applied = 0;
      for (const event of events) {
        const id = clean(event && event.id, 400);
        const action = event && event.action;
        const eventId = clean(event && event.eventId, 120);
        if (!id || !eventId || (action !== "favorite" && action !== "unfavorite")) continue;

        // Event-level idempotency: a retried request after a dropped response
        // never increments or decrements the same count twice.
        const seenKey = `event:${clientId}:${eventId}`;
        if (await this.storage.get(seenKey)) continue;

        // Per-client last state makes unfavorite reverse a favorite and makes
        // repeated favorite events harmless.
        const lastKey = `last:${clientId}:${id}`;
        const last = await this.storage.get(lastKey);
        if (last !== action) {
          const countKey = `count:${id}`;
          const current = Number(await this.storage.get(countKey)) || 0;
          const next = action === "favorite" ? current + 1 : Math.max(0, current - 1);
          await this.storage.put(countKey, next);
        }
        await this.storage.put(seenKey, Date.now());
        await this.storage.put(lastKey, action);
        applied++;
      }
      if (!(await this.storage.getAlarm())) {
        await this.storage.setAlarm(Date.now() + 24 * 60 * 60 * 1000);
      }
      return json({ ok: true, applied });
    }

    return json({ error: "not found" }, 404);
  }

  // Processed event ids only need to survive client retries; keep a week.
  async alarm() {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const entries = await this.storage.list({ prefix: "event:" });
    for (const [key, at] of entries) {
      if (Number(at) < cutoff) await this.storage.delete(key);
    }
    await this.storage.setAlarm(Date.now() + 24 * 60 * 60 * 1000);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === "/health") return json({ ok: true });
    if (url.pathname === "/counts" || url.pathname === "/events") {
      const id = env.POPULARITY.idFromName("global");
      return env.POPULARITY.get(id).fetch(request);
    }
    return json({ error: "not found" }, 404);
  },
};
