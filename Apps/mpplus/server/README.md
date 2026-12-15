# Marketplace+ community popularity service (optional)

Marketplace+ keeps three popularity concepts separate:

| Concept | Source |
| --- | --- |
| GitHub Stars | `stars` reported by the GitHub API |
| Marketplace+ Favorites | aggregate count from this optional service |
| My Favorites | your local `marketplace-favorites:v1` record |

The Marketplace+ client works fully without this service. While no endpoint is
configured, or while the service is unreachable, cards omit the community count
and the **Marketplace+ Favorites** sort falls back to GitHub-star order with a
visible note. Counts are never shown as a made-up or stale zero.

## What the service stores

- Aggregate counts keyed by the stable item id used by the client
  (`repo:owner/repo:type:entryPath`, `app:owner/repo`, `snippet:<key>`).
- A random, locally generated client id and that client's last action per item.
- Processed event ids for idempotency (pruned after 7 days).

It does not receive GitHub credentials, personal information, or browsing
history. Only item ids, `favorite`/`unfavorite` actions, and random event ids
are sent.

## Deploy

```sh
cd Apps/mpplus/server
npx wrangler deploy
```

Then set `POPULARITY_ENDPOINT` in `../index.js` to the deployed base URL, for
example:

```js
const POPULARITY_ENDPOINT = "https://mpplus-popularity.example.workers.dev";
```

Rebuild/redeploy the app. The Settings → About panel reports whether the
service is configured and how many offline changes are queued.

## API

### `GET /counts?ids=<id>,<id>,...`

Returns `{ "counts": { "<id>": 12 } }`. Unknown ids return `0`. The client
requests at most 40 ids per call, caches results for 10 minutes, deduplicates
in-flight requests per item, and never requests one count per card.

### `POST /events`

```json
{
  "clientId": "random hex id",
  "events": [
    { "id": "repo:owner/demo:extension:extension.js", "action": "favorite", "eventId": "uuid" }
  ]
}
```

Every event id is processed at most once, so retries after a dropped response
cannot inflate counts. A per-client last-action record makes `unfavorite`
reverse a previous `favorite`. Offline events are queued locally and retried on
startup and when the browser reports it is back online.

## Hardening for production

This is a small reference implementation. Before running it at scale, consider
adding rate limiting per IP, request size limits at the edge, monitoring, and a
retention policy appropriate for your jurisdiction. The Durable Object is used
so each count update is atomic.
