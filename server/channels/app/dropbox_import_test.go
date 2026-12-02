// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package app

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/shared/request"
)

type fakeDropboxFile struct {
	path, rev string
	data      []byte
}

// fakeDropbox serves get_metadata, download and get_thumbnail_v2 for files below "/Team".
type fakeDropbox struct {
	mu        sync.Mutex
	files     map[string]*fakeDropboxFile
	downloads int
	down      bool // answers every files call with 503
}

func (f *fakeDropbox) put(path, rev string, data []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.files[strings.ToLower(path)] = &fakeDropboxFile{path: path, rev: rev, data: data}
}

func (f *fakeDropbox) setDown(down bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.down = down
}

func (f *fakeDropbox) downloaded() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.downloads
}

func (f *fakeDropbox) serve(t *testing.T) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var arg struct {
			Path     string `json:"path"`
			Resource struct {
				Path string `json:"path"`
			} `json:"resource"`
		}
		f.mu.Lock()
		defer f.mu.Unlock()
		switch r.URL.Path {
		case "/oauth2/token":
			writeDropboxTestToken(w)
			return
		}
		if f.down {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		switch r.URL.Path {
		case "/2/files/get_metadata":
			assert.NoError(t, json.NewDecoder(r.Body).Decode(&arg))
		default:
			assert.NoError(t, json.Unmarshal([]byte(r.Header.Get("Dropbox-API-Arg")), &arg))
		}
		path := arg.Path + arg.Resource.Path
		if strings.EqualFold(path, "/Team/folder") {
			io.WriteString(w, `{".tag":"folder","name":"folder","path_display":"/Team/folder"}`)
			return
		}
		file := f.files[strings.ToLower(path)]
		if file == nil {
			w.WriteHeader(http.StatusConflict)
			io.WriteString(w, `{"error_summary":"path/not_found/"}`)
			return
		}
		meta, _ := json.Marshal(map[string]any{
			".tag": "file", "name": file.path[strings.LastIndex(file.path, "/")+1:],
			"path_display": file.path, "size": len(file.data), "rev": file.rev,
		})
		switch r.URL.Path {
		case "/2/files/get_metadata":
			w.Write(meta)
		case "/2/files/download":
			f.downloads++
			w.Header().Set("Dropbox-API-Result", string(meta))
			w.Write(file.data)
		case "/2/files/get_thumbnail_v2":
			io.WriteString(w, "jpeg:"+file.path)
		default:
			t.Errorf("unexpected endpoint %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}
}

func TestDropboxImport(t *testing.T) {
	th := setupDrive(t)
	admin := th.SystemAdminUser
	th.LinkUserToTeam(t, admin, th.BasicTeam)
	member := th.BasicUser
	th.App.UpdateConfig(func(cfg *model.Config) {
		*cfg.DropboxSettings.Enable = true
		*cfg.DropboxSettings.AppKey = "test-key"
		*cfg.DropboxSettings.AppSecret = "test-secret"
	})
	fake := &fakeDropbox{files: map[string]*fakeDropboxFile{}}
	serveTestDropbox(t, fake.serve(t))
	team := th.BasicTeam
	require.Nil(t, th.App.SaveDropboxConnection(&model.DropboxConnection{TeamId: team.Id, RefreshToken: "test-refresh", RootPath: "/Team"}))

	folders, appErr := th.App.ApplyTeamFilesTemplate(th.Context, admin.Id, team.Id, []*model.TeamFilesFolder{
		{Name: "00_MANAGEMENT", Access: model.TeamFilesAccessAdmin},
		{Name: "01_DOCTRINE", Access: model.TeamFilesAccessRead},
		{Name: "02_PRODUCTION", Kind: model.TeamFilesKindProduction},
		{Name: "03_LIBRARY", Kind: model.TeamFilesKindLibrary},
		{Name: "04_BRAND"},
		{Name: "05_PROJECTS", Kind: model.TeamFilesKindProjects},
		{Name: "08_DROPBOX", Kind: model.TeamFilesKindDropbox},
	})
	require.Nil(t, appErr)
	team, appErr = th.App.GetTeam(team.Id)
	require.Nil(t, appErr)
	channel, appErr := th.App.GetChannel(th.Context, team.FilesChannelId)
	require.Nil(t, appErr)
	th.AddUserToChannel(t, member, channel)
	projects := folders[5].Id

	ctxFor := func(u *model.User) request.CTX {
		s := driveSession(u)
		return th.Context.WithSession(&s)
	}
	finish := func(t *testing.T, u *model.User, started *model.DropboxImport) *model.DropboxImport {
		t.Helper()
		result := started
		require.Eventually(t, func() bool {
			var appErr *model.AppError
			result, appErr = th.App.GetDropboxImport(team.Id, u.Id, started.Id)
			require.Nil(t, appErr)
			return result.Done
		}, 10*time.Second, 20*time.Millisecond)
		require.NotNil(t, result.FileInfo)
		return result
	}
	importAs := func(t *testing.T, u *model.User, path string) *model.DropboxImport {
		t.Helper()
		started, appErr := th.App.StartDropboxImport(ctxFor(u), team.Id, path)
		require.Nil(t, appErr)
		if started.Done {
			return started
		}
		return finish(t, u, started)
	}

	video := bytes.Repeat([]byte("frame"), 100_000) // larger than one read buffer: streamed, counted as it goes
	fake.put("/Team/05_projects/Film/EP01/shot.mp4", "rev1", video)

	t.Run("copies to the mirrored path, creating the missing folders", func(t *testing.T) {
		result := importAs(t, member, "05_projects/Film/EP01/shot.mp4")
		assert.Equal(t, "05_PROJECTS/Film/EP01", result.DrivePath, "the top folder is matched ignoring case")
		assert.Equal(t, int64(len(video)), result.Copied)
		assert.Equal(t, "shot.mp4", result.FileInfo.Name)
		assert.Equal(t, channel.Id, result.FileInfo.ChannelId)
		data, appErr := th.App.ReadFile(result.FileInfo.Path)
		require.Nil(t, appErr)
		assert.Equal(t, video, data)

		item, err := th.App.Srv().Store().DriveItem().GetByFileId(result.FileInfo.Id)
		require.NoError(t, err)
		path, appErr := th.App.driveFolderPath(channel, item.ParentId)
		require.Nil(t, appErr)
		require.Len(t, path, 3)
		assert.Equal(t, projects, path[0].Id)
		assert.Equal(t, member.Id, path[2].CreatorId)
	})

	t.Run("the same revision reuses the copy", func(t *testing.T) {
		first := importAs(t, member, "05_projects/Film/EP01/shot.mp4")
		before := fake.downloaded()
		again, appErr := th.App.StartDropboxImport(ctxFor(member), team.Id, "05_PROJECTS/film/ep01/SHOT.mp4")
		require.Nil(t, appErr)
		require.True(t, again.Done)
		assert.Equal(t, first.FileInfo.Id, again.FileInfo.Id)
		assert.Equal(t, before, fake.downloaded())
	})

	t.Run("a new revision is copied again next to the old one", func(t *testing.T) {
		fake.put("/Team/05_projects/Film/EP01/shot.mp4", "rev2", []byte("new cut"))
		result := importAs(t, member, "05_projects/Film/EP01/shot.mp4")
		assert.Equal(t, "shot (2).mp4", result.FileInfo.Name)
		assert.Equal(t, int64(7), result.FileInfo.Size)
	})

	t.Run("a virtual top folder falls back below the first shared plain or projects top folder", func(t *testing.T) {
		fake.put("/Team/02_PRODUCTION/EP01/notes.txt", "r", []byte("notes"))
		assert.Equal(t, "04_BRAND/08_DROPBOX/02_PRODUCTION/EP01", importAs(t, member, "02_PRODUCTION/EP01/notes.txt").DrivePath)
	})

	t.Run("admin-only and read-only top folders are not mirrored into, even by an admin", func(t *testing.T) {
		fake.put("/Team/01_doctrine/rules.txt", "r", []byte("rules"))
		assert.Equal(t, "04_BRAND/08_DROPBOX/01_doctrine", importAs(t, member, "01_doctrine/rules.txt").DrivePath)
		fake.put("/Team/01_doctrine/policy.txt", "r", []byte("policy"))
		assert.Equal(t, "04_BRAND/08_DROPBOX/01_doctrine", importAs(t, admin, "01_doctrine/policy.txt").DrivePath)
		fake.put("/Team/00_MANAGEMENT/budget.txt", "r", []byte("budget"))
		assert.Equal(t, "04_BRAND/08_DROPBOX/00_MANAGEMENT", importAs(t, admin, "00_MANAGEMENT/budget.txt").DrivePath)
	})

	t.Run("an admin's fallback copy is the one a member opens", func(t *testing.T) {
		fake.put("/Team/shared.txt", "r", []byte("shared"))
		first := importAs(t, admin, "shared.txt")
		assert.Equal(t, "04_BRAND/08_DROPBOX", first.DrivePath)
		before := fake.downloaded()
		again := importAs(t, member, "shared.txt")
		assert.Equal(t, first.FileInfo.Id, again.FileInfo.Id)
		assert.Equal(t, before, fake.downloaded())
	})

	t.Run("a file at the Dropbox root falls back too", func(t *testing.T) {
		fake.put("/Team/root.txt", "r", []byte("root"))
		assert.Equal(t, "04_BRAND/08_DROPBOX", importAs(t, member, "root.txt").DrivePath)
	})

	t.Run("with Dropbox down the last copy opens, marked stale", func(t *testing.T) {
		first := importAs(t, member, "05_projects/Film/EP01/shot.mp4")
		require.False(t, first.Stale)
		fake.setDown(true)
		defer fake.setDown(false)
		last, appErr := th.App.StartDropboxImport(ctxFor(admin), team.Id, "05_PROJECTS/Film/EP01/shot.mp4")
		require.Nil(t, appErr)
		assert.True(t, last.Stale)
		assert.True(t, last.Done)
		assert.Equal(t, first.FileInfo.Id, last.FileInfo.Id)

		_, appErr = th.App.StartDropboxImport(ctxFor(member), team.Id, "05_PROJECTS/never-copied.txt")
		require.NotNil(t, appErr, "nothing to fall back to")
		assert.Equal(t, "app.dropbox.upstream.app_error", appErr.Id)
	})

	t.Run("a file gone from Dropbox does not open its last copy", func(t *testing.T) {
		fake.put("/Team/05_PROJECTS/gone.txt", "r", []byte("gone"))
		importAs(t, member, "05_PROJECTS/gone.txt")
		fake.mu.Lock()
		delete(fake.files, "/team/05_projects/gone.txt")
		fake.mu.Unlock()
		_, appErr := th.App.StartDropboxImport(ctxFor(member), team.Id, "05_PROJECTS/gone.txt")
		require.NotNil(t, appErr)
		assert.Equal(t, "app.dropbox.conflict.app_error", appErr.Id)
	})

	t.Run("paths cannot escape the root and folders are refused", func(t *testing.T) {
		for _, path := range []string{"../x.txt", "a/../../b.txt", "/abs.txt", `a\..\..\b.txt`, "", "folder"} {
			_, appErr := th.App.StartDropboxImport(ctxFor(member), team.Id, path)
			require.NotNil(t, appErr, path)
			assert.Equal(t, http.StatusBadRequest, appErr.StatusCode, path)
		}
	})

	t.Run("the size limit applies", func(t *testing.T) {
		th.App.UpdateConfig(func(cfg *model.Config) { *cfg.DropboxSettings.MaxUploadSizeMB = 0 })
		defer th.App.UpdateConfig(func(cfg *model.Config) { *cfg.DropboxSettings.MaxUploadSizeMB = 10240 })
		fake.put("/Team/05_PROJECTS/big.txt", "r", []byte("big"))
		_, appErr := th.App.StartDropboxImport(ctxFor(member), team.Id, "05_PROJECTS/big.txt")
		require.NotNil(t, appErr)
		assert.Equal(t, http.StatusRequestEntityTooLarge, appErr.StatusCode)
	})

	t.Run("another user cannot read the progress", func(t *testing.T) {
		fake.put("/Team/05_PROJECTS/other.txt", "r", []byte("other"))
		started, appErr := th.App.StartDropboxImport(ctxFor(member), team.Id, "05_PROJECTS/other.txt")
		require.Nil(t, appErr)
		_, appErr = th.App.GetDropboxImport(team.Id, admin.Id, started.Id)
		require.NotNil(t, appErr)
		assert.Equal(t, http.StatusNotFound, appErr.StatusCode)
		finish(t, member, started)
	})

	t.Run("thumbnails are proxied", func(t *testing.T) {
		body, appErr := th.App.GetDropboxThumbnail(th.Context, team.Id, "05_projects/Film/EP01/shot.mp4", "w9999h9999")
		require.Nil(t, appErr)
		defer body.Close()
		data, err := io.ReadAll(body)
		require.NoError(t, err)
		assert.Equal(t, "jpeg:/Team/05_projects/Film/EP01/shot.mp4", string(data))
	})
}
