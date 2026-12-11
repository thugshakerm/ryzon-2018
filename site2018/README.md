# Ryzon 2018 site

The website of the 2018 private server. Its pages are 2018 roblox.com pages turned into templates: the captured HTML is kept as it was served, the per-user parts are tokens, and the lists are filled from our own data. The CSS and JavaScript are Roblox's own 2018 bundles.

## Setup

```bash
npm run fetch
npm run build
npm start
```

Then open `http://www.ryzon2018.localhost:8080`. Node 22.13 or later is needed (`node:sqlite`).

- `npm run fetch` downloads everything listed in `reference/` and checks each file against its pinned sha256. Nothing it downloads is committed: `vendor/` holds the captures, which contain other people's 2018 data.
- `npm run build` turns the captures into `vendor/templates`. It fails if the shared shell no longer reproduces each capture exactly, or if a username, user id, profile link or thumbnail from a capture is left in a template.
- `npm test` runs the tests. The app tests are skipped until fetch and build have run.

## Sources

`reference/captures.json` lists the captured pages:

| Page | Captured | Source |
|---|---|---|
| Home, Friends, Game detail | April 2018 | miikart archive, 2018 export |
| Robux | December 2018 | miikart archive, 2018 export |
| Landing (RollerCoaster) | 9 December 2018 | Common Crawl CC-MAIN-2018-51 |
| Games | 15 November 2018 | Common Crawl CC-MAIN-2018-47 |
| Login | 17 August 2018 | Common Crawl CC-MAIN-2018-34 |

- `reference/bundles.json` lists the 2018 JS and CSS bundles those pages load (all still on Roblox's CDN), each with the source files its header names.
- `reference/libs.json` lists jQuery and jQuery Migrate from ajax.aspnetcdn.com.
- `reference/assets.json` lists images the CSS needs that the CDN no longer serves, taken from a later cache of the same file names (the `site_cache.zip` in the miikart archive) or from the CDN's hashed copies.
- `vendor/missing.json` lists what is still unavailable after a fetch.

## CDN mirror

Every CDN file is stored at its original path under `vendor/cdn/<host>/` and served under that same path from our own CDN hosts. `CDN_DOMAIN` sets the CDN domain (default `cdn.<SITE_DOMAIN>`).

| Original | Served as |
|---|---|
| `https://static.rbxcdn.com/css/leanbase___…_m.css/fetch` | `https://static.<CDN_DOMAIN>/css/leanbase___…_m.css/fetch` |
| `https://js.rbxcdn.com/<md5>.js.gzip` | `https://js.<CDN_DOMAIN>/<md5>.js.gzip` |
| `https://images.rbxcdn.com/<file>` | `https://images.<CDN_DOMAIN>/<file>` |
| `https://ajax.aspnetcdn.com/ajax/…` | `https://ajax.<CDN_DOMAIN>/ajax/…` |

Pages, bundles and stylesheets are rewritten as they are served: each `*.rbxcdn.com` host becomes the matching CDN host, each `*.roblox.com` host becomes the same host on `SITE_DOMAIN`, and blog, corp, help, developer, devforum and wiki stay on Roblox. Nothing is inlined.

## The shell

The header, left navigation, footer and the scripts every signed-in page loads are one template (`vendor/templates/shell.html`), cut from the April 2018 Home, Friends and Game detail captures. The build proves the three share it byte for byte. A page supplies only its content and its own head and script slots.

Every icon sprite referenced by the April 2018 base stylesheet (`leanbase___44d3ec…`) is gone from the CDN. The shell therefore links the English December 2018 base stylesheet from the Robux capture (`leanbase___49aad2…`). Its class names are the April ones, and its sprites are still served. The swap is `SHELL_LEANBASE` in `tools/build-templates.mjs`.

## Hosts and endpoints

| Host | Paths |
|---|---|
| www | `/`, `/home`, `/newlogin`, `/login`, `/authentication/logout`, `/UserCheck/*`, `/navigation/userData`, `/navigation/friendRequestData`, `/notification-stream/notification-stream-data`, `/home/recently-visited-places`, `/user/favorites/places`, `/regex/email` |
| api | `/signup/v1` |
| auth | `/v1/login` |
| notifications | `/v2/stream-notifications/*` |
| presence | `/v1/presence/users` |
| abtesting | `/v1/enrollments` |
| realtime | SignalR 2.2 (`/notifications/negotiate`, `connect` over WebSocket, `start`, `ping`, `abort`) for `userNotificationHub` |
| ecsv2 | event pixels |

Shapes follow what the 2018 bundles read. CSRF works like Roblox's: an unsafe request without a valid `X-CSRF-TOKEN` gets a 403 that carries the token, and the bundles retry with it.
