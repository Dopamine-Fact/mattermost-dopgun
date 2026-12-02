// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package api4

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/shared/mlog"
	"github.com/mattermost/mattermost/server/v8/channels/app"
	"github.com/mattermost/mattermost/server/v8/channels/utils"
)

func (api *API) InitDropbox() {
	team := api.BaseRoutes.Team.PathPrefix("/dropbox").Subrouter()
	team.Handle("/items", api.APISessionRequired(listDropboxItems)).Methods(http.MethodGet)
	team.Handle("/thumbnail", api.APISessionRequired(getDropboxThumbnail)).Methods(http.MethodGet)
	team.Handle("/imports", api.APISessionRequired(importDropboxFile)).Methods(http.MethodPost)
	team.Handle("/imports/{import_id:[A-Za-z0-9]+}", api.APISessionRequired(getDropboxImport)).Methods(http.MethodGet)
	team.Handle("/folders", api.APISessionRequired(createDropboxFolder)).Methods(http.MethodPost)
	team.Handle("/uploads", api.APISessionRequired(startDropboxUpload)).Methods(http.MethodPost)
	team.Handle("/uploads/{upload_id:[A-Za-z0-9]+}", api.APISessionRequired(appendDropboxUpload)).Methods(http.MethodPost)
	team.Handle("/uploads/{upload_id:[A-Za-z0-9]+}/finish", api.APISessionRequired(finishDropboxUpload)).Methods(http.MethodPost)
	team.Handle("/items", api.APISessionRequired(renameDropboxItem)).Methods(http.MethodPatch)
	team.Handle("/delete", api.APISessionRequired(deleteDropboxItems)).Methods(http.MethodPost)

	admin := api.BaseRoutes.APIRoot.PathPrefix("/dropbox").Subrouter()
	admin.Handle("/connections", api.APISessionRequired(listDropboxConnections)).Methods(http.MethodGet)
	admin.Handle("/oauth/connect", api.APISessionRequired(startDropboxOAuth)).Methods(http.MethodGet)
	admin.Handle("/oauth/complete", api.APISessionRequiredTrustRequester(completeDropboxOAuth)).Methods(http.MethodGet)
	admin.Handle("/connections/{team_id:[A-Za-z0-9]+}", api.APISessionRequired(setDropboxRootPath)).Methods(http.MethodPatch)
	admin.Handle("/connections/{team_id:[A-Za-z0-9]+}", api.APISessionRequired(deleteDropboxConnection)).Methods(http.MethodDelete)
}

func requireDropboxTeam(c *Context) bool {
	if c.RequireTeamId(); c.Err != nil {
		return false
	}
	session := c.AppContext.Session()
	member := session.GetTeamByTeamId(c.Params.TeamId)
	if session.IsGuest() || member == nil || member.DeleteAt != 0 {
		c.SetPermissionError(model.PermissionViewTeam)
		return false
	}
	requireTaskTeamMember(c, c.Params.TeamId)
	return c.Err == nil
}

func requireDropboxAdmin(c *Context) bool {
	if !c.App.SessionHasPermissionTo(*c.AppContext.Session(), model.PermissionManageSystem) {
		c.SetPermissionError(model.PermissionManageSystem)
		return false
	}
	return true
}

func logDropboxWrite(c *Context, audit *model.AuditRecord, teamID string, paths ...string) {
	model.AddEventParameterToAuditRec(audit, "team_id", teamID)
	model.AddEventParameterToAuditRec(audit, "paths", paths)
	c.LogAuditRec(audit)
	if len(paths) == 0 {
		paths = []string{""}
	}
	for _, path := range paths {
		c.Logger.Info("dropbox write", mlog.String("team_id", teamID),
			mlog.String("user_id", c.AppContext.Session().UserId),
			mlog.String("action", audit.EventName), mlog.String("path", path),
			mlog.String("status", audit.Status))
	}
}

func listDropboxItems(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxTeam(c) {
		return
	}
	listing, appErr := c.App.ListDropboxFolder(c.AppContext, c.Params.TeamId, r.URL.Query().Get("path"))
	if appErr != nil {
		c.Err = appErr
		return
	}
	writeTaskJSON(w, http.StatusOK, listing)
}

func getDropboxThumbnail(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxTeam(c) {
		return
	}
	query := r.URL.Query()
	body, appErr := c.App.GetDropboxThumbnail(c.AppContext, c.Params.TeamId, query.Get("path"), query.Get("size"))
	if appErr != nil {
		c.Err = appErr
		return
	}
	defer body.Close()
	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("Cache-Control", "private, max-age=300")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if _, err := io.Copy(w, io.LimitReader(body, 16<<20)); err != nil {
		c.Logger.Debug("Failed to send a Dropbox thumbnail", mlog.Err(err))
	}
}

// importDropboxFile copies a Dropbox file into the team's Files so it opens in the app and downloads like our own.
func importDropboxFile(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxTeam(c) {
		return
	}
	var data struct {
		Path string `json:"path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&data); err != nil {
		c.SetInvalidParamWithErr("body", err)
		return
	}

	audit := c.MakeAuditRecord(model.AuditEventImportDropboxFile, model.AuditStatusFail)
	defer logDropboxWrite(c, audit, c.Params.TeamId, data.Path)
	result, appErr := c.App.StartDropboxImport(c.AppContext, c.Params.TeamId, data.Path)
	if appErr != nil {
		c.Err = appErr
		return
	}
	model.AddEventParameterToAuditRec(audit, "drive_path", result.DrivePath)
	audit.Success()
	writeTaskJSON(w, http.StatusOK, result)
}

func getDropboxImport(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxTeam(c) {
		return
	}
	result, appErr := c.App.GetDropboxImport(c.Params.TeamId, c.AppContext.Session().UserId, mux.Vars(r)["import_id"])
	if appErr != nil {
		c.Err = appErr
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeTaskJSON(w, http.StatusOK, result)
}

type dropboxNamedPath struct {
	Path string `json:"path"`
	Name string `json:"name"`
}

func (p dropboxNamedPath) childPath() string {
	return strings.TrimPrefix(p.Path+"/"+p.Name, "/")
}

func createDropboxFolder(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxTeam(c) {
		return
	}
	var data dropboxNamedPath
	if err := json.NewDecoder(r.Body).Decode(&data); err != nil {
		c.SetInvalidParamWithErr("body", err)
		return
	}

	audit := c.MakeAuditRecord(model.AuditEventCreateDropboxFolder, model.AuditStatusFail)
	path := data.childPath()
	defer func() { logDropboxWrite(c, audit, c.Params.TeamId, path) }()
	entry, appErr := c.App.CreateDropboxFolder(c.AppContext, c.Params.TeamId, data.Path, data.Name)
	if appErr != nil {
		c.Err = appErr
		return
	}
	path = entry.Path
	audit.Success()
	writeTaskJSON(w, http.StatusCreated, entry)
}

func renameDropboxItem(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxTeam(c) {
		return
	}
	var data dropboxNamedPath
	if err := json.NewDecoder(r.Body).Decode(&data); err != nil {
		c.SetInvalidParamWithErr("body", err)
		return
	}

	audit := c.MakeAuditRecord(model.AuditEventRenameDropboxItem, model.AuditStatusFail)
	defer logDropboxWrite(c, audit, c.Params.TeamId, data.Path)
	entry, appErr := c.App.RenameDropboxItem(c.AppContext, c.Params.TeamId, data.Path, data.Name)
	if appErr != nil {
		c.Err = appErr
		return
	}
	model.AddEventParameterToAuditRec(audit, "new_path", entry.Path)
	audit.Success()
	writeTaskJSON(w, http.StatusOK, entry)
}

func deleteDropboxItems(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxTeam(c) {
		return
	}
	var data struct {
		Paths []string `json:"paths"`
	}
	if err := json.NewDecoder(r.Body).Decode(&data); err != nil {
		c.SetInvalidParamWithErr("body", err)
		return
	}

	audit := c.MakeAuditRecord(model.AuditEventDeleteDropboxItems, model.AuditStatusFail)
	defer logDropboxWrite(c, audit, c.Params.TeamId, data.Paths...)
	if c.Err = c.App.DeleteDropboxItems(c.AppContext, c.Params.TeamId, data.Paths); c.Err != nil {
		return
	}
	audit.Success()
	ReturnStatusOK(w)
}

func startDropboxUpload(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxTeam(c) {
		return
	}
	var data struct {
		dropboxNamedPath
		Size *int64 `json:"size"`
	}
	if err := json.NewDecoder(r.Body).Decode(&data); err != nil || data.Size == nil {
		c.SetInvalidParamWithErr("body", err)
		return
	}

	audit := c.MakeAuditRecord(model.AuditEventStartDropboxUpload, model.AuditStatusFail)
	defer logDropboxWrite(c, audit, c.Params.TeamId, data.childPath())
	id, appErr := c.App.StartDropboxUpload(c.AppContext, c.Params.TeamId, c.AppContext.Session().UserId, data.Path, data.Name, *data.Size)
	if appErr != nil {
		c.Err = appErr
		return
	}
	audit.Success()
	writeTaskJSON(w, http.StatusCreated, map[string]string{"upload_id": id})
}

func appendDropboxUpload(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxTeam(c) {
		return
	}
	offset, err := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
	if err != nil || offset < 0 {
		c.SetInvalidURLParam("offset")
		return
	}
	// Chunks are not audited one by one (a 10 GB file is ~1300 chunks); start and finish are.
	// Allow one byte past the limit so the app can distinguish oversize from a short read.
	chunk := http.MaxBytesReader(w, r.Body, app.DropboxMaxChunkSize+1)
	if c.Err = c.App.AppendDropboxUpload(c.AppContext, c.Params.TeamId, c.AppContext.Session().UserId, mux.Vars(r)["upload_id"], offset, chunk); c.Err != nil {
		return
	}
	ReturnStatusOK(w)
}

func finishDropboxUpload(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxTeam(c) {
		return
	}
	id := mux.Vars(r)["upload_id"]
	userID := c.AppContext.Session().UserId
	audit := c.MakeAuditRecord(model.AuditEventFinishDropboxUpload, model.AuditStatusFail)
	path := c.App.DropboxUploadPath(c.Params.TeamId, userID, id)
	defer func() { logDropboxWrite(c, audit, c.Params.TeamId, path) }()
	entry, appErr := c.App.FinishDropboxUpload(c.AppContext, c.Params.TeamId, userID, id)
	if appErr != nil {
		c.Err = appErr
		return
	}
	path = entry.Path
	audit.Success()
	writeTaskJSON(w, http.StatusOK, entry)
}

func listDropboxConnections(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxAdmin(c) {
		return
	}
	statuses, appErr := c.App.ListDropboxConnectionStatuses()
	if appErr != nil {
		c.Err = appErr
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeTaskJSON(w, http.StatusOK, statuses)
}

func startDropboxOAuth(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxAdmin(c) {
		return
	}
	teamID := r.URL.Query().Get("team_id")
	if !model.IsValidId(teamID) {
		c.SetInvalidURLParam("team_id")
		return
	}

	audit := c.MakeAuditRecord(model.AuditEventStartDropboxOAuth, model.AuditStatusFail)
	defer logDropboxWrite(c, audit, teamID)
	target, appErr := c.App.StartDropboxOAuth(c.AppContext, c.AppContext.Session().UserId, teamID)
	if appErr != nil {
		c.Err = appErr
		return
	}
	audit.Success()
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, target, http.StatusFound)
}

func completeDropboxOAuth(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxAdmin(c) {
		return
	}
	audit := c.MakeAuditRecord(model.AuditEventCompleteDropboxOAuth, model.AuditStatusFail)
	query := r.URL.Query()
	teamID, appErr := c.App.CompleteDropboxOAuth(c.AppContext, c.AppContext.Session().UserId, query.Get("state"), query.Get("code"))
	defer logDropboxWrite(c, audit, teamID)
	result := url.Values{}
	if appErr != nil {
		result.Set("error", appErr.Id)
		audit.AddErrorCode(appErr.StatusCode)
		audit.AddErrorDesc(appErr.Id)
	} else {
		result.Set("connected", teamID)
		audit.Success()
	}

	subpath, _ := utils.GetSubpathFromConfig(c.App.Config())
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	http.Redirect(w, r, dropboxConsoleURL(subpath, result), http.StatusFound)
}

// dropboxConsoleURL joins with path.Join: subpath is "/" without one, and "//admin_console" would name a host.
func dropboxConsoleURL(subpath string, query url.Values) string {
	return path.Join(subpath, "admin_console/integrations/dropbox") + "?" + query.Encode()
}

func setDropboxRootPath(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxAdmin(c) {
		return
	}
	if c.RequireTeamId(); c.Err != nil {
		return
	}
	var data struct {
		RootPath *string `json:"root_path"`
	}
	if err := json.NewDecoder(r.Body).Decode(&data); err != nil || data.RootPath == nil {
		c.SetInvalidParamWithErr("root_path", err)
		return
	}

	audit := c.MakeAuditRecord(model.AuditEventSetDropboxRootPath, model.AuditStatusFail)
	path := *data.RootPath
	defer func() { logDropboxWrite(c, audit, c.Params.TeamId, path) }()
	status, appErr := c.App.SetDropboxRootPath(c.Params.TeamId, path)
	if appErr != nil {
		c.Err = appErr
		return
	}
	path = status.RootPath
	audit.Success()
	writeTaskJSON(w, http.StatusOK, status)
}

func deleteDropboxConnection(c *Context, w http.ResponseWriter, r *http.Request) {
	if !requireDropboxAdmin(c) {
		return
	}
	if c.RequireTeamId(); c.Err != nil {
		return
	}

	audit := c.MakeAuditRecord(model.AuditEventDisconnectDropbox, model.AuditStatusFail)
	defer logDropboxWrite(c, audit, c.Params.TeamId)
	if c.Err = c.App.DeleteDropboxConnection(c.Params.TeamId); c.Err != nil {
		return
	}
	audit.Success()
	ReturnStatusOK(w)
}
