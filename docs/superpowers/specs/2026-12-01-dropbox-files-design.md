# Dropbox in the Files page — design

## Intent

The company keeps its files in Dropbox. Each team should reach its Dropbox files from the Files page,
under a **DROPBOX** folder, without leaving the app or signing in to Dropbox themselves. Different teams
may use different Dropbox accounts.

## Goals

- Everything is set from the **System Console** (no env vars, no server shell): the Dropbox app keys, the
  upload size limit, and which Dropbox account each team is connected to.
- **Per team:** a system admin connects a Dropbox account to a team. Teams may share an account (connect
  the same one) or use different ones. A team with no connection shows no Dropbox contents.
- The Files page shows a DROPBOX top folder that lists the team's live Dropbox contents: browse folders,
  open and download files.
- Every team member can **upload, create folders, rename and delete** there.
- Uploads of **several GB** work; the limit is set in the System Console.
- Changes made in Dropbox itself show up on the next listing; changes made here show up in Dropbox.

## Non-goals (first version)

- No copy of Dropbox files into Mattermost storage, no sync job.
- No per-department or per-folder rules inside DROPBOX (every team member sees and changes everything).
- No move/copy within DROPBOX, no drag between DROPBOX and the team's own folders, no zip download of a
  Dropbox folder, no Dropbox search from the Files search box.
- No in-app preview or thumbnails of Dropbox files.
- No per-user Dropbox accounts; no company-wide default account that teams inherit.
- Team admins do not connect accounts themselves; only system admins do.

## Anti-goals

- The App Secret or any refresh token must never reach the browser or the logs.
- A Dropbox outage or a disconnected account must not break the rest of the Files page: only the
  DROPBOX folder shows an error.
- One team must never see or change another team's Dropbox through this feature.
- Deleting here must stay recoverable: Dropbox's own deleted-files history is the safety net.

## Constraints

- In Dropbox, every action appears under the connected account's name. Our server logs who did what.
- Uploads of several GB through Coolify's proxy: a single long request would hit body-size limits and
  timeouts, so uploads go in chunks.
- If an account is a Dropbox Business team, team folders live in the team space; calls must use the
  account's root namespace (`Dropbox-API-Path-Root`) or team folders are invisible.
- Production runs on Coolify; nothing may need extra containers or privileges.

## Approaches considered

1. **Server proxies the Dropbox API (chosen).** The server calls Dropbox on behalf of each member using
   the team's connected account. Fits the existing virtual folder kinds and the explorer; no extra
   infrastructure.
2. rclone mount of Dropbox as a disk. Needs FUSE in Docker and a mount service on Coolify, one mount per
   team; fragile, fails silently as an empty folder. Rejected.
3. Copy + two-way sync. Writes would need conflict handling, and storage doubles. Rejected.

The user chose 1, asked that settings live in the admin panel, that the account be per team, and that
uploads of a few GB be allowed with the limit set in the admin panel.

## Design

### Settings (System Console > Integrations > Dropbox)

Global, in the server config (`DropboxSettings`):

- `Enable` (bool)
- `AppKey`, `AppSecret` — one Dropbox app (created by the admin in the Dropbox App Console) is used to
  connect every team's account. The secret is masked like other secrets in the console and API.
- `MaxUploadSizeMB` — largest file members may upload to Dropbox; default 10240 (10 GB). Independent of
  `FileSettings.MaxFileSize`.
- The page shows the OAuth redirect URI to paste into the Dropbox app, and the scopes to enable:
  `files.metadata.read`, `files.content.read`, `files.content.write`, `account_info.read`.

Per team, on the same console page: a table of all teams with, for each, the connected account
("Connected as <account name / email>" or "Not connected"), an optional **root folder** (e.g. `/Şirket`;
empty = the account root), and **Connect** / **Disconnect** buttons.

Connect flow (OAuth code flow, `token_access_type=offline`): Connect sends the admin to Dropbox's
authorize page with our callback `/api/v4/dropbox/oauth/complete` and a state token bound to the admin's
session and the team id; the callback exchanges the code with App Key + Secret, stores the team's
connection, and returns to the console page. Only system admins can start it or disconnect.

Per-team connections are stored server-side, not in config.json: refresh token, account id and display
name, root namespace id, root folder, connected-by user, connect time. *(Builder's call: the existing
`Systems` key-value table, one key per team, e.g. `dropbox_connection_<teamId>`, so no migration; the
refresh token never leaves the server.)* Access tokens are kept in memory per team and refreshed from the
refresh token when they expire.

### Files page

- New template folder kind `dropbox` (virtual, like `production` / `channels`): an admin adds it to the
  team's Files template in Team Settings and names it, e.g. DROPBOX.
- The explorer opens it as a new template page (`~dropbox`), where the folder id in the URL is the
  Dropbox path relative to the team's root folder.
- Listing shows folders and files with name, size and modified time (icons by file type). Opening a file
  opens a short-lived Dropbox link (`get_temporary_link`) in a new tab, where the browser shows images,
  video and PDF itself; downloads do not stream through our server.
- Toolbar/context menu in DROPBOX: upload (files and folders), new folder, rename, delete. Move, copy,
  share and the trash view are hidden there.
- If Dropbox is disabled or the team has no connection, the folder shows "Dropbox is not connected"
  (system admins get a link to the console page).

### Uploads (chunked, several GB)

The browser splits each file into chunks (e.g. 8 MB) and sends them one at a time to our server, which
appends each chunk to a Dropbox upload session (`upload_session/start`, `append_v2`, `finish`). The
server holds no more than one chunk in memory. A failed chunk is retried a few times by the browser
before the upload is marked failed; uploads are not resumable after a page reload. The size limit is
checked before the session starts and again on finish. Progress shows in the existing upload panel.

### Server API

All team endpoints require a session, team membership (not guests), Dropbox enabled, and the team being
connected.

- `GET  /api/v4/teams/{team_id}/dropbox/items?path=` → listing (follows Dropbox pagination cursors)
- `GET  /api/v4/teams/{team_id}/dropbox/link?path=` → temporary link for one file
- `POST /api/v4/teams/{team_id}/dropbox/folders` {path, name}
- `POST /api/v4/teams/{team_id}/dropbox/uploads` {path, name, size} → upload id (size checked)
- `POST /api/v4/teams/{team_id}/dropbox/uploads/{upload_id}?offset=` (chunk body)
- `POST /api/v4/teams/{team_id}/dropbox/uploads/{upload_id}/finish`
- `PATCH /api/v4/teams/{team_id}/dropbox/items` {path, name} → rename
- `POST /api/v4/teams/{team_id}/dropbox/delete` {paths}
- System admin: `GET /api/v4/dropbox/connections` (status per team, no secrets),
  `GET /api/v4/dropbox/oauth/connect?team_id=`, `GET /api/v4/dropbox/oauth/complete`,
  `PATCH /api/v4/dropbox/connections/{team_id}` {root_path}, `DELETE /api/v4/dropbox/connections/{team_id}`

Paths from the client are joined under the team's root folder and cleaned; any `..` or path escaping the
root is rejected. An upload id is bound to the team and user that started it. Names follow the existing
`IsValidDriveItemName` rule. Name clashes on upload/new folder use Dropbox's autorename.

Every write writes an audit record (existing `LogAuditRec` pattern) and an info line through the request
logger with team, user, action and Dropbox path, so admins can find who changed what in System Console >
Server Logs. *(Builder's call; no new table.)*

## Left to the builder

- Exact console page layout and wording (Turkish and English strings in i18n).
- Dropbox HTTP client shape (plain `net/http` to the Dropbox v2 API; no new dependency unless an official
  Go SDK is clearly smaller).
- How the explorer's entries/actions are gated for the `~dropbox` page, following how `~shared` works.
- Chunk size and retry count.
- Tests: server unit tests against a fake Dropbox HTTP server (listing, path escape rejection, team
  isolation, rename, delete, chunked upload and size limit, token refresh, OAuth state check); webapp
  tests for the `~dropbox` page and the console page.

## Update 2026-12-02: previews, Download, and a copy in our Files

The user asked for in-app previews, a direct Download, and that a Dropbox file opened or downloaded also
lands in the team's own Files at the same relative path. Opening a Dropbox file must never open a new tab.
This replaces the non-goals "no copy into Mattermost storage" and "no in-app preview or thumbnails".

- **Thumbnails:** `GET /teams/{team_id}/dropbox/thumbnail?path=&size=` proxies Dropbox `get_thumbnail_v2`
  (JPEG). The list shows them for images and videos, and the preview pane shows a larger one. When
  Dropbox has none, the file icon is shown.
- **Copy to Files:** `POST /teams/{team_id}/dropbox/imports {path}` streams `/2/files/download` into the
  file store (never fully in memory) as a normal FileInfo in the team files channel, added with
  `AddDriveFile`. The copy runs in the background so multi-GB videos are not cut by request timeouts. The
  client polls `GET .../dropbox/imports/{id}` for progress. Running copies are cancelled when the server
  stops. The size limit is `DropboxSettings.MaxUploadSizeMB`, not chat's `MaxFileSize`.
- **Same relative path:** the first Dropbox folder must match a real top folder of the team template
  (ignoring case), because the Files root shows only template folders. Each folder below it is matched by
  name, ignoring case, or created.
- **Fallback:** if the path cannot be used (a virtual top folder such as DROPBOX or PRODUCTION, no
  matching top folder, a file at the Dropbox root, or a folder the member may not write), the copy goes
  below the first plain or projects top folder the member can write. It lands in a folder named after
  the template's DROPBOX folder, still mirroring the whole Dropbox path, e.g.
  `05_PROJECTS/08_DROPBOX/02_PRODUCTION/EP01/x.mov`. The library is skipped.
- **Reuse:** a System row per team and path (`dropbox_import_<hash>`) remembers the Dropbox `rev` and the
  FileInfo of the last copy. Opening the same revision again reuses that copy while it is still in the
  drive and visible to the member. A new revision is copied again next to the old one (`name (2).ext`).
- **Open** copies (or reuses), then opens the standard file preview modal: images, the video player and
  PDFs. **Download** copies, then starts the normal attachment download. The temporary-link route and its
  new-tab code are gone.
