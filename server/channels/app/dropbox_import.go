// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/shared/mlog"
	"github.com/mattermost/mattermost/server/public/shared/request"
	"github.com/mattermost/mattermost/server/v8/channels/store"
)

// Opening or downloading a Dropbox file copies it into the team files channel drive at the same relative path, then
// the browser uses that copy (in-app preview, normal download). The copy runs in the background so multi-GB videos
// are not cut by request timeouts; the client polls its progress.

const (
	dropboxImportPrefix   = "dropbox_import_"
	dropboxImportTimeout  = 6 * time.Hour
	dropboxImportKeepDone = time.Hour
	dropboxFallbackName   = "DROPBOX"
)

var dropboxThumbnailSizes = []string{"w64h64", "w128h128", "w256h256", "w480h320", "w640h480", "w960h640", "w1024h768", "w2048h1536"}

type dropboxImportJob struct {
	mu      sync.Mutex
	state   model.DropboxImport
	teamID  string
	userID  string
	key     string // the team's file and the revision it copies
	copied  atomic.Int64
	err     *model.AppError
	expires time.Time // zero while running
}

func (j *dropboxImportJob) snapshot() (*model.DropboxImport, *model.AppError) {
	j.mu.Lock()
	defer j.mu.Unlock()
	state := j.state
	state.Copied = j.copied.Load()
	return &state, j.err
}

type dropboxCountingReader struct {
	r      io.Reader
	copied *atomic.Int64
}

func (c dropboxCountingReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.copied.Add(int64(n))
	return n, err
}

type dropboxImportRecord struct {
	Rev    string `json:"rev"`
	FileID string `json:"file_id"`
}

// dropboxImportKey names the System row remembering the last copy of a team's Dropbox file (64 characters at most).
func dropboxImportKey(teamID, relative string) string {
	sum := sha256.Sum256([]byte(teamID + "\x00" + strings.ToLower(relative)))
	return dropboxImportPrefix + hex.EncodeToString(sum[:])[:40]
}

func dropboxImportForbidden() *model.AppError {
	return model.NewAppError("Dropbox", "app.dropbox.import_forbidden.app_error", nil, "", http.StatusForbidden)
}

// openDropboxContent starts a content call (download, get_thumbnail_v2); the caller closes the body.
func (a *App) openDropboxContent(ctx context.Context, connection *model.DropboxConnection, route string, arg any) (*http.Response, *model.AppError) {
	token, appErr := a.getDropboxAccessToken(ctx, connection, "")
	if appErr != nil {
		return nil, appErr
	}
	client := *a.dropboxClient()
	client.Timeout = 0 // a body may take hours; ctx bounds it
	for attempt := 0; ; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, dropboxContentURL+"/2/files/"+route, nil)
		if err != nil {
			return nil, dropboxUnavailable()
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Dropbox-API-Arg", dropboxHeaderJSON(arg))
		setDropboxPathRoot(req, connection)
		res, err := client.Do(req)
		if err != nil {
			return nil, dropboxUnavailable()
		}
		if res.StatusCode == http.StatusOK {
			return res, nil
		}
		var failure dropboxAPIError
		_ = json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&failure)
		res.Body.Close()
		switch {
		case res.StatusCode == http.StatusUnauthorized && attempt == 0 && failure.expiredToken():
			if token, appErr = a.getDropboxAccessToken(ctx, connection, token); appErr != nil {
				return nil, appErr
			}
		case res.StatusCode == http.StatusConflict:
			return nil, model.NewAppError("Dropbox", "app.dropbox.conflict.app_error", nil, "", http.StatusConflict)
		default:
			return nil, dropboxUnavailable()
		}
	}
}

// GetDropboxThumbnail returns a JPEG thumbnail of an image or video; the caller closes it.
func (a *App) GetDropboxThumbnail(rctx request.CTX, teamID, relative, size string) (io.ReadCloser, *model.AppError) {
	connection, appErr := a.requireDropboxConnection(teamID)
	if appErr != nil {
		return nil, appErr
	}
	fullPath, appErr := dropboxPath(connection, relative, false)
	if appErr != nil {
		return nil, appErr
	}
	if !slices.Contains(dropboxThumbnailSizes, size) {
		size = "w256h256"
	}
	arg := map[string]any{
		"resource": map[string]string{".tag": "path", "path": fullPath},
		"format":   "jpeg", "size": size, "mode": "bestfit",
	}
	res, appErr := a.openDropboxContent(rctx.Context(), connection, "get_thumbnail_v2", arg)
	if appErr != nil {
		return nil, appErr
	}
	return res.Body, nil
}

// StartDropboxImport copies a Dropbox file into the team files channel at the same relative path, or returns the
// copy made of the same revision before. The copy is done when the result says so; otherwise poll GetDropboxImport.
func (a *App) StartDropboxImport(rctx request.CTX, teamID, relative string) (*model.DropboxImport, *model.AppError) {
	connection, appErr := a.requireDropboxConnection(teamID)
	if appErr != nil {
		return nil, appErr
	}
	fullPath, appErr := dropboxPath(connection, relative, false)
	if appErr != nil {
		return nil, appErr
	}
	session := rctx.Session()
	team, appErr := a.GetTeam(teamID)
	if appErr != nil {
		return nil, appErr
	}
	if team.FilesChannelId == "" || len(teamFilesFolders(team)) == 0 {
		return nil, dropboxImportForbidden()
	}
	channel, appErr := a.RequireDriveChannel(rctx, team.FilesChannelId)
	if appErr != nil {
		return nil, appErr
	}
	if channel.DeleteAt > 0 || !a.DriveCan(rctx, *session, channel, DriveCreate, nil) {
		return nil, dropboxImportForbidden()
	}

	var meta dropboxMetadata
	if appErr = a.callDropbox(rctx.Context(), connection, "get_metadata", map[string]string{"path": fullPath}, nil, &meta); appErr != nil {
		// Dropbox could not answer (down, rate limited, token revoked): open the last copy, which may be outdated.
		if appErr.Id == dropboxUnavailable().Id || appErr.Id == dropboxNotConnected().Id {
			if last, _ := a.reuseDropboxImport(rctx, *session, channel, teamID, model.DropboxRelPath(connection.RootPath, fullPath), ""); last != nil {
				last.Stale = true
				return last, nil
			}
		}
		return nil, appErr
	}
	if meta.Tag != "file" {
		return nil, model.NewAppError("Dropbox", "app.dropbox.path.app_error", nil, "", http.StatusBadRequest)
	}
	if appErr = a.checkDropboxUploadSize(meta.Size); appErr != nil {
		return nil, appErr
	}
	rel := model.DropboxRelPath(connection.RootPath, meta.PathDisplay)
	if done, appErr := a.reuseDropboxImport(rctx, *session, channel, teamID, rel, meta.Rev); done != nil || appErr != nil {
		return done, appErr
	}

	state := &a.Srv().dropbox
	key := dropboxImportKey(teamID, rel) + "@" + meta.Rev
	if job := state.findImport(func(j *dropboxImportJob) bool { return j.key == key && j.userID == session.UserId }); job != nil {
		return job.snapshot()
	}

	segments := strings.Split(rel, "/")
	parentID, drivePath, appErr := a.dropboxImportFolder(rctx, *session, team, channel, segments[:len(segments)-1])
	if appErr != nil {
		return nil, appErr
	}
	job := &dropboxImportJob{
		teamID: teamID, userID: session.UserId, key: key,
		state: model.DropboxImport{Id: model.NewId(), Path: rel, Size: meta.Size, DrivePath: drivePath},
	}
	ctx := state.addImport(job)
	a.Srv().Go(func() { a.runDropboxImport(ctx, job, connection, channel, parentID, fullPath, meta.Name) })
	return job.snapshot()
}

// GetDropboxImport reports a running or finished copy started by userID.
func (a *App) GetDropboxImport(teamID, userID, id string) (*model.DropboxImport, *model.AppError) {
	job := a.Srv().dropbox.findImport(func(j *dropboxImportJob) bool {
		return j.state.Id == id && j.teamID == teamID && j.userID == userID
	})
	if job == nil {
		return nil, model.NewAppError("Dropbox", "app.dropbox.import_not_found.app_error", nil, "", http.StatusNotFound)
	}
	return job.snapshot()
}

func (s *dropboxState) findImport(match func(*dropboxImportJob) bool) *dropboxImportJob {
	s.importsMu.Lock()
	defer s.importsMu.Unlock()
	for _, job := range s.imports {
		if match(job) {
			return job
		}
	}
	return nil
}

// addImport records job and returns the context its copy runs in, cancelled when the server stops.
func (s *dropboxState) addImport(job *dropboxImportJob) context.Context {
	s.importsMu.Lock()
	defer s.importsMu.Unlock()
	if s.importsCtx == nil {
		s.importsCtx, s.stopImports = context.WithCancel(context.Background())
	}
	now := time.Now()
	s.imports = slices.DeleteFunc(s.imports, func(j *dropboxImportJob) bool {
		j.mu.Lock()
		defer j.mu.Unlock()
		return !j.expires.IsZero() && now.After(j.expires)
	})
	s.imports = append(s.imports, job)
	return s.importsCtx
}

// StopDropboxImports cancels the running copies so shutdown does not wait for them.
func (s *Server) StopDropboxImports() {
	s.dropbox.importsMu.Lock()
	defer s.dropbox.importsMu.Unlock()
	if s.dropbox.importsCtx == nil {
		s.dropbox.importsCtx, s.dropbox.stopImports = context.WithCancel(context.Background())
	}
	s.dropbox.stopImports()
}

func (a *App) runDropboxImport(ctx context.Context, job *dropboxImportJob, connection *model.DropboxConnection, channel *model.Channel, parentID, fullPath, name string) {
	rctx := request.EmptyContext(a.Log())
	info, appErr := a.copyDropboxFile(ctx, rctx, job, connection, channel, parentID, fullPath, name)
	if appErr != nil {
		rctx.Logger().Warn("Failed to copy a Dropbox file into the team files", mlog.String("team_id", job.teamID), mlog.String("path", job.state.Path), mlog.Err(appErr))
	}
	job.mu.Lock()
	defer job.mu.Unlock()
	job.state.Done, job.state.FileInfo, job.err = true, info, appErr
	job.expires = time.Now().Add(dropboxImportKeepDone)
}

func (a *App) copyDropboxFile(ctx context.Context, rctx request.CTX, job *dropboxImportJob, connection *model.DropboxConnection, channel *model.Channel, parentID, fullPath, name string) (*model.FileInfo, *model.AppError) {
	ctx, cancel := context.WithTimeout(ctx, dropboxImportTimeout)
	defer cancel()
	res, appErr := a.openDropboxContent(ctx, connection, "download", map[string]string{"path": fullPath})
	if appErr != nil {
		return nil, appErr
	}
	defer res.Body.Close()
	var meta dropboxMetadata
	if json.Unmarshal([]byte(res.Header.Get("Dropbox-API-Result")), &meta) != nil || meta.Rev == "" {
		return nil, dropboxUnavailable()
	}
	if appErr = a.checkDropboxUploadSize(meta.Size); appErr != nil {
		return nil, appErr
	}
	limit := *a.Config().DropboxSettings.MaxUploadSizeMB << 20
	info, appErr := a.UploadFileX(rctx, channel.Id, name, dropboxCountingReader{r: res.Body, copied: &job.copied},
		UploadFileSetTeamId("noteam"), UploadFileSetUserId(job.userID), UploadFileSetTimestamp(time.Now()),
		UploadFileSetContentLength(meta.Size),
		func(t *UploadFileTask) { t.maxFileSize = limit }) // the Dropbox limit, not chat's MaxFileSize, bounds imports
	if appErr != nil {
		return nil, appErr
	}
	if info.Size != meta.Size {
		a.removeDropboxCopy(rctx, info)
		return nil, dropboxUnavailable()
	}
	if _, appErr = a.AddDriveFile(rctx, job.userID, channel, parentID, info.Id); appErr != nil {
		a.removeDropboxCopy(rctx, info)
		return nil, appErr
	}
	record, _ := json.Marshal(dropboxImportRecord{Rev: meta.Rev, FileID: info.Id})
	if err := a.Srv().Store().System().SaveOrUpdate(&model.System{Name: dropboxImportKey(job.teamID, job.state.Path), Value: string(record)}); err != nil {
		rctx.Logger().Warn("Failed to remember a Dropbox copy", mlog.Err(err)) // the copy is fine; the next open copies again
	}
	saved, err := a.Srv().Store().FileInfo().Get(info.Id) // AddDriveFile may have renamed it
	if err != nil {
		return info, nil
	}
	return saved, nil
}

func (a *App) removeDropboxCopy(rctx request.CTX, info *model.FileInfo) {
	for _, p := range []string{info.Path, info.PreviewPath, info.ThumbnailPath} {
		if p != "" {
			if appErr := a.RemoveFile(p); appErr != nil {
				rctx.Logger().Warn("Failed to remove a partial Dropbox copy", mlog.String("path", p), mlog.Err(appErr))
			}
		}
	}
	if err := a.Srv().Store().FileInfo().PermanentDelete(rctx, info.Id); err != nil {
		rctx.Logger().Warn("Failed to remove a partial Dropbox copy", mlog.String("file_id", info.Id), mlog.Err(err))
	}
}

// reuseDropboxImport returns the earlier copy of rel when it holds revision rev (any revision when rev is ""), is
// still in the drive and the session may read it.
func (a *App) reuseDropboxImport(rctx request.CTX, session model.Session, channel *model.Channel, teamID, rel, rev string) (*model.DropboxImport, *model.AppError) {
	system, err := a.Srv().Store().System().GetByName(dropboxImportKey(teamID, rel))
	if nf := new(store.ErrNotFound); errors.As(err, &nf) {
		return nil, nil
	} else if err != nil {
		return nil, model.NewAppError("Dropbox", "app.dropbox.store.app_error", nil, "", http.StatusInternalServerError).Wrap(err)
	}
	var record dropboxImportRecord
	if json.Unmarshal([]byte(system.Value), &record) != nil || (rev != "" && record.Rev != rev) {
		return nil, nil
	}
	item, err := a.Srv().Store().DriveItem().GetByFileId(record.FileID)
	if err != nil || item.DeleteAt > 0 || item.ChannelId != channel.Id {
		return nil, nil
	}
	folderPath, appErr := a.driveFolderPath(channel, item.ParentId)
	if appErr != nil {
		return nil, nil
	}
	v, appErr := a.driveViewerFor(rctx, session, channel)
	if appErr != nil {
		return nil, appErr
	}
	if visible, _ := v.access(folderPath); !visible {
		return nil, nil
	}
	info, err := a.Srv().Store().FileInfo().Get(record.FileID)
	if err != nil || info.DeleteAt > 0 {
		return nil, nil
	}
	return &model.DropboxImport{Path: rel, Size: info.Size, Copied: info.Size, Done: true, DrivePath: driveNames(folderPath), FileInfo: info}, nil
}

func driveNames(folderPath []*model.DriveItem) string {
	names := make([]string, len(folderPath))
	for i, f := range folderPath {
		names[i] = f.Name
	}
	return strings.Join(names, "/")
}

// dropboxImportFolder finds or creates the drive folder for a Dropbox file whose folders are dirs. The first folder
// must be a real top folder of the team template (the Files root shows nothing else) that every member sees and may
// write; every folder below is matched by name, ignoring case, or created. When that path cannot be used (a virtual
// top folder such as DROPBOX or PRODUCTION, an admin-only or read-only one, no matching top folder, or a folder the
// session may not write), the copy goes below the first plain or projects top folder with the default access,
// inside a folder named after the template's DROPBOX folder, still mirroring the whole Dropbox path. That folder
// does not depend on who opens the file, so everyone reuses one copy.
func (a *App) dropboxImportFolder(rctx request.CTX, session model.Session, team *model.Team, channel *model.Channel, dirs []string) (string, string, *model.AppError) {
	folders := teamFilesFolders(team)
	if len(dirs) > 0 {
		i := slices.IndexFunc(folders, func(f *model.TeamFilesFolder) bool {
			return dropboxSharedTop(f) && strings.EqualFold(f.Name, dirs[0])
		})
		if i >= 0 {
			if id, names, appErr := a.dropboxEnsureFolders(rctx, session, channel, folders[i].Id, dirs[1:]); id != "" || appErr != nil {
				return id, folders[i].Name + names, appErr
			}
		}
	}
	dropboxName := dropboxFallbackName
	if i := slices.IndexFunc(folders, func(f *model.TeamFilesFolder) bool { return f.Kind == model.TeamFilesKindDropbox }); i >= 0 {
		dropboxName = folders[i].Name
	}
	i := slices.IndexFunc(folders, func(f *model.TeamFilesFolder) bool {
		return dropboxSharedTop(f) && f.Kind != model.TeamFilesKindLibrary
	})
	if i < 0 {
		return "", "", dropboxImportForbidden()
	}
	id, names, appErr := a.dropboxEnsureFolders(rctx, session, channel, folders[i].Id, append([]string{dropboxName}, dirs...))
	if id == "" && appErr == nil {
		return "", "", dropboxImportForbidden()
	}
	return id, folders[i].Name + names, appErr
}

// dropboxSharedTop reports whether shared Dropbox copies may go below top: a real folder every member sees and writes.
func dropboxSharedTop(top *model.TeamFilesFolder) bool {
	return !top.IsVirtual() && top.Id != "" && top.Access == model.TeamFilesAccessDefault
}

// dropboxEnsureFolders walks dirs below parentID, creating the missing ones; it returns "" when the session may not
// write where it must. A folder is created only where the session may write, so below it everything can be.
func (a *App) dropboxEnsureFolders(rctx request.CTX, session model.Session, channel *model.Channel, parentID string, dirs []string) (string, string, *model.AppError) {
	var names strings.Builder
	for _, name := range dirs {
		children, err := a.Srv().Store().DriveItem().GetChildren(channel.Id, parentID, driveListLimit)
		if err != nil {
			return "", "", driveStoreError("dropboxEnsureFolders", err)
		}
		i := slices.IndexFunc(children, func(c *model.DriveItem) bool {
			return c.IsFolder() && c.MirrorOf == "" && strings.EqualFold(c.Name, name)
		})
		if i >= 0 {
			parentID = children[i].Id
			names.WriteString("/" + children[i].Name)
			continue
		}
		if !a.DriveCanCreateIn(rctx, session, channel, parentID) {
			return "", "", nil
		}
		item, appErr := a.CreateDriveFolder(rctx, session.UserId, channel, parentID, driveSafeName(name), model.DriveRules{})
		if appErr != nil {
			return "", "", appErr
		}
		parentID = item.Id
		names.WriteString("/" + item.Name)
	}
	if !a.DriveCanCreateIn(rctx, session, channel, parentID) {
		return "", "", nil
	}
	return parentID, names.String(), nil
}
