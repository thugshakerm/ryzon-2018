# Ryzon 2018 site

The website of the 2018 private server. Its pages are 2018 roblox.com pages turned into templates: the captured HTML is kept as it was served, the per-user parts are tokens, and the lists are filled from our own data. The CSS and JavaScript are Roblox's own 2018 bundles.

## Setup

```bash
npm run fetch
npm run build
npm start
```

The whole setup, with the game server and the web client, is in [SETUP.md](../SETUP.md). Settings go in `.env` (copied from `.env.example`), which `npm start`, `npm run check`, `npm run hosts` and `npm run staff` all read. Node 22.13 or later is needed (`node:sqlite`).

- `npm run hosts` prints the `/etc/hosts` lines for a domain without DNS, such as `ryzon18.test`. `src/hostnames.js` is the list. A real domain needs wildcard DNS for `*.<domain>`, `*.cdn.<domain>` and `*.api.<domain>`, plus `versioncompatibility.api.<domain>.<domain>`.
- `npm run check` tests every part of an installation and says what is missing.
- `npm run fetch` downloads everything listed in `reference/` and checks each file against its pinned sha256. Nothing it downloads is committed: `vendor/` holds the captures, which contain other people's 2018 data.
- `npm run build` turns the captures into `vendor/templates`. It fails if the shared shell no longer reproduces each capture exactly, or if a username, user id, profile link or thumbnail from a capture is left in a template.
- `npm test` runs the tests. The app tests are skipped until fetch and build have run.

## Sources

`reference/captures.json` lists the captured pages. A 2018 capture is used wherever one exists; the rest are from 2017.

| Pages | Captured | Source |
|---|---|---|
| Home, Friends, Game detail | April 2018 | miikart archive, 2018 export |
| Robux (app view) | December 2018 | miikart archive, 2018 export |
| Login, Games, Catalog, items (hat, limited, shirt, gear), Bundle, Badge, Game Pass, Library item, Profile, Player and Group search, Builders Club, Roblox badges | August to December 2018 | Common Crawl CC-MAIN-2018-34, -47 and -51 |
| Group page (Roblox's new design, footer ©2018) with its own CSS and scripts | 16 February 2019, the earliest copy in any public archive. The crawls from November 2018 to January 2019 only have the older design | Common Crawl CC-MAIN-2019-09 |
| Order page | December 2018 | Common Crawl |
| Create | November 2018 | Common Crawl |
| Avatar editor, Inventory, Favorites, Messages, Settings, Develop, Money, Buy Robux, Terms, Privacy | 2017 | hamblo archive, a 2017 browser cache |

`tools/add-captures.py` pins a new capture and the bundles it loads.

These were not in any archive, so they are ours, in the style of the pages around them: Send New Message, Report Abuse, Create Group, Create New Place, Configure Place, creating or configuring badges and game passes, and the box that uploads shirts, T-shirts, pants and decals with its Configure page. `src/pages/nav.css` is also ours: Roblox's December 2018 stylesheet opens the left navigation only from 1688 pixels wide, and this opens it from 1145.

- `reference/bundles.json` lists the 2018 JS and CSS bundles those pages load (all still on Roblox's CDN), each with the source files its header names.
- `reference/libs.json` lists jQuery and jQuery Migrate from ajax.aspnetcdn.com.
- `reference/assets.json` lists images the CSS needs that the CDN no longer serves, taken from a later cache of the same file names (the `site_cache.zip` in the miikart archive) or from the CDN's hashed copies.
- `reference/places.json` lists Roblox's default Baseplate, which every new place and the first game start from. It is an untouched Studio save from March 2019 at the latest (no copy dated 2018 is public), shipped as a test file in an old release of the `rbx_xml` package. `src/baseplate.js` also serves it in place of the handmade baseplates earlier versions wrote, unless they were edited.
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

## Ryzon branding

- `tools/brand.mjs` (part of `npm run build`) writes the Ryzon wordmarks to `vendor/brand`, under the CDN paths the 2018 stylesheets ask for. The R and the tilted O come from the captured 2018 logo; the Y, Z and N are drawn there to the same height and weight. `cdnHost` serves these before the mirror.
- `reference/brand` holds the pictures shown when a link is shared.
- `src/brand.js` renames what people read when a template or bundle is loaded. It leaves the scripts' `Roblox` object, real Roblox store links and catalog item names alone, and replaces the trademark line with a "not affiliated" line.

## The shell

The header, left navigation, footer and the scripts every signed-in page loads are one template (`vendor/templates/shell.html`), cut from the April 2018 Home, Friends and Game detail captures. The build proves the three share it byte for byte. A page supplies only its content and its own head and script slots.

Every icon sprite referenced by the April 2018 base stylesheet (`leanbase___44d3ec…`) is gone from the CDN. The shell therefore links the English December 2018 base stylesheet from the Robux capture (`leanbase___49aad2…`). Its class names are the April ones, and its sprites are still served. The swap is `SHELL_LEANBASE` in `tools/build-templates.mjs`.

## Landing page

The signed-out front page is ours, not Roblox's: a plain white page with a Log In and a Sign Up form (`src/landing.js`, `src/pages/landing.css`, `src/pages/landing.js`). `/login` and `/newlogin` lead to it, and after logging in you land on the page you first asked for.

## Signed-out visitors

`src/gate.js` refuses everything to visitors without an account, on every host, unless it is on its short list: the landing page with its own files, and the log in and sign up calls. Pages lead to the landing page and everything else answers 401, so a new page or endpoint is private from the start.

- Game servers have no account. They send `RCC_ACCESS_KEY` with every request, and are refused without it.
- Link previews (Discord, Twitter and so on) and search engines get an empty 403, and `robots.txt` refuses crawlers.
- The CDN hosts stay open to browsers, because fonts and scripts there are loaded without cookies. They hold Roblox's 2018 styles, scripts and pictures, and the parts of 3D models under unguessable names.

## Modules

| File | What it does |
|---|---|
| `src/pages.js`, `realpages.js`, `collection.js` | routes and data for the captured pages |
| `src/avatar.js`, `thumbnails.js`, `models.js` | avatar editor API, pictures and 3D models |
| `src/groups.js`, `grouppages.js` | groups, ranks, wall, join requests, Group Admin |
| `src/groupapi.js` | Roblox's `groups`, `thumbnails` and related APIs, which the group page's own Angular app calls |
| `src/products.js`, `productpages.js`, `productservices.js` | badges and game passes: storage, pages, in-game calls |
| `src/creator.js` | Develop, Library, places and uploads |
| `src/forums.js`, `src/forumpages.js` | The forum: threads, posts, unread state, search; and its pages |
| `src/creations.js`, `creationpages.js` | shirts, T-shirts, pants and decals made by players |
| `src/messages.js`, `settings.js`, `infopages.js` | inbox, account settings and documents |
| `src/economy.js`, `market.js`, `trading.js` | Robux, limiteds, resales, trades, the catalog and the Money and trade endpoints |
| `src/reports.js` | abuse reports from the site and from inside games |

Badges are free. A game pass costs what its creator sets on its Configure page (0 is free), and it can be bought on the site or inside the game. No real money is handled anywhere.

### Free Robux and Builders Club

Buy Robux and the Builders Club page are Roblox's, with every price replaced by Free, and the order page is Roblox's December 2018 one without its card and address fields (`src/upgrades.js`). An order adds 400 to 10,000 Robux, 10% more for members, and can add a membership. There is no limit on orders. A membership stays until it is changed or cancelled on the Builders Club page, and the first one pays the 100 Robux signing bonus once. It also sets how many groups someone can be in: 5 without Builders Club, then 10, 20 and 100. Creating a group needs Builders Club.

`npm run reports` prints the latest abuse reports (`npm run reports -- 200` for more). In-game ones include the chat log the RCC sends.

## Economy and trading

- `reference/limiteds.json` (`tools/limiteds.mjs`) lists 1,779 real limiteds made before 2019, and `reference/prices.json` (`tools/prices.mjs`) the prices of the other catalog items. A limited whose original price Roblox no longer publishes sells at its recent average price.
- A limited is sold until its stock runs out, then only by resellers. Resales pay the seller 70% after a hold, and move the recent average price by a tenth of the difference.
- Trades take up to 4 items a side, plus Robux worth at most half of the items offered with it. Robux in a trade lose 30%. Offers expire after 4 days, and both players need Builders Club. The items are checked again when a trade is accepted.
- An item that costs Robux or is limited can only be worn by someone who owns it.
- The Money page, the Trade Request dialog, the item page and its scripts are Roblox's. The trade window (`src/pages/trade.*`) was never captured: its stylesheet, button art and item cards are Roblox's, the markup and script are rebuilt from them.

| Variable | Default | |
| --- | --- | --- |
| `STARTING_ROBUX` | 0 | Robux given to a new account |
| `DEFAULT_MEMBERSHIP` | 1 | 0 none, 1 Builders Club, 2 Turbo, 3 Outrageous |
| `LIMITED_STOCK_SCALE` | 0.01 | share of Roblox's real stock, at least 3 copies |
| `SALE_PENDING_MINUTES` | 3 | how long a sale is held |

The stock scale is only read when a limited is first added to the database. `node tools/economy.mjs` gives Robux and memberships, changes a limited's price and stock, and releases new ones.

## Pictures and 3D

`THUMBNAIL_RCC_URL` points at a second RCCService that only renders avatars and places; without it they show a placeholder. Results are kept in `THUMBNAIL_DIR` until the avatar or place changes. The 3D button gets its model from the same RCC (`OBJ` output), split into parts named by their MD5 and served from `t0` to `t7.<CDN_DOMAIN>`, where Roblox's viewer looks for them. Catalog pictures come from Roblox's thumbnail service.

## Site content and settings

| Setting | Default | Holds |
|---|---|---|
| `SITE_AS_APP` | `off` | `on` opens pages inside the 2018 app instead of the regular website |
| `VOICE_CHAT` | `on` | `off` turns voice chat off for everyone |
| `NEWS_FILE` | `data/news.json` | `[{"title", "url"}]` for Blog News on Home; `terms.txt` and `privacy.txt` beside it are the Terms of Use and Privacy Policy (`# ` starts a heading) |
| `GAME_DIR` | `game` | `places/`, badge and pass pictures in `products/`, uploaded clothing and decals in `creations/`, `chatfilter.txt` |
| `EMBLEM_DIR` | `data/emblems` | group emblems |
| `ASSET_CACHE_DIR` | `data/assets` | assets fetched from Roblox, in the version that was current at the end of 2018 |
| `DB_PATH` | `data/site2018.sqlite` | accounts and everything else |
| `SITE_SECRET` | random at each start | set it, or CSRF tokens change on every restart |
| `TLS_PORT` | none | a second port, normally 443. The game server calls the site over https, and the site answers with its own certificate. Not needed behind a proxy that serves 443 |
| `TRUST_PROXY` | off | `1` takes the visitor's address from `X-Forwarded-For`, for the signup limit. Only set it behind a proxy |
| `RELAY_TLS_CERT`, `RELAY_TLS_KEY` | made in `KEYS_DIR` | the certificate the game client is given for https calls |

The public address must have no port (`PUBLIC_PORT=80` or `443`, with a proxy in front): the 2018 engine only loads assets and thumbnails from addresses without one.

## Admin panel

Staff open `/admin` (the Admin link in the sidebar). It is its own page, not part of the 2018 shell, and its design is ours. Make the first owner from the command line, then use the Staff page:

```bash
npm run -s staff <username> owner
```

| Role | Can do |
| --- | --- |
| Moderator | overview, analytics, users, reports, pending assets, bans, games |
| Administrator | also Robux, items, membership, passwords, limiteds, news and pages, the staff log |
| Owner | also staff roles |

- Every user has a file with their profile, activity, punishments, reports, transactions, items, trades, friends, groups, games and sessions. Staff can only act on people below their own role.
- A ban signs the user out of everything they do: the site shows Roblox's 2018 Disabled Account page (the wording for temporary bans is from a 2015 capture), with the Offensive Item staff typed in, if any, and the RCC gets its own `EvictPlayer` request, so they leave the game at once.
- News and the Terms, Privacy, About, Jobs, Parents and Help pages are written on News & Pages and kept in the news file.
- Staff get Roblox's Administrator badge on their profile, and Roblox's admin icon in the in-game player list. The 2018 client gives that icon to members of Roblox's own admin group (1200769), so the site answers that one group check with the staff list. As on Roblox, it also colours their name in chat and lets them use the free camera (Shift+P).

## Copying from Roblox

Administrators and owners open Copy from Roblox in the admin panel. It is a live mirror of Roblox's catalog, drawn with the 2018 catalog's own markup and stylesheets (`leanbase` and the catalog's `page` bundle, inside a shadow root so they don't mix with the panel's styles). The status tags, the Made In filter, Select Several and the box that opens on a click are ours.

- Click an item, choose On Sale, Offsale, Limited or Limited U, set the name, description, price and quantity, and add it. Select Several does the same for many items at once, with their own names.
- A tag on each card shows how the item is sold here. Clicking it again changes that, for items that came with the site too. A limited stays limited, but it can be taken off sale and its price and quantity can change.
- An empty price uses Roblox's. An empty quantity is a hundredth of Roblox's stock.
- Only kinds of items that existed in 2018 are listed. An item whose 3D file is in a newer format is refused, and its box says why.
- Paste IDs or links takes a list, Queue shows what is being added, and On Ryzon lists every copied item with its details.
- Images, sounds, meshes, decals, models and animations can be pasted too. They are saved as files, so games can use them under the same ID.
- Opening an item's box already downloads its files, so adding it takes well under a second in most cases. The queue adds four items at a time and goes on after a restart. Roblox doesn't give out every file without an account, and those items fail with that reason.
- Roblox allows about 12 searches a minute. Pages are kept for a day in the `roblox_pages` table and refreshed in the background, and the categories load quietly once the page is open.

Items are drawn by the pictures RCCService with its own scripts (`Hat`, `Gear`, `Shirt`, `Pants`, `Head`, `Decal`, `Package`), once at 1680 pixels and then shrunk for every size (`item` in `src/thumbnails.js`). `/asset-thumbnail-3d/json` and `/bundle-thumbnail-3d/json` are the 3D views. The site draws the catalog in the background 20 seconds after it starts. Until a picture is ready, and for single body parts and T-shirts, Roblox's own picture is shown. Jobs use `BatchJobEx`: with `OpenJobEx` the engine crashed after a few dozen renders.

The code is `src/roblox.js` (Roblox's API), `src/copier.js` (the queue), `src/admincopy.js` (the pages) and `src/pages/mirror.js` and `mirror.css` (the catalog in the browser).

Animations are drawn by the engine's own `AvatarAnimation.lua` and `AnimationManifest.lua` on the orange 2018 mannequin (`src/mannequin.js`). Its shirt and trousers are our own drawings in `reference/mannequin`, with the Ryzon wordmark. Packs use Roblox's MrGrey model through `Package.lua`.

## Pending assets

### Clothing and decals

Develop > Shirts, T-Shirts, Pants and Decals each have an upload box. Shirts and pants must be 585 by 559 PNGs, and the box links to Roblox's own 2017-2018 templates with the Ryzon wordmark on them (`tools/brand.mjs`). T-shirts and decals can be any PNG up to 4 MB.

- An upload stays private until staff approve it on Pending Assets. Blocking it later takes it out of the catalog and out of games.
- Creating shirts and pants, and selling anything, needs Builders Club. The lowest price is 5 Robux for shirts and pants and 2 for T-shirts.
- A sale pays the creator 70%, held for `SALE_PENDING_MINUTES` like a limited's resale.
- Decals are free copies and stay out of the catalog. Their Configure page shows the image ID to use in a game.
- Each player can upload 30 pictures a day.

Uploaded game thumbnails, badge and game pass icons and group emblems start as `InReview`. Until staff approve them on Pending Assets, everyone gets Roblox's own in-review picture instead, or the blocked one if they were refused (`src/assetreview.js`). The states are the ones in the 2018 bundles (`thumbnailResponseStatuses`); the two pictures come from Roblox's current stylesheet, which still has the same `icon-in-review` and `icon-blocked` classes. The engine gets a plain placeholder, because it cannot draw SVG. Pictures uploaded before reviews existed count as approved.

## Phones

Roblox's newer pages fit phones by themselves. Its older ones (Develop, Money, Group Admin, Report Abuse, Membership, the avatar editor) were fixed at 970 pixels wide, so `src/pages/phone.css` narrows them below 768 pixels. That stylesheet is ours, and it changes nothing on a desktop.

## Forum

`/Forum/Default.aspx`, linked from the sidebar. The page structure, wording, forum names and numbers, 25 threads or posts a page, and the `ShowForum.aspx?ForumID=`, `ShowPost.aspx?PostID=` addresses are from Roblox's own forum pages, archived between June and November 2017. Roblox closed its forum in December 2017.

- Its stylesheet (`/Forum/skins/default/style/default.css`) was not in any archive, so `src/pages/forum.css` is ours: the link colours are from the 2012 version, the table colours from `MainCSS`. The thread icons are Roblox's from 2011, because the 2017 PNGs are lost too.
- New Thread, Reply and MyForums were never captured, so those pages are ours in the same style.
- A player can post every 15 seconds and 60 times an hour. Posts go through the chat filter (`chatfilter.txt`).
- Staff can pin, lock and delete. Each action goes in the staff log. Report Abuse sends the post to the admin panel's Reports.
- The forums themselves are listed at the top of `src/forums.js`.

## Library and Create

`/develop/library` is the Library tab of Roblox's Develop page. Its cards use Roblox's own catalog card styles, but the card list was never captured, so its layout is ours. It lists approved decals and any models, audio, meshes or plugins in the catalog.

`/create` is Roblox's Create page from November 2018. The developers' quotes and earnings figures are left out, because they were about Roblox, and the Studio download is replaced by Create New Place.

## Presence

A user is in game while a game server says so, and online while a page of theirs is connected to `realtime` or for 2 minutes after their last request. Friends are told at once through the `PresenceNotifications` events that the 2018 home page listens for. In the 2018 code, offline has no icon.

In-game status needs a game server's report. In-Studio status comes from the signed-in player's own `api` calls (`/presence/register-game-presence?locationType=Studio`, repeated within 3 minutes, and `/presence/register-absence`). No Studio is shipped yet, so nothing sends them today.

## Chat and parties

The Chat & Party box is Roblox's June 2017 chat module, templates and stylesheet, running on the 2018 bundles (the 2018 site loaded chat from a separate address that is gone). `tools/build-templates.mjs` puts its container and scripts into the shell and writes `vendor/templates/chat.css`, with the February 2018 icon sheet in place of the two older sheets that no longer exist. Roblox's message sound is gone too, so a silent clip stands in; add `Chat/sound/chatsound.mp3` to the `static.rbxcdn.com` mirror and rebuild to bring sound back.

`src/chat.js` is the server side: `chat.<domain>` (`/v2/*`, `/v1.0/party/*`) plus `/chat/data`, `/friends/list`, `/presence/users` and `/thumbnail/place` on www. The `chat` name must resolve like the other subdomains. Only friends can chat, both need chat turned on in Privacy Settings, and blocked players can't. Messages hold 160 characters, groups 6 people, and only a group's creator can remove others. Parties live in memory, so a restart ends them. When a party's leader enters a game, one open tab of each member follows once; Join Game goes there again. A chat report includes the last 10 messages.

## Links

No page links to or loads anything from Roblox. `src/links.js` points Roblox's blog, help, corporate and store links at local pages or removes them, and every page has a Content-Security-Policy that only allows this site's own domain.

## Hosts and endpoints

| Host | Paths |
|---|---|
| www | the pages, `/`, `/home`, `/newlogin`, `/login`, `/authentication/logout`, `/UserCheck/*`, `/navigation/userData`, `/navigation/friendRequestData`, `/notification-stream/notification-stream-data`, `/home/recently-visited-places`, `/user/favorites/places`, `/regex/email` |
| api | `/signup/v1` |
| auth | `/v1/login` |
| notifications | `/v2/stream-notifications/*` |
| presence | `/v1/presence/users` |
| chat | `/v2/*` conversations and messages, `/v1.0/party/*` |
| abtesting | `/v1/enrollments` |
| realtime | SignalR 2.2 (`/notifications/negotiate`, `connect` over WebSocket, `start`, `ping`, `abort`) for `userNotificationHub` |
| ecsv2 | event pixels |

Shapes follow what the 2018 bundles read. CSRF works like Roblox's: an unsafe request without a valid `X-CSRF-TOKEN` gets a 403 that carries the token, and the bundles retry with it.

## Games

Games run on Roblox's own 2018 RCCService (`../rcc2018`). The site keeps it busy over SOAP (`RCC_URL`, default `http://127.0.0.1:64989/`):

- Every way into a game opens the web client: `src/pages/play.js` replaces the desktop launcher's functions, and `/games/start?placeId=` or `?userId=` (join that player, if their privacy settings allow it) redirects to it.
- `/Game/PlaceLauncher.ashx?request=RequestGame&placeId=` (signed in) starts a `GameServer` job for the place the first time (`OpenJobEx` with the JSON job the 0.366 RCC expects, `src/game.js`) on a free port from `GAME_PORTS` (53640-53700) and answers status 0 until the RCC has it, then status 2 with the join script URL.
- `/Game/Join.ashx?jobId=` is the join script, signed like Roblox's (`--rbxsig%<sig>%` over `\r\n` + the JSON, SHA-1 with the 1024-bit key). Its `ClientTicket` is signed with the same key, the way the RCC checks it.
- `/asset/?id=` serves places from `game/places/<id>.rbxlx`; `api` `/v1.1/avatar-fetch/` is the character appearance.
- Voice chat: `src/voice.js` passes sound between the players of one game server on `/voice-relay` (www). Players turn it on under Settings › Privacy; it is off by default and only for players of 13 or older. Players who blocked each other don't hear each other. Nothing is recorded.
- The signing keys are made on first start in `data/keys` (`KEYS_DIR`). The web client gets the public keys with its config and puts them in the engine in place of Roblox's; `rcc2018/tools/patch.py` does the same in `RCCService.exe`.
- The RCC only trusts roblox.com and robloxlabs.com hosts, so `patch.py` puts the site's domain in place of robloxlabs.com. The domain must be 14 characters or fewer (`ryzon18.test` locally).

## Game services

`src/gameservices.js` answers the web calls the 2018 game server and client make: data stores (`gamepersistence.<domain>`: get, set, increment, update, remove and ordered pages), the old player data blobs, the chat filter, friends, follows, blocks, product info and place checks.

- Forgot Password (`src/recovery.js`) emails a one-use link that lasts an hour, through the mail server in `MAIL_HOST`, `MAIL_PORT` (587, or 465 for TLS from the start), `MAIL_USER`, `MAIL_PASSWORD` and `MAIL_FROM`. Without them, or when an email fails, the request appears in the admin panel under Password Resets, where staff can make a reset link by hand. Only accounts with an email saved in Settings can be found by email.
- Group Admin (`src/groupadmin.js`) is Roblox's 2019 page with Roblox's own script. Its Social Links tab is left out because groups here have no links.
- Group funds (`src/groupfunds.js`): shirts, T-shirts, pants, game passes and games can belong to a group (Develop > Group Creations). A sale pays 70% to the group after the same hold as any sale. Revenue shows the totals and every sale. Payouts pays members once, or gives up to 20 members a share of every sale; a member who leaves loses theirs. The owner decides which ranks may create items, manage items, manage games and spend the funds, on the Roles tab.
- `RCC_ACCESS_KEY` must equal the RCC's `AccessKey` registry value. Data stores and the chat filter refuse every call without it, and refuse everything when it isn't set.
- `game/places/<id>.json` (`name`, `description`, `creatorId`, `creatorName`) describes the place in `game/places/<id>.rbxlx`.
- `game/chatfilter.txt`, one word or phrase per line, is hidden in chat. Without it nothing is filtered.

## The app as the website (off by default)

Everyone gets the regular website, and leaving a game returns to the game's page. With `SITE_AS_APP=on`, signed-in visitors get Roblox's 2018 mobile app instead, in its phone layout on phones and its tablet layout at desktop size on computers (`/app`, see `webclient2018`). `src/appsite.js` decides: opening any page sends the browser to `/app?open=<page>`, and the page shows inside the app under its blue bar. The admin panel, the trade window, `/play` and phones are left out, and so is everything when the client isn't built.

- `/home?classic=1` opens the classic website for the rest of the browser session, and `/app` goes back.
- A page inside the app (`Sec-Fetch-Dest: iframe`) loses its header, sidebar, chat and footer (`src/pages/framed.css`) and Roblox's frame-buster. `src/pages/framed.js` stands in for the app's `Roblox.Hybrid` bridge, so Chat buttons open the app's own chat.
- The bell opens `/notification-stream`, Roblox's notification stream in its in-app mode. `src/notifications.js` stores friend requests, accepted requests and private messages, and the unread count shows on the app's bell and the classic site's.
- A phone that can't start the engine goes to the mobile web pages (`?classic=1`) instead. The game page is its phone layout, as in the 2018 app.
- `src/appapi.js` answers the lists only the app asks for: game sorts, lists, pictures and friend activity.
- `RCCKickDuplicatePlayersOnJoin` is on, so reloading the page in a game lets the player back in at once.
