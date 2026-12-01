# Dropbox in the Files page — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each team can show a live, writable view of its own connected Dropbox account as a DROPBOX folder on its Files page, configured entirely from the System Console.

**Architecture:** The Go server proxies the Dropbox v2 HTTP API with one Dropbox app (keys in `DropboxSettings` config) and one OAuth-connected account per team (stored in the `Systems` table). A new virtual template kind `dropbox` opens a `~dropbox` page in the file explorer, rendered by a separate small component that reuses `ExplorerItems`. Uploads go browser → server → Dropbox upload session in chunks.

**Tech Stack:** Go (`net/http`, no new dependency), Postgres via existing `SystemStore` and `TokenStore`, React/TypeScript, Jest, Go `httptest`.

**Spec:** `docs/superpowers/specs/2026-12-01-dropbox-files-design.md`

## Global Constraints

- No new Go or npm dependency.
- App Secret and refresh tokens never appear in API responses, the browser, or logs. `AppSecret` is masked with `model.FakeSetting` in `Config.Sanitize`.
- `MaxUploadSizeMB` default **10240**; independent of `FileSettings.MaxFileSize`.
- OAuth: `token_access_type=offline`; scopes `files.metadata.read files.content.read files.content.write account_info.read`; callback path `/api/v4/dropbox/oauth/complete`.
- Dropbox Business: every API call after connect sends `Dropbox-API-Path-Root: {".tag":"root","root":"<root_namespace_id>"}` when the account's `root_info.root_namespace_id` differs from `home_namespace_id`.
- Client paths are relative to the team's root folder; `..` or any escape → 400.
- Names must pass `model.IsValidDriveItemName`.
- Team endpoints: session + team member + not guest + `DropboxSettings.Enable` + team connected. Admin endpoints: `PermissionManageSystem`.
- Every write: `c.MakeAuditRecord` / `c.LogAuditRec` plus `c.Logger.Info("dropbox write", mlog.String("team_id",…), mlog.String("user_id",…), mlog.String("action",…), mlog.String("path",…))`.
- Strings in both `en.json` and `tr.json` (webapp) and `server/i18n/en.json`; run `make i18n-extract` in `server/` and `npm run i18n-extract` in `webapp/channels` after editing; fill each new server string's `description`.
- Do not touch the uncommitted personal-notes files already in the working tree; stage only files this plan names.

## Review Focus

- **Turkish / non-ASCII names** (`Şirket/Çekim ğüş.mov`): Dropbox's `Dropbox-API-Arg` header must be JSON with every non-ASCII rune escaped as `\uXXXX`, or Dropbox rejects it. Test in Task 2.
- **Path escape** (`../x`, `a/../../b`, `/abs`, `a\..\b`): rejected with 400, never reaches Dropbox. Test in Task 1.
- **Cross-team access**: a member of team A must not list team B's Dropbox or finish team B's upload id. Test in Task 4.
- **Expired or revoked token**: an expired access token is refreshed once and the call retried; a revoked refresh token (`invalid_grant`) turns into a "not connected" status (409 `app.dropbox.not_connected.app_error`), not a 500. Test in Task 2.
- **Large folders** (more than one page, `has_more: true`): listing follows `list_folder/continue` until done. Test in Task 2.

---

### Task 1: Model — settings, kind, types, path join

**Files:**
- Modify: `server/public/model/config.go` (new `DropboxSettings` struct, field on `Config`, `SetDefaults`, `Sanitize`)
- Modify: `server/public/model/team_files.go` (kind `dropbox`, virtual, allowed in `ParseTeamFilesTemplate`)
- Create: `server/public/model/dropbox.go`, `server/public/model/dropbox_test.go`
- Modify: `webapp/platform/types/src/config.ts` (`DropboxSettings` in `AdminConfig`), `webapp/platform/types/src/drive.ts` (`'dropbox'` in `TeamFilesKind`; new Dropbox types)

**Interfaces — Produces:**
```go
type DropboxSettings struct {
    Enable          *bool   `access:"integrations"`
    AppKey          *string `access:"integrations"`
    AppSecret       *string `access:"integrations"` // masked
    MaxUploadSizeMB *int64  `access:"integrations"` // default 10240
}
const TeamFilesKindDropbox = "dropbox" // virtual
type DropboxConnection struct { // stored server-side only
    TeamId, AccountId, AccountName, AccountEmail, RootNamespaceId, HomeNamespaceId, RootPath, RefreshToken, ConnectedBy string
    ConnectedAt int64
}
type DropboxConnectionStatus struct { // safe for clients (no token)
    TeamId string `json:"team_id"`; Connected bool `json:"connected"`; AccountName string `json:"account_name"`
    AccountEmail string `json:"account_email"`; RootPath string `json:"root_path"`; ConnectedAt int64 `json:"connected_at"`
}
type DropboxEntry struct {
    Name string `json:"name"`; Path string `json:"path"` /* relative to team root, "/"-separated, no leading slash */
    IsFolder bool `json:"is_folder"`; Size int64 `json:"size"`; ModifiedAt int64 `json:"modified_at"` /* ms */
}
type DropboxListing struct { Entries []*DropboxEntry `json:"entries"`; Path string `json:"path"` }
func (c *DropboxConnection) Status() *DropboxConnectionStatus
// DropboxJoinPath joins a client-relative path under root and returns the absolute Dropbox path ("" for the account root).
func DropboxJoinPath(root, rel string) (string, bool)
// DropboxRelPath is the inverse: strips root (case-insensitively, as Dropbox paths are) from a Dropbox path_display.
func DropboxRelPath(root, full string) string
```
TS: `TeamFilesKind` gains `'dropbox'`; `DropboxEntry`, `DropboxListing`, `DropboxConnectionStatus` mirror the JSON above.

- [ ] **Step 1: Write failing tests** in `dropbox_test.go`:
  - `TestDropboxJoinPath`: `("", "")→("",true)`, `("", "a/b")→("/a/b",true)`, `("/Şirket", "Çekim")→("/Şirket/Çekim",true)`, `("/Şirket/", "/x/")→("/Şirket/x",true)`; rejects (`ok=false`) `"../x"`, `"a/../../b"`, `"a/.."`, `"a\\..\\b"`, `"a/./b"` (any `.` or `..` segment), segments that fail `IsValidDriveItemName`.
  - `TestDropboxRelPath`: `("/Şirket", "/şirket/Çekim/a.mov")→"Çekim/a.mov"`, `("", "/a")→"a"`.
  - `TestParseTeamFilesTemplate` addition: `[{"name":"DROPBOX","kind":"dropbox"}]` parses and is virtual; with `children` it is invalid.
  - `TestConfigDefaultsDropbox`: after `SetDefaults`, `*Enable==false`, `*MaxUploadSizeMB==10240`; after `Sanitize`, a non-empty `AppSecret` equals `FakeSetting`.
- [ ] **Step 2: Run** `cd server && go test ./public/model -run 'Dropbox|TeamFilesTemplate' -count=1` — expect FAIL (undefined).
- [ ] **Step 3: Implement** the types and functions above; `IsVirtual()` includes `dropbox`; `ParseTeamFilesTemplate` accepts it. `DropboxJoinPath` splits on `/` and `\`, drops empty segments, rejects `.`/`..` and invalid names.
- [ ] **Step 4: Run** the same command — expect PASS. Type-check `webapp/platform/types` — expect no errors.
- [ ] **Step 5: Commit** `feat(dropbox): settings, template kind and path helpers`.

### Task 2: App — Dropbox client, connections, token cache

**Files:**
- Create: `server/channels/app/dropbox.go`, `server/channels/app/dropbox_test.go`

**Interfaces — Consumes:** Task 1 types. **Produces** (on `*App`):
```go
func (a *App) GetDropboxConnection(teamID string) (*model.DropboxConnection, *model.AppError) // nil,nil when none
func (a *App) SaveDropboxConnection(c *model.DropboxConnection) *model.AppError          // Systems key "dropbox_connection_"+teamID, JSON
func (a *App) DeleteDropboxConnection(teamID string) *model.AppError
func (a *App) ListDropboxConnectionStatuses() ([]*model.DropboxConnectionStatus, *model.AppError) // one per team, Connected=false when none
func (a *App) ListDropboxFolder(rctx request.CTX, teamID, rel string) (*model.DropboxListing, *model.AppError)
func (a *App) GetDropboxLink(rctx request.CTX, teamID, rel string) (string, *model.AppError)
func (a *App) CreateDropboxFolder(rctx request.CTX, teamID, parentRel, name string) (*model.DropboxEntry, *model.AppError)
func (a *App) RenameDropboxItem(rctx request.CTX, teamID, rel, name string) (*model.DropboxEntry, *model.AppError)
func (a *App) DeleteDropboxItems(rctx request.CTX, teamID string, rels []string) *model.AppError
func (a *App) StartDropboxUpload(rctx request.CTX, teamID, userID, parentRel, name string, size int64) (string, *model.AppError) // returns upload id
func (a *App) AppendDropboxUpload(rctx request.CTX, teamID, userID, uploadID string, offset int64, chunk io.Reader) *model.AppError
func (a *App) FinishDropboxUpload(rctx request.CTX, teamID, userID, uploadID string) (*model.DropboxEntry, *model.AppError)
```
- Package vars `dropboxAPIURL = "https://api.dropboxapi.com"`, `dropboxContentURL = "https://content.dropboxapi.com"`, `dropboxOAuthURL = "https://api.dropboxapi.com/oauth2/token"`, overridden in tests by an `httptest.Server`.
- Access tokens cached in memory per team with expiry; refresh via `grant_type=refresh_token` with AppKey/AppSecret basic auth. On 401 `expired_access_token`: refresh once and retry. On refresh `invalid_grant`: return 409 `app.dropbox.not_connected.app_error`. Deleting or re-saving a connection drops the team's cached token.
- Pending uploads held in memory: `uploadID → {teamID, userID, dropboxSessionID, fullPath, size, offset, expires}`; wrong team/user → 404 `app.dropbox.upload_not_found.app_error`; offset ≠ expected → 400. Expire after 24 h.
- `Dropbox-API-Arg` header JSON escapes every rune > 0x7E as `\uXXXX` (helper `dropboxHeaderJSON(v any) string`).
- Upload/new folder use `autorename: true`; rename uses `move_v2` with `autorename: false` (conflict → 409 `app.dropbox.conflict.app_error`); delete uses `delete_batch` and polls `delete_batch/check`.
- Size > `MaxUploadSizeMB` → 413 `app.dropbox.too_large.app_error` at start, and if offset+chunk exceeds the declared size.
- Disabled → 501 `app.dropbox.disabled.app_error`; no connection → 409 `app.dropbox.not_connected.app_error`.

- [ ] **Step 1: Write failing tests** with a fake Dropbox `httptest.Server` (records requests):
  - `TestListDropboxFolderPaginates`: fake returns `has_more:true` then a continue page; result has entries from both, `Path` relative, folders/files flagged.
  - `TestDropboxHeaderEscapesNonASCII`: `dropboxHeaderJSON({"path":"/Şirket/ğ.mov"})` contains `Ş` and no byte > 0x7E; fake server sees the decoded path `/Şirket/ğ.mov`.
  - `TestDropboxTokenRefreshOnExpiry`: first call 401 `expired_access_token`, refresh issued once, retried call succeeds.
  - `TestDropboxRevokedRefreshToken`: refresh returns 400 `invalid_grant` → AppError status 409, id `app.dropbox.not_connected.app_error`.
  - `TestDropboxPathRootHeader`: connection with root≠home namespace sends `Dropbox-API-Path-Root`; equal namespaces send none.
  - `TestDropboxUploadChunks`: start(size 10 MB) → append 2 chunks → finish; fake sees `upload_session/start`, `append_v2` with offsets 0 and len(chunk1), `finish` with `autorename:true`; append for another team or user → 404; start with size above limit → 413.
  - `TestDropboxConnectionStorage`: save → get → statuses (JSON has no refresh token) → delete → get returns nil.
  - `TestRenameDropboxConflict`: fake 409 `to/conflict` → AppError 409.
- [ ] **Step 2: Run** `cd server && go test ./channels/app -run Dropbox -count=1` — expect FAIL.
- [ ] **Step 3: Implement** `dropbox.go` per the interface and rules above; add server i18n ids used.
- [ ] **Step 4: Run** the same — expect PASS.
- [ ] **Step 5: Commit** `feat(dropbox): server client, team connections and chunked uploads`.

### Task 3: App — OAuth connect/complete

**Files:** Modify `server/channels/app/dropbox.go`; tests in `server/channels/app/dropbox_test.go`.

**Interfaces — Produces:**
```go
func (a *App) DropboxRedirectURI() string // SiteURL + "/api/v4/dropbox/oauth/complete"
func (a *App) StartDropboxOAuth(userID, teamID string) (string, *model.AppError)   // authorize URL; state saved as a Token (type "dropbox_oauth", extra {user_id, team_id}, 10 min)
func (a *App) CompleteDropboxOAuth(rctx request.CTX, userID, state, code string) (teamID string, appErr *model.AppError)
```
Complete: load and delete the token; reject if missing/expired/type mismatch/`user_id` ≠ caller (400 `app.dropbox.oauth_state.app_error`); exchange code at the OAuth URL; call `users/get_current_account` for account id, name, email, `root_info`; save the connection (keep the existing `RootPath` when reconnecting the same team).

- [ ] **Step 1: Failing tests** `TestStartDropboxOAuthURL` (URL has `client_id`, `token_access_type=offline`, `redirect_uri`, `state`, `response_type=code`), `TestCompleteDropboxOAuth` (saves connection with namespaces from fake account), `TestCompleteDropboxOAuthBadState` (unknown state, other user's state, reused state → 400).
- [ ] **Step 2: Run** `go test ./channels/app -run DropboxOAuth -count=1` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(dropbox): admin OAuth connect flow`.

### Task 4: API routes

**Files:** Create `server/channels/api4/dropbox.go`, `server/channels/api4/dropbox_test.go`; modify `server/channels/api4/api.go` (call `api.InitDropbox()`); add audit event constants next to the drive ones.

**Routes:** team (under `api.BaseRoutes.Team`, prefix `/dropbox`) — `GET items?path=`, `GET link?path=`, `POST folders {path,name}`, `POST uploads {path,name,size}` → `{upload_id}`, `POST uploads/{upload_id}?offset=` (raw body, max 16 MB per chunk), `POST uploads/{upload_id}/finish`, `PATCH items {path,name}`, `POST delete {paths}`. Admin — `GET /dropbox/connections`, `GET /dropbox/oauth/connect?team_id=` (302 to Dropbox), `GET /dropbox/oauth/complete?state=&code=` (302 to `/admin_console/integrations/dropbox?connected=<teamID>` or `?error=<id>`; use the same session-required-trust-requester wrapper other OAuth callbacks use), `PATCH /dropbox/connections/{team_id} {root_path}`, `DELETE /dropbox/connections/{team_id}`.

Team guard `requireDropboxTeam(c)`: `RequireTeamId`, team member (reuse `requireTaskTeamMember`), session user not a guest (403).

- [ ] **Step 1: Failing tests** (`Setup(t).InitBasic(t)` plus the Task 2 fake server): guest → 403; non-member → 403; member lists the team's Dropbox; member of team A finishing team B's upload id → 404; non-admin on `/dropbox/connections` → 403; admin listing contains no `refresh_token` key; path `../x` → 400.
- [ ] **Step 2: Run** `go test ./channels/api4 -run Dropbox -count=1` — FAIL.
- [ ] **Step 3: Implement** handlers; audit + info log on every write.
- [ ] **Step 4: Run** — PASS. Also `go vet ./channels/api4 ./channels/app ./public/model`.
- [ ] **Step 5: Commit** `feat(dropbox): REST endpoints`.

### Task 5: Webapp client + System Console page

**Files:**
- Modify: `webapp/platform/client/src/client4.ts`
- Create: `webapp/channels/src/components/admin_console/dropbox_settings/dropbox_settings.tsx`, `index.ts`, `dropbox_settings.test.tsx`
- Modify: `webapp/channels/src/components/admin_console/admin_definition.tsx` (Integrations > Dropbox, route `integrations/dropbox`)

**Interfaces — Produces (Client4):**
```ts
getDropboxConnections(): Promise<DropboxConnectionStatus[]>
setDropboxRootPath(teamId: string, rootPath: string): Promise<DropboxConnectionStatus>
deleteDropboxConnection(teamId: string): Promise<StatusOK>
getDropboxConnectUrl(teamId: string): string // full-page navigation target
listDropbox(teamId: string, path: string): Promise<DropboxListing>
getDropboxLink(teamId: string, path: string): Promise<{link: string}>
createDropboxFolder(teamId: string, path: string, name: string): Promise<DropboxEntry>
renameDropboxItem(teamId: string, path: string, name: string): Promise<DropboxEntry>
deleteDropboxItems(teamId: string, paths: string[]): Promise<StatusOK>
startDropboxUpload(teamId: string, path: string, name: string, size: number): Promise<{upload_id: string}>
appendDropboxUpload(teamId: string, uploadId: string, offset: number, chunk: Blob): Promise<StatusOK>
finishDropboxUpload(teamId: string, uploadId: string): Promise<DropboxEntry>
```
Page: the config fields (Enable, App Key, App Secret, Max upload size MB) through the admin definition schema; a custom block with the redirect URI and the required scopes; a teams table (team display name, account name/email or "Not connected", root folder input saved on blur, Connect / Disconnect). Disconnect asks for confirmation. `?connected=` / `?error=` query shows a success/error banner.

- [ ] **Step 1: Failing test** `dropbox_settings.test.tsx`: renders a connected and a not-connected team from mocked `getDropboxConnections`; Disconnect calls `deleteDropboxConnection` after confirm; Connect href equals `getDropboxConnectUrl(teamId)`.
- [ ] **Step 2: Run** `cd webapp/channels && npx jest src/components/admin_console/dropbox_settings` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; eslint on new files clean.
- [ ] **Step 5: Commit** `feat(dropbox): System Console page`.

### Task 6: Files page `~dropbox`

**Files:**
- Modify: `webapp/channels/src/components/file_explorer/use_team_files.ts` (`export const DROPBOX_PAGE = '~dropbox'`)
- Modify: `webapp/channels/src/components/file_explorer/file_explorer.tsx` (template root entry for kind `dropbox` → `urlFor(DROPBOX_PAGE)`; when `page === DROPBOX_PAGE` render `<DropboxExplorer>` instead of the drive body)
- Create: `webapp/channels/src/components/file_explorer/dropbox_explorer.tsx`, `use_dropbox_uploads.ts`, `dropbox_explorer.test.tsx`, `use_dropbox_uploads.test.ts`
- Modify: `webapp/channels/src/components/team_settings/team_info_tab/team_files_template.tsx` (help text lists `"dropbox"`)

**Interfaces — Consumes:** Task 5 Client4 methods; `ExplorerItems` props as they are. **Produces:** `DropboxExplorer({teamId, path, urlFor, top})` where `path` is the URL folder id (the relative Dropbox path).
- Entries: folders as `kind: 'virtual'` with `to: urlFor(DROPBOX_PAGE, entry.path)`; files as `kind: 'file'` with a synthetic `fileInfo` holding only `name`, `extension`, `size`, `update_at` so icons/size/modified columns work. Opening a file: `getDropboxLink` then `window.open(link, '_blank', 'noopener')`.
- Toolbar: Upload files, Upload folder (relative paths → create folders as needed), New folder, Rename, Delete, Refresh. Hidden: cut/copy/paste/share/trash/zip download/preview pane.
- Errors: `app.dropbox.not_connected.app_error` / `app.dropbox.disabled.app_error` → "Dropbox is not connected" (+ link to `/admin_console/integrations/dropbox` for system admins); other errors → generic error with Retry.
- `useDropboxUploads(teamId, onComplete)`: per file `startDropboxUpload` → sequential 8 MB `appendDropboxUpload` (each retried up to 3 times) → `finishDropboxUpload`; progress/cancel in the existing `ExplorerUploadPanel`.

- [ ] **Step 1: Failing tests:**
  - `dropbox_explorer.test.tsx`: lists folders and files from mocked `listDropbox`; folder link goes to `~dropbox/<path>`; clicking a file calls `getDropboxLink` and `window.open`; not-connected error shows the not-connected message; rename and delete call the client with relative paths; no Cut/Copy/Share in the context menu.
  - `use_dropbox_uploads.test.ts`: a 20 MB file sends 3 appends with offsets 0, 8388608, 16777216; one failing append is retried and succeeds; 4 failures mark the upload failed and do not call finish.
  - `file_explorer.test.tsx` addition: a layout folder of kind `dropbox` shows at the root and links to `~dropbox`.
- [ ] **Step 2: Run** `npx jest src/components/file_explorer` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; eslint and type-check clean for touched files.
- [ ] **Step 5: Commit** `feat(dropbox): DROPBOX folder in the Files page`.

### Task 7: Strings and whole-feature check

**Files:** `server/i18n/en.json`, `webapp/channels/src/i18n/en.json`, `webapp/channels/src/i18n/tr.json`.

- [ ] **Step 1:** Turkish translations for every new webapp id; `description` for every new server id; run `cd server && make i18n-extract` and `cd webapp/channels && npm run i18n-extract`. The diff must only add Dropbox ids; if the extractor drops unrelated blocks, restore them.
- [ ] **Step 2:** Run `cd server && go test ./public/model ./channels/app ./channels/api4 -run 'Dropbox|TeamFiles' -count=1` and `cd webapp/channels && npx jest src/components/file_explorer src/components/admin_console/dropbox_settings src/components/team_settings` — all PASS.
- [ ] **Step 3: Commit** `feat(dropbox): translations`.
