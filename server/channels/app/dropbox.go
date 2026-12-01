// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/shared/request"
	"github.com/mattermost/mattermost/server/v8/channels/store"
)

const (
	dropboxConnectionPrefix = "dropbox_connection_"
	DropboxMaxChunkSize     = 16 << 20
	dropboxUploadLifetime   = 24 * time.Hour
)

var (
	dropboxAPIURL     = "https://api.dropboxapi.com"
	dropboxContentURL = "https://content.dropboxapi.com"
	dropboxOAuthURL   = "https://api.dropboxapi.com/oauth2/token"
	dropboxHTTPClient = &http.Client{
		Timeout: 60 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
)

type dropboxState struct {
	client    *http.Client
	teams     sync.Map // team ID -> *dropboxTeamState
	uploadsMu sync.Mutex
	uploads   map[string]*dropboxUpload
}

type dropboxTeamState struct {
	sync.Mutex
	token        dropboxAccessToken
	refreshToken string
}

// SetDropboxHTTPTransportForTests redirects only this server's Dropbox calls.
func (s *Server) SetDropboxHTTPTransportForTests(transport http.RoundTripper) {
	client := *dropboxHTTPClient
	client.Transport = transport
	s.dropbox.client = &client
}

func (a *App) dropboxClient() *http.Client {
	if client := a.Srv().dropbox.client; client != nil {
		return client
	}
	return dropboxHTTPClient
}

func (s *dropboxState) team(teamID string) *dropboxTeamState {
	team, _ := s.teams.LoadOrStore(teamID, &dropboxTeamState{})
	return team.(*dropboxTeamState)
}

type dropboxAccessToken struct {
	value  string
	expiry time.Time
}

type dropboxChunk struct {
	offset int64
	size   int64
	digest [sha256.Size]byte
}

type dropboxUpload struct {
	mu         sync.Mutex
	connection model.DropboxConnection
	userID     string
	sessionID  string
	fullPath   string
	size       int64
	offset     int64
	lastChunk  dropboxChunk
	expires    time.Time
	finished   bool
}

func dropboxUnavailable() *model.AppError {
	return model.NewAppError("Dropbox", "app.dropbox.upstream.app_error", nil, "", http.StatusBadGateway)
}

func dropboxNotConnected() *model.AppError {
	return model.NewAppError("Dropbox", "app.dropbox.not_connected.app_error", nil, "", http.StatusConflict)
}

func (a *App) GetDropboxConnection(teamID string) (*model.DropboxConnection, *model.AppError) {
	system, err := a.Srv().Store().System().GetByName(dropboxConnectionPrefix + teamID)
	var notFound *store.ErrNotFound
	if errors.As(err, &notFound) {
		return nil, nil
	}
	if err != nil {
		return nil, model.NewAppError("Dropbox", "app.dropbox.store.app_error", nil, "", http.StatusInternalServerError)
	}
	var connection model.DropboxConnection
	if json.Unmarshal([]byte(system.Value), &connection) != nil {
		return nil, model.NewAppError("Dropbox", "app.dropbox.store.app_error", nil, "", http.StatusInternalServerError)
	}
	return &connection, nil
}

func (a *App) SaveDropboxConnection(connection *model.DropboxConnection) *model.AppError {
	team := a.Srv().dropbox.team(connection.TeamId)
	team.Lock()
	defer team.Unlock()
	return a.saveDropboxConnection(connection, team)
}

// saveDropboxConnection requires the team's lock.
func (a *App) saveDropboxConnection(connection *model.DropboxConnection, team *dropboxTeamState) *model.AppError {
	value, err := json.Marshal(connection)
	if err != nil {
		return model.NewAppError("Dropbox", "app.dropbox.store.app_error", nil, "", http.StatusInternalServerError)
	}
	if err = a.Srv().Store().System().SaveOrUpdate(&model.System{
		Name: dropboxConnectionPrefix + connection.TeamId, Value: string(value),
	}); err != nil {
		return model.NewAppError("Dropbox", "app.dropbox.store.app_error", nil, "", http.StatusInternalServerError)
	}
	team.token = dropboxAccessToken{}
	team.refreshToken = ""
	return nil
}

func (a *App) SetDropboxRootPath(teamID, path string) (*model.DropboxConnectionStatus, *model.AppError) {
	root, ok := model.DropboxJoinPath("", path)
	if !ok {
		return nil, model.NewAppError("Dropbox", "app.dropbox.path.app_error", nil, "", http.StatusBadRequest)
	}
	team := a.Srv().dropbox.team(teamID)
	team.Lock()
	defer team.Unlock()
	connection, appErr := a.GetDropboxConnection(teamID)
	if appErr != nil {
		return nil, appErr
	}
	if connection == nil {
		return nil, dropboxNotConnected()
	}
	connection.RootPath = root
	if appErr = a.saveDropboxConnection(connection, team); appErr != nil {
		return nil, appErr
	}
	return connection.Status(), nil
}

func (a *App) DeleteDropboxConnection(teamID string) *model.AppError {
	team := a.Srv().dropbox.team(teamID)
	team.Lock()
	defer team.Unlock()
	if _, err := a.Srv().Store().System().PermanentDeleteByName(dropboxConnectionPrefix + teamID); err != nil {
		return model.NewAppError("Dropbox", "app.dropbox.store.app_error", nil, "", http.StatusInternalServerError)
	}
	team.token = dropboxAccessToken{}
	team.refreshToken = ""
	return nil
}

func (a *App) ListDropboxConnectionStatuses() ([]*model.DropboxConnectionStatus, *model.AppError) {
	teams, err := a.Srv().Store().Team().GetAll()
	if err != nil {
		return nil, model.NewAppError("Dropbox", "app.dropbox.store.app_error", nil, "", http.StatusInternalServerError)
	}
	statuses := make([]*model.DropboxConnectionStatus, 0, len(teams))
	for _, team := range teams {
		if team.DeleteAt != 0 {
			continue
		}
		connection, appErr := a.GetDropboxConnection(team.Id)
		if appErr != nil {
			return nil, appErr
		}
		if connection == nil {
			statuses = append(statuses, &model.DropboxConnectionStatus{TeamId: team.Id})
		} else {
			statuses = append(statuses, connection.Status())
		}
	}
	return statuses, nil
}

func (a *App) requireDropboxConnection(teamID string) (*model.DropboxConnection, *model.AppError) {
	if !*a.Config().DropboxSettings.Enable {
		return nil, model.NewAppError("Dropbox", "app.dropbox.disabled.app_error", nil, "", http.StatusNotImplemented)
	}
	connection, appErr := a.GetDropboxConnection(teamID)
	if appErr != nil {
		return nil, appErr
	}
	if connection == nil {
		return nil, dropboxNotConnected()
	}
	return connection, nil
}

func dropboxHeaderJSON(value any) string {
	raw, _ := json.Marshal(value)
	var header strings.Builder
	for _, r := range string(raw) {
		switch {
		case r <= 0x7e:
			header.WriteRune(r)
		case r <= 0xffff:
			fmt.Fprintf(&header, `\u%04x`, r)
		default:
			high, low := utf16.EncodeRune(r)
			fmt.Fprintf(&header, `\u%04x\u%04x`, high, low)
		}
	}
	return header.String()
}

type dropboxOAuthToken struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
	Error        string `json:"error"`
}

func (a *App) exchangeDropboxToken(ctx context.Context, form url.Values) (*dropboxOAuthToken, *model.AppError) {
	settings := a.Config().DropboxSettings
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, dropboxOAuthURL, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, dropboxUnavailable()
	}
	req.SetBasicAuth(*settings.AppKey, *settings.AppSecret)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := a.dropboxClient().Do(req)
	if err != nil {
		return nil, dropboxUnavailable()
	}
	defer res.Body.Close()

	var token dropboxOAuthToken
	if json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&token) != nil {
		return nil, dropboxUnavailable()
	}
	if token.Error == "invalid_grant" && form.Get("grant_type") == "refresh_token" {
		return nil, dropboxNotConnected()
	}
	if res.StatusCode != http.StatusOK || token.AccessToken == "" {
		return nil, dropboxUnavailable()
	}
	return &token, nil
}

func (a *App) getDropboxAccessToken(ctx context.Context, connection *model.DropboxConnection, expired string) (string, *model.AppError) {
	team := a.Srv().dropbox.team(connection.TeamId)
	team.Lock()
	defer team.Unlock()
	if team.refreshToken == connection.RefreshToken && team.token.value != expired && time.Now().Before(team.token.expiry) {
		return team.token.value, nil
	}
	token, appErr := a.exchangeDropboxToken(ctx, url.Values{
		"grant_type": {"refresh_token"}, "refresh_token": {connection.RefreshToken},
	})
	if appErr != nil {
		team.token = dropboxAccessToken{}
		return "", appErr
	}
	team.refreshToken = connection.RefreshToken
	team.token = dropboxAccessToken{
		value: token.AccessToken, expiry: time.Now().Add(time.Duration(token.ExpiresIn)*time.Second - 30*time.Second),
	}
	return token.AccessToken, nil
}

type dropboxAPIError struct {
	Summary string `json:"error_summary"`
	Error   struct {
		Tag           string `json:".tag"`
		CorrectOffset *int64 `json:"correct_offset"`
	} `json:"error"`
}

// sendDropbox sends an RPC or a content upload. Errors never include headers or
// response bodies, which may contain credentials or account data.
func (a *App) sendDropbox(ctx context.Context, endpoint, token string, connection *model.DropboxConnection, arg any, chunk *bytes.Reader, result any) (int, dropboxAPIError, *model.AppError) {
	var body io.Reader
	var failure dropboxAPIError
	contentType := "application/json"
	if chunk != nil {
		body = chunk
		contentType = "application/octet-stream"
	} else if arg != nil {
		data, err := json.Marshal(arg)
		if err != nil {
			return 0, failure, dropboxUnavailable()
		}
		body = bytes.NewReader(data)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, body)
	if err != nil {
		return 0, failure, dropboxUnavailable()
	}
	if body != nil {
		req.Header.Set("Content-Type", contentType)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if chunk != nil {
		req.Header.Set("Dropbox-API-Arg", dropboxHeaderJSON(arg))
	}
	if connection != nil && connection.RootNamespaceId != "" && connection.RootNamespaceId != connection.HomeNamespaceId {
		req.Header.Set("Dropbox-API-Path-Root", dropboxHeaderJSON(map[string]string{".tag": "root", "root": connection.RootNamespaceId}))
	}

	res, err := a.dropboxClient().Do(req)
	if err != nil {
		return 0, failure, dropboxUnavailable()
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		_ = json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&failure)
		return res.StatusCode, failure, nil
	}
	if result != nil {
		if err = json.NewDecoder(res.Body).Decode(result); err != nil {
			return 0, failure, dropboxUnavailable()
		}
	} else {
		_, _ = io.Copy(io.Discard, res.Body)
	}
	return http.StatusOK, failure, nil
}

// A non-nil chunk, including an empty one, selects the content upload protocol.
func (a *App) callDropbox(ctx context.Context, connection *model.DropboxConnection, route string, arg any, chunk []byte, result any) *model.AppError {
	token, appErr := a.getDropboxAccessToken(ctx, connection, "")
	if appErr != nil {
		return appErr
	}
	for attempt := 0; ; attempt++ {
		host := dropboxAPIURL
		var reader *bytes.Reader
		if chunk != nil {
			host = dropboxContentURL
			reader = bytes.NewReader(chunk)
		}
		status, failure, appErr := a.sendDropbox(ctx, host+"/2/files/"+route, token, connection, arg, reader, result)
		if appErr != nil || status == http.StatusOK {
			return appErr
		}
		if status == http.StatusUnauthorized && attempt == 0 &&
			(failure.Error.Tag == "expired_access_token" || strings.HasPrefix(failure.Summary, "expired_access_token/")) {
			token, appErr = a.getDropboxAccessToken(ctx, connection, token)
			if appErr != nil {
				return appErr
			}
			continue
		}
		if status == http.StatusConflict {
			if cursor, ok := arg.(dropboxUploadCursorArg); ok && route == "upload_session/append_v2" &&
				failure.Error.Tag == "incorrect_offset" && failure.Error.CorrectOffset != nil &&
				*failure.Error.CorrectOffset == cursor.Cursor.Offset+int64(len(chunk)) {
				// Dropbox accepted the previous attempt before its response was lost.
				return nil
			}
			return model.NewAppError("Dropbox", "app.dropbox.conflict.app_error", nil, "", http.StatusConflict)
		}
		return dropboxUnavailable()
	}
}

func dropboxPath(connection *model.DropboxConnection, relative string, allowRoot bool) (string, *model.AppError) {
	full, ok := model.DropboxJoinPath(connection.RootPath, relative)
	if !ok || strings.HasPrefix(relative, "/") || strings.HasPrefix(relative, "\\") ||
		(!allowRoot && full == connection.RootPath) {
		return "", model.NewAppError("Dropbox", "app.dropbox.path.app_error", nil, "", http.StatusBadRequest)
	}
	return full, nil
}

func dropboxChildPath(parent, name string) (string, *model.AppError) {
	if !model.IsValidDriveItemName(name) {
		return "", model.NewAppError("Dropbox", "app.dropbox.path.app_error", nil, "", http.StatusBadRequest)
	}
	return parent + "/" + name, nil
}

type dropboxMetadata struct {
	Tag            string    `json:".tag"`
	Name           string    `json:"name"`
	PathDisplay    string    `json:"path_display"`
	Size           int64     `json:"size"`
	ServerModified time.Time `json:"server_modified"`
}

func (m dropboxMetadata) entry(root string) *model.DropboxEntry {
	entry := &model.DropboxEntry{
		Name: m.Name, Path: model.DropboxRelPath(root, m.PathDisplay),
		IsFolder: m.Tag == "folder", Size: m.Size,
	}
	if !m.ServerModified.IsZero() {
		entry.ModifiedAt = m.ServerModified.UnixMilli()
	}
	return entry
}

func (a *App) ListDropboxFolder(rctx request.CTX, teamID, relative string) (*model.DropboxListing, *model.AppError) {
	connection, appErr := a.requireDropboxConnection(teamID)
	if appErr != nil {
		return nil, appErr
	}
	fullPath, appErr := dropboxPath(connection, relative, true)
	if appErr != nil {
		return nil, appErr
	}
	listing := &model.DropboxListing{
		Path: model.DropboxRelPath(connection.RootPath, fullPath), Entries: []*model.DropboxEntry{},
	}
	route, arg := "list_folder", map[string]string{"path": fullPath}
	for {
		var page struct {
			Entries []dropboxMetadata `json:"entries"`
			Cursor  string            `json:"cursor"`
			HasMore bool              `json:"has_more"`
		}
		if appErr = a.callDropbox(rctx.Context(), connection, route, arg, nil, &page); appErr != nil {
			return nil, appErr
		}
		for _, entry := range page.Entries {
			listing.Entries = append(listing.Entries, entry.entry(connection.RootPath))
		}
		if !page.HasMore {
			return listing, nil
		}
		if page.Cursor == "" {
			return nil, dropboxUnavailable()
		}
		route, arg = "list_folder/continue", map[string]string{"cursor": page.Cursor}
	}
}

func (a *App) GetDropboxLink(rctx request.CTX, teamID, relative string) (string, *model.AppError) {
	connection, appErr := a.requireDropboxConnection(teamID)
	if appErr != nil {
		return "", appErr
	}
	fullPath, appErr := dropboxPath(connection, relative, false)
	if appErr != nil {
		return "", appErr
	}
	var result struct {
		Link string `json:"link"`
	}
	if appErr = a.callDropbox(rctx.Context(), connection, "get_temporary_link", map[string]string{"path": fullPath}, nil, &result); appErr != nil {
		return "", appErr
	}
	link, err := url.Parse(result.Link)
	if err != nil || link.Scheme != "https" || link.Host == "" {
		return "", dropboxUnavailable()
	}
	return result.Link, nil
}

func (a *App) CreateDropboxFolder(rctx request.CTX, teamID, parentRel, name string) (*model.DropboxEntry, *model.AppError) {
	connection, appErr := a.requireDropboxConnection(teamID)
	if appErr != nil {
		return nil, appErr
	}
	parent, appErr := dropboxPath(connection, parentRel, true)
	if appErr != nil {
		return nil, appErr
	}
	fullPath, appErr := dropboxChildPath(parent, name)
	if appErr != nil {
		return nil, appErr
	}
	var result struct{ Metadata dropboxMetadata }
	if appErr = a.callDropbox(rctx.Context(), connection, "create_folder_v2", map[string]any{"path": fullPath, "autorename": true}, nil, &result); appErr != nil {
		return nil, appErr
	}
	// create_folder_v2 returns FolderMetadata without a union tag.
	result.Metadata.Tag = "folder"
	return result.Metadata.entry(connection.RootPath), nil
}

func (a *App) RenameDropboxItem(rctx request.CTX, teamID, relative, name string) (*model.DropboxEntry, *model.AppError) {
	connection, appErr := a.requireDropboxConnection(teamID)
	if appErr != nil {
		return nil, appErr
	}
	fullPath, appErr := dropboxPath(connection, relative, false)
	if appErr != nil {
		return nil, appErr
	}
	newPath, appErr := dropboxChildPath(strings.TrimRight(path.Dir(fullPath), "/"), name)
	if appErr != nil {
		return nil, appErr
	}
	var result struct{ Metadata dropboxMetadata }
	arg := map[string]any{"from_path": fullPath, "to_path": newPath, "autorename": false}
	if appErr = a.callDropbox(rctx.Context(), connection, "move_v2", arg, nil, &result); appErr != nil {
		return nil, appErr
	}
	return result.Metadata.entry(connection.RootPath), nil
}

func (a *App) DeleteDropboxItems(rctx request.CTX, teamID string, rels []string) *model.AppError {
	connection, appErr := a.requireDropboxConnection(teamID)
	if appErr != nil {
		return appErr
	}
	if len(rels) == 0 {
		return model.NewAppError("Dropbox", "app.dropbox.path.app_error", nil, "", http.StatusBadRequest)
	}
	entries := make([]map[string]string, 0, len(rels))
	for _, relative := range rels {
		fullPath, pathErr := dropboxPath(connection, relative, false)
		if pathErr != nil {
			return pathErr
		}
		entries = append(entries, map[string]string{"path": fullPath})
	}
	for len(entries) > 0 {
		count := min(len(entries), 1000)
		if appErr = a.deleteDropboxBatch(rctx.Context(), connection, entries[:count]); appErr != nil {
			return appErr
		}
		entries = entries[count:]
	}
	return nil
}

func (a *App) deleteDropboxBatch(ctx context.Context, connection *model.DropboxConnection, entries []map[string]string) *model.AppError {
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	type batchResult struct {
		Tag     string `json:".tag"`
		JobID   string `json:"async_job_id"`
		Entries []struct {
			Tag string `json:".tag"`
		} `json:"entries"`
	}
	var result batchResult
	if appErr := a.callDropbox(ctx, connection, "delete_batch", map[string]any{"entries": entries}, nil, &result); appErr != nil {
		return appErr
	}
	if result.Tag == "async_job_id" {
		arg := map[string]string{"async_job_id": result.JobID}
		for {
			result = batchResult{}
			if appErr := a.callDropbox(ctx, connection, "delete_batch/check", arg, nil, &result); appErr != nil {
				return appErr
			}
			if result.Tag != "in_progress" {
				break
			}
			select {
			case <-ctx.Done():
				return dropboxUnavailable()
			case <-time.After(time.Second):
			}
		}
	}
	if result.Tag != "complete" || len(result.Entries) != len(entries) {
		return dropboxUnavailable()
	}
	for _, entry := range result.Entries {
		if entry.Tag != "success" {
			return model.NewAppError("Dropbox", "app.dropbox.conflict.app_error", nil, "", http.StatusConflict)
		}
	}
	return nil
}

func (a *App) checkDropboxUploadSize(size int64) *model.AppError {
	if size < 0 {
		return dropboxUploadOffsetError()
	}
	maxMB := *a.Config().DropboxSettings.MaxUploadSizeMB
	if maxMB < 0 || size > 0 && (size-1)/(1<<20) >= maxMB {
		return model.NewAppError("Dropbox", "app.dropbox.too_large.app_error", nil, "", http.StatusRequestEntityTooLarge)
	}
	return nil
}

func (a *App) StartDropboxUpload(rctx request.CTX, teamID, userID, parentRel, name string, size int64) (string, *model.AppError) {
	connection, appErr := a.requireDropboxConnection(teamID)
	if appErr != nil {
		return "", appErr
	}
	if appErr = a.checkDropboxUploadSize(size); appErr != nil {
		return "", appErr
	}
	parent, appErr := dropboxPath(connection, parentRel, true)
	if appErr != nil {
		return "", appErr
	}
	fullPath, appErr := dropboxChildPath(parent, name)
	if appErr != nil {
		return "", appErr
	}
	var session struct {
		ID string `json:"session_id"`
	}
	if appErr = a.callDropbox(rctx.Context(), connection, "upload_session/start", map[string]bool{"close": false}, []byte{}, &session); appErr != nil {
		return "", appErr
	}
	if session.ID == "" {
		return "", dropboxUnavailable()
	}
	state := &a.Srv().dropbox
	now := time.Now()
	uploadID := model.NewId()
	state.uploadsMu.Lock()
	defer state.uploadsMu.Unlock()
	if state.uploads == nil {
		state.uploads = make(map[string]*dropboxUpload)
	}
	for id, upload := range state.uploads {
		if !now.Before(upload.expires) {
			delete(state.uploads, id)
		}
	}
	state.uploads[uploadID] = &dropboxUpload{
		connection: *connection, userID: userID, sessionID: session.ID,
		fullPath: fullPath, size: size, expires: now.Add(dropboxUploadLifetime),
	}
	return uploadID, nil
}

func (a *App) findDropboxUpload(teamID, userID, uploadID string) *dropboxUpload {
	state := &a.Srv().dropbox
	state.uploadsMu.Lock()
	defer state.uploadsMu.Unlock()
	upload := state.uploads[uploadID]
	if upload == nil || upload.connection.TeamId != teamID || upload.userID != userID {
		return nil
	}
	if !time.Now().Before(upload.expires) {
		delete(state.uploads, uploadID)
		return nil
	}
	return upload
}

// DropboxUploadPath returns the path for auditing after checking upload ownership.
func (a *App) DropboxUploadPath(teamID, userID, uploadID string) string {
	if upload := a.findDropboxUpload(teamID, userID, uploadID); upload != nil {
		return model.DropboxRelPath(upload.connection.RootPath, upload.fullPath)
	}
	return ""
}

func dropboxUploadNotFound() *model.AppError {
	return model.NewAppError("Dropbox", "app.dropbox.upload_not_found.app_error", nil, "", http.StatusNotFound)
}

func (a *App) checkDropboxUpload(upload *dropboxUpload) *model.AppError {
	if upload.finished || !time.Now().Before(upload.expires) {
		return dropboxUploadNotFound()
	}
	connection, appErr := a.requireDropboxConnection(upload.connection.TeamId)
	if appErr != nil {
		return appErr
	}
	if *connection != upload.connection {
		return dropboxUploadNotFound()
	}
	return nil
}

func dropboxUploadOffsetError() *model.AppError {
	return model.NewAppError("Dropbox", "app.dropbox.offset.app_error", nil, "", http.StatusBadRequest)
}

type dropboxUploadCursor struct {
	SessionID string `json:"session_id"`
	Offset    int64  `json:"offset"`
}

type dropboxUploadCursorArg struct {
	Cursor dropboxUploadCursor `json:"cursor"`
}

func (a *App) AppendDropboxUpload(rctx request.CTX, teamID, userID, uploadID string, offset int64, chunk io.Reader) *model.AppError {
	upload := a.findDropboxUpload(teamID, userID, uploadID)
	if upload == nil {
		return dropboxUploadNotFound()
	}
	upload.mu.Lock()
	defer upload.mu.Unlock()
	if appErr := a.checkDropboxUpload(upload); appErr != nil {
		return appErr
	}
	replay := offset != upload.offset
	last := upload.lastChunk
	if replay && (last.size == 0 || last.offset != offset) {
		return dropboxUploadOffsetError()
	}
	limit := min(DropboxMaxChunkSize, upload.size-upload.offset)
	if replay {
		limit = last.size
	}
	data, err := io.ReadAll(io.LimitReader(chunk, limit+1))
	if err != nil || len(data) == 0 {
		return dropboxUploadOffsetError()
	}
	if int64(len(data)) > limit {
		if replay {
			return dropboxUploadOffsetError()
		}
		return model.NewAppError("Dropbox", "app.dropbox.too_large.app_error", nil, "", http.StatusRequestEntityTooLarge)
	}
	received := dropboxChunk{offset: offset, size: int64(len(data)), digest: sha256.Sum256(data)}
	if last.size != 0 && last.offset == offset && received != last {
		return dropboxUploadOffsetError()
	}
	if replay {
		// The previous append succeeded but its acknowledgement may have been lost.
		return nil
	}
	// Remember attempted bytes even if Dropbox's acknowledgement fails to arrive.
	upload.lastChunk = received
	arg := dropboxUploadCursorArg{Cursor: dropboxUploadCursor{SessionID: upload.sessionID, Offset: offset}}
	if appErr := a.callDropbox(rctx.Context(), &upload.connection, "upload_session/append_v2", arg, data, nil); appErr != nil {
		return appErr
	}
	upload.offset += int64(len(data))
	return nil
}

func (a *App) FinishDropboxUpload(rctx request.CTX, teamID, userID, uploadID string) (*model.DropboxEntry, *model.AppError) {
	upload := a.findDropboxUpload(teamID, userID, uploadID)
	if upload == nil {
		return nil, dropboxUploadNotFound()
	}
	upload.mu.Lock()
	defer upload.mu.Unlock()
	if appErr := a.checkDropboxUpload(upload); appErr != nil {
		return nil, appErr
	}
	if appErr := a.checkDropboxUploadSize(upload.size); appErr != nil {
		return nil, appErr
	}
	if upload.offset != upload.size {
		return nil, dropboxUploadOffsetError()
	}
	arg := map[string]any{
		"cursor": dropboxUploadCursor{SessionID: upload.sessionID, Offset: upload.offset},
		"commit": map[string]any{"path": upload.fullPath, "autorename": true, "mode": "add"},
	}
	var metadata dropboxMetadata
	if appErr := a.callDropbox(rctx.Context(), &upload.connection, "upload_session/finish", arg, []byte{}, &metadata); appErr != nil {
		return nil, appErr
	}
	upload.finished = true
	state := &a.Srv().dropbox
	state.uploadsMu.Lock()
	delete(state.uploads, uploadID)
	state.uploadsMu.Unlock()
	return metadata.entry(upload.connection.RootPath), nil
}

const (
	dropboxOAuthTokenType = "dropbox_oauth"
	dropboxOAuthLifetime  = 10 * time.Minute
	dropboxOAuthScopes    = "files.metadata.read files.content.read files.content.write account_info.read"
)

type dropboxOAuthState struct {
	UserID    string `json:"user_id"`
	SessionID string `json:"session_id"`
	TeamID    string `json:"team_id"`
}

func (a *App) DropboxRedirectURI() string {
	return strings.TrimRight(a.GetSiteURL(), "/") + "/api/v4/dropbox/oauth/complete"
}

func (a *App) checkDropboxOAuthConfig() *model.AppError {
	settings := a.Config().DropboxSettings
	if !*settings.Enable {
		return model.NewAppError("Dropbox", "app.dropbox.disabled.app_error", nil, "", http.StatusNotImplemented)
	}
	if strings.TrimSpace(*settings.AppKey) == "" || strings.TrimSpace(*settings.AppSecret) == "" || a.GetSiteURL() == "" {
		return model.NewAppError("Dropbox", "app.dropbox.oauth_config.app_error", nil, "", http.StatusBadRequest)
	}
	return nil
}

func dropboxOAuthStateError() *model.AppError {
	return model.NewAppError("Dropbox", "app.dropbox.oauth_state.app_error", nil, "", http.StatusBadRequest)
}

func (a *App) StartDropboxOAuth(rctx request.CTX, userID, teamID string) (string, *model.AppError) {
	if appErr := a.checkDropboxOAuthConfig(); appErr != nil {
		return "", appErr
	}
	session := rctx.Session()
	if session == nil || session.Id == "" || session.UserId != userID {
		return "", dropboxOAuthStateError()
	}
	if _, appErr := a.GetTeam(teamID); appErr != nil {
		return "", appErr
	}
	state, _ := json.Marshal(dropboxOAuthState{UserID: userID, SessionID: session.Id, TeamID: teamID})
	token := model.NewToken(dropboxOAuthTokenType, string(state))
	if err := a.Srv().Store().Token().Save(token); err != nil {
		return "", model.NewAppError("Dropbox", "app.dropbox.store.app_error", nil, "", http.StatusInternalServerError)
	}
	query := url.Values{
		"client_id":         {*a.Config().DropboxSettings.AppKey},
		"redirect_uri":      {a.DropboxRedirectURI()},
		"response_type":     {"code"},
		"token_access_type": {"offline"},
		"scope":             {dropboxOAuthScopes},
		"state":             {token.Token},
	}
	return "https://www.dropbox.com/oauth2/authorize?" + query.Encode(), nil
}

func (a *App) CompleteDropboxOAuth(rctx request.CTX, userID, state, code string) (string, *model.AppError) {
	if len(state) != model.TokenSize {
		return "", dropboxOAuthStateError()
	}
	token, err := a.Srv().Store().Token().ConsumeOnce(dropboxOAuthTokenType, state)
	var notFound *store.ErrNotFound
	if errors.As(err, &notFound) {
		return "", dropboxOAuthStateError()
	}
	if err != nil {
		return "", model.NewAppError("Dropbox", "app.dropbox.store.app_error", nil, "", http.StatusInternalServerError)
	}
	var data dropboxOAuthState
	session := rctx.Session()
	if session == nil || session.Id == "" || session.UserId != userID ||
		model.GetMillis()-token.CreateAt >= dropboxOAuthLifetime.Milliseconds() ||
		json.Unmarshal([]byte(token.Extra), &data) != nil ||
		data.UserID != userID || data.SessionID != session.Id || !model.IsValidId(data.TeamID) || code == "" {
		return "", dropboxOAuthStateError()
	}
	if appErr := a.checkDropboxOAuthConfig(); appErr != nil {
		return data.TeamID, appErr
	}
	if _, appErr := a.GetTeam(data.TeamID); appErr != nil {
		return data.TeamID, appErr
	}

	credentials, appErr := a.exchangeDropboxToken(rctx.Context(), url.Values{
		"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {a.DropboxRedirectURI()},
	})
	if appErr != nil {
		return data.TeamID, appErr
	}
	if credentials.RefreshToken == "" {
		return data.TeamID, dropboxUnavailable()
	}
	account := struct {
		ID    string `json:"account_id"`
		Email string `json:"email"`
		Name  struct {
			DisplayName string `json:"display_name"`
		} `json:"name"`
		RootInfo struct {
			RootNamespaceID string `json:"root_namespace_id"`
			HomeNamespaceID string `json:"home_namespace_id"`
		} `json:"root_info"`
	}{}
	status, _, appErr := a.sendDropbox(rctx.Context(), dropboxAPIURL+"/2/users/get_current_account", credentials.AccessToken, nil, json.RawMessage("null"), nil, &account)
	if appErr != nil {
		return data.TeamID, appErr
	}
	if status != http.StatusOK || account.ID == "" {
		return data.TeamID, dropboxUnavailable()
	}
	connection := &model.DropboxConnection{
		TeamId: data.TeamID, AccountId: account.ID, AccountName: account.Name.DisplayName, AccountEmail: account.Email,
		RootNamespaceId: account.RootInfo.RootNamespaceID, HomeNamespaceId: account.RootInfo.HomeNamespaceID,
		RefreshToken: credentials.RefreshToken, ConnectedBy: userID, ConnectedAt: model.GetMillis(),
	}
	team := a.Srv().dropbox.team(data.TeamID)
	team.Lock()
	defer team.Unlock()
	existing, appErr := a.GetDropboxConnection(data.TeamID)
	if appErr != nil {
		return data.TeamID, appErr
	}
	if existing != nil {
		connection.RootPath = existing.RootPath
	}
	return data.TeamID, a.saveDropboxConnection(connection, team)
}
