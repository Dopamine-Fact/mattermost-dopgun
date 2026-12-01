// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package app

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/shared/request"
	"github.com/mattermost/mattermost/server/v8/channels/app/platform"
	"github.com/mattermost/mattermost/server/v8/channels/store"
	"github.com/mattermost/mattermost/server/v8/channels/store/storetest/mocks"
)

const dropboxTestTeamID = "dropbox-team"

type dropboxTestConfig struct {
	configService
	config *model.Config
}

func (c dropboxTestConfig) Config() *model.Config { return c.config }

func serveTestDropbox(t *testing.T, handler http.HandlerFunc) {
	t.Helper()
	server := httptest.NewServer(handler)
	oldAPI, oldContent, oldOAuth := dropboxAPIURL, dropboxContentURL, dropboxOAuthURL
	dropboxAPIURL, dropboxContentURL, dropboxOAuthURL = server.URL, server.URL, server.URL+"/oauth2/token"
	t.Cleanup(func() {
		server.Close()
		dropboxAPIURL, dropboxContentURL, dropboxOAuthURL = oldAPI, oldContent, oldOAuth
	})
}

func testDropboxApp(t *testing.T, connection model.DropboxConnection) (*App, request.CTX) {
	t.Helper()
	config := &model.Config{}
	config.SetDefaults()
	*config.DropboxSettings.Enable = true
	*config.DropboxSettings.AppKey = "test-key"
	*config.DropboxSettings.AppSecret = "test-secret"
	connection.TeamId = dropboxTestTeamID
	connection.RefreshToken = "test-refresh"
	value, err := json.Marshal(connection)
	require.NoError(t, err)
	systemStore := &mocks.SystemStore{}
	systemStore.On("GetByName", "dropbox_connection_"+dropboxTestTeamID).Return(&model.System{Value: string(value)}, nil)
	systemStore.On("GetByName", "dropbox_connection_another-team").Return(nil, store.NewErrNotFound("System", ""))
	testStore := &mocks.Store{}
	testStore.On("System").Return(systemStore)
	server := &Server{platform: &platform.PlatformService{Store: testStore}}
	return &App{ch: &Channels{srv: server, cfgSvc: dropboxTestConfig{config: config}}}, request.EmptyContext(nil)
}

func writeDropboxTestToken(w http.ResponseWriter) {
	io.WriteString(w, `{"access_token":"test-access","expires_in":3600}`)
}

func TestListDropboxFolderPaginates(t *testing.T) {
	serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth2/token":
			writeDropboxTestToken(w)
		case "/2/files/list_folder":
			var arg map[string]string
			assert.NoError(t, json.NewDecoder(r.Body).Decode(&arg))
			assert.Equal(t, "/Şirket/Çekim", arg["path"])
			io.WriteString(w, `{"entries":[{".tag":"folder","name":"İç","path_display":"/Şirket/Çekim/İç"}],"cursor":"cursor","has_more":true}`)
		case "/2/files/list_folder/continue":
			var arg map[string]string
			assert.NoError(t, json.NewDecoder(r.Body).Decode(&arg))
			assert.Equal(t, "cursor", arg["cursor"])
			io.WriteString(w, `{"entries":[{".tag":"file","name":"a.mov","path_display":"/Şirket/Çekim/a.mov","size":25,"server_modified":"2026-01-01T00:00:00Z"}],"has_more":false}`)
		default:
			t.Errorf("unexpected endpoint %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	})
	app, ctx := testDropboxApp(t, model.DropboxConnection{RootPath: "/Şirket"})
	list, appErr := app.ListDropboxFolder(ctx, dropboxTestTeamID, "Çekim")
	require.Nil(t, appErr)
	require.Equal(t, "Çekim", list.Path)
	require.Equal(t, []*model.DropboxEntry{
		{Name: "İç", Path: "Çekim/İç", IsFolder: true},
		{Name: "a.mov", Path: "Çekim/a.mov", Size: 25, ModifiedAt: 1767225600000},
	}, list.Entries)
}

func TestDropboxHeaderEscapesNonASCII(t *testing.T) {
	header := dropboxHeaderJSON(map[string]string{"path": "/Şirket/ğ.mov/🎥"})
	require.Contains(t, header, `\u015e`)
	for _, b := range []byte(header) {
		require.LessOrEqual(t, b, byte(0x7e))
	}
	serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
		var arg map[string]string
		assert.NoError(t, json.Unmarshal([]byte(r.Header.Get("Dropbox-API-Arg")), &arg))
		assert.Equal(t, "/Şirket/ğ.mov/🎥", arg["path"])
		w.WriteHeader(http.StatusOK)
	})
	req, err := http.NewRequest(http.MethodPost, dropboxContentURL, nil)
	require.NoError(t, err)
	req.Header.Set("Dropbox-API-Arg", header)
	res, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	res.Body.Close()
	require.Equal(t, http.StatusOK, res.StatusCode)
}

func TestDropboxTokenRefreshOnExpiry(t *testing.T) {
	refreshes, calls := 0, 0
	serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/oauth2/token" {
			refreshes++
			key, secret, ok := r.BasicAuth()
			assert.True(t, ok)
			assert.Equal(t, "test-key", key)
			assert.Equal(t, "test-secret", secret)
			assert.Equal(t, "refresh_token", r.FormValue("grant_type"))
			assert.Equal(t, "test-refresh", r.FormValue("refresh_token"))
			writeDropboxTestToken(w)
			return
		}
		calls++
		if calls == 1 {
			w.WriteHeader(http.StatusUnauthorized)
			io.WriteString(w, `{"error":{".tag":"expired_access_token"}}`)
			return
		}
		assert.Equal(t, "Bearer test-access", r.Header.Get("Authorization"))
		io.WriteString(w, `{"entries":[]}`)
	})
	app, ctx := testDropboxApp(t, model.DropboxConnection{})
	for range 2 {
		_, appErr := app.ListDropboxFolder(ctx, dropboxTestTeamID, "")
		require.Nil(t, appErr)
	}
	require.Equal(t, 2, refreshes)
	require.Equal(t, 3, calls)
}

func TestDropboxRevokedRefreshToken(t *testing.T) {
	serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/oauth2/token", r.URL.Path)
		w.WriteHeader(http.StatusBadRequest)
		io.WriteString(w, `{"error":"invalid_grant"}`)
	})
	app, ctx := testDropboxApp(t, model.DropboxConnection{})
	_, appErr := app.ListDropboxFolder(ctx, dropboxTestTeamID, "")
	require.NotNil(t, appErr)
	require.Equal(t, http.StatusConflict, appErr.StatusCode)
	require.Equal(t, "app.dropbox.not_connected.app_error", appErr.Id)
}

func TestDropboxPathRootHeader(t *testing.T) {
	for _, tc := range []struct{ home, want string }{
		{"home", `{".tag":"root","root":"root"}`},
		{"root", ""},
	} {
		t.Run(tc.home, func(t *testing.T) {
			serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/oauth2/token" {
					writeDropboxTestToken(w)
					return
				}
				assert.Equal(t, tc.want, r.Header.Get("Dropbox-API-Path-Root"))
				io.WriteString(w, `{"entries":[]}`)
			})
			app, ctx := testDropboxApp(t, model.DropboxConnection{RootNamespaceId: "root", HomeNamespaceId: tc.home})
			_, appErr := app.ListDropboxFolder(ctx, dropboxTestTeamID, "")
			require.Nil(t, appErr)
		})
	}
}

func TestDropboxUploadChunks(t *testing.T) {
	const size = 10 << 20
	var offsets []int64
	serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/oauth2/token" {
			writeDropboxTestToken(w)
			return
		}
		var arg struct {
			Cursor struct {
				SessionID string `json:"session_id"`
				Offset    int64  `json:"offset"`
			}
			Commit struct {
				Path       string
				Autorename bool
			}
		}
		assert.NoError(t, json.Unmarshal([]byte(r.Header.Get("Dropbox-API-Arg")), &arg))
		switch r.URL.Path {
		case "/2/files/upload_session/start":
			io.WriteString(w, `{"session_id":"session"}`)
		case "/2/files/upload_session/append_v2":
			offsets = append(offsets, arg.Cursor.Offset)
			assert.Equal(t, "session", arg.Cursor.SessionID)
			count, err := io.Copy(io.Discard, r.Body)
			assert.NoError(t, err)
			assert.EqualValues(t, size/2, count)
			io.WriteString(w, "null")
		case "/2/files/upload_session/finish":
			assert.EqualValues(t, size, arg.Cursor.Offset)
			assert.True(t, arg.Commit.Autorename)
			assert.Equal(t, "/Şirket/ğ.mov", arg.Commit.Path)
			io.WriteString(w, `{".tag":"file","name":"ğ.mov","path_display":"/Şirket/ğ.mov","size":10485760}`)
		default:
			t.Errorf("unexpected endpoint %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	})
	app, ctx := testDropboxApp(t, model.DropboxConnection{RootPath: "/Şirket"})
	id, appErr := app.StartDropboxUpload(ctx, dropboxTestTeamID, "user", "", "ğ.mov", size)
	require.Nil(t, appErr)
	for _, owner := range [][2]string{{"another-team", "user"}, {dropboxTestTeamID, "another-user"}} {
		err := app.AppendDropboxUpload(ctx, owner[0], owner[1], id, 0, strings.NewReader("x"))
		require.NotNil(t, err)
		require.Equal(t, http.StatusNotFound, err.StatusCode)
	}
	chunk := strings.Repeat("x", size/2)
	for _, offset := range []int64{0, size / 2} {
		require.Nil(t, app.AppendDropboxUpload(ctx, dropboxTestTeamID, "user", id, offset, strings.NewReader(chunk)))
	}
	err := app.AppendDropboxUpload(ctx, dropboxTestTeamID, "user", id, size, strings.NewReader("x"))
	require.NotNil(t, err)
	require.Equal(t, http.StatusRequestEntityTooLarge, err.StatusCode)
	entry, appErr := app.FinishDropboxUpload(ctx, dropboxTestTeamID, "user", id)
	require.Nil(t, appErr)
	require.Equal(t, "ğ.mov", entry.Path)
	require.Equal(t, []int64{0, size / 2}, offsets)
	_, appErr = app.StartDropboxUpload(ctx, dropboxTestTeamID, "user", "", "large", (10240<<20)+1)
	require.NotNil(t, appErr)
	require.Equal(t, http.StatusRequestEntityTooLarge, appErr.StatusCode)
}

func TestDropboxConnectionStorage(t *testing.T) {
	if testing.Short() {
		t.Skip("requires PostgreSQL")
	}
	th := Setup(t).InitBasic(t)
	teamID := th.BasicTeam.Id
	// A valid nested Dropbox path plus connection metadata can exceed 1024 characters.
	root := strings.Repeat("/"+strings.Repeat("x", 250), 4)
	connection := &model.DropboxConnection{TeamId: teamID, RefreshToken: "test-refresh", AccountName: "Test", RootPath: root}
	require.Nil(t, th.App.SaveDropboxConnection(connection))
	t.Cleanup(func() { th.App.DeleteDropboxConnection(teamID) })
	saved, appErr := th.App.GetDropboxConnection(teamID)
	require.Nil(t, appErr)
	require.Equal(t, connection, saved)
	statuses, appErr := th.App.ListDropboxConnectionStatuses()
	require.Nil(t, appErr)
	require.Contains(t, statuses, connection.Status())
	data, err := json.Marshal(statuses)
	require.NoError(t, err)
	require.NotContains(t, string(data), "test-refresh")
	require.NotContains(t, strings.ToLower(string(data)), "refresh_token")
	require.Nil(t, th.App.DeleteDropboxConnection(teamID))
	saved, appErr = th.App.GetDropboxConnection(teamID)
	require.Nil(t, appErr)
	require.Nil(t, saved)
}

func TestRenameDropboxConflict(t *testing.T) {
	serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/oauth2/token" {
			writeDropboxTestToken(w)
			return
		}
		assert.Equal(t, "/2/files/move_v2", r.URL.Path)
		w.WriteHeader(http.StatusConflict)
		io.WriteString(w, `{"error_summary":"to/conflict/file/"}`)
	})
	app, ctx := testDropboxApp(t, model.DropboxConnection{})
	_, appErr := app.RenameDropboxItem(ctx, dropboxTestTeamID, "folder/file", "new-file")
	require.NotNil(t, appErr)
	require.Equal(t, http.StatusConflict, appErr.StatusCode)
	require.Equal(t, "app.dropbox.conflict.app_error", appErr.Id)
}

func TestDropboxRejectsEscapingPaths(t *testing.T) {
	app, ctx := testDropboxApp(t, model.DropboxConnection{RootPath: "/Team"})
	serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("invalid path reached Dropbox: %s", r.URL.Path)
		w.WriteHeader(http.StatusNotFound)
	})
	for _, path := range []string{"../x", "a/../../b", "/abs", `a\..\b`} {
		_, appErr := app.ListDropboxFolder(ctx, dropboxTestTeamID, path)
		require.NotNil(t, appErr)
		require.Equal(t, http.StatusBadRequest, appErr.StatusCode)
	}
}

func TestDropboxDeleteBatchPolls(t *testing.T) {
	serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth2/token":
			writeDropboxTestToken(w)
		case "/2/files/delete_batch":
			var arg struct{ Entries []map[string]string }
			assert.NoError(t, json.NewDecoder(r.Body).Decode(&arg))
			assert.Equal(t, []map[string]string{{"path": "/Team/a"}, {"path": "/Team/sub/b"}}, arg.Entries)
			io.WriteString(w, `{".tag":"async_job_id","async_job_id":"job"}`)
		case "/2/files/delete_batch/check":
			var arg map[string]string
			assert.NoError(t, json.NewDecoder(r.Body).Decode(&arg))
			assert.Equal(t, "job", arg["async_job_id"])
			io.WriteString(w, `{".tag":"complete","entries":[{".tag":"success"},{".tag":"success"}]}`)
		default:
			t.Errorf("unexpected endpoint %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	})
	app, ctx := testDropboxApp(t, model.DropboxConnection{RootPath: "/Team"})
	require.Nil(t, app.DeleteDropboxItems(ctx, dropboxTestTeamID, []string{"a", "sub/b"}))
}

func setupDropboxOAuth(t *testing.T) (*TestHelper, request.CTX) {
	t.Helper()
	if testing.Short() {
		t.Skip("requires PostgreSQL")
	}
	th := SetupConfig(t, func(config *model.Config) {
		*config.DropboxSettings.Enable = true
		*config.DropboxSettings.AppKey = "test-key"
		*config.DropboxSettings.AppSecret = "test-secret"
		*config.ServiceSettings.SiteURL = "https://mattermost.example"
	}).InitBasic(t)
	return th, th.Context.WithSession(&model.Session{Id: model.NewId(), UserId: th.BasicUser.Id})
}

func TestStartDropboxOAuthURL(t *testing.T) {
	th, ctx := setupDropboxOAuth(t)
	authorize, appErr := th.App.StartDropboxOAuth(ctx, th.BasicUser.Id, th.BasicTeam.Id)
	require.Nil(t, appErr)
	target, err := url.Parse(authorize)
	require.NoError(t, err)
	require.Equal(t, "https://www.dropbox.com/oauth2/authorize", target.Scheme+"://"+target.Host+target.Path)
	query := target.Query()
	require.Equal(t, "test-key", query.Get("client_id"))
	require.Equal(t, "offline", query.Get("token_access_type"))
	require.Equal(t, "https://mattermost.example/api/v4/dropbox/oauth/complete", query.Get("redirect_uri"))
	require.Equal(t, "code", query.Get("response_type"))
	require.ElementsMatch(t, []string{"files.metadata.read", "files.content.read", "files.content.write", "account_info.read"}, strings.Fields(query.Get("scope")))
	require.Len(t, query.Get("state"), model.TokenSize)
	require.NoError(t, th.Store.Token().Delete(query.Get("state")))
}

func startDropboxOAuthTestState(t *testing.T, th *TestHelper, ctx request.CTX) string {
	t.Helper()
	authorize, appErr := th.App.StartDropboxOAuth(ctx, th.BasicUser.Id, th.BasicTeam.Id)
	require.Nil(t, appErr)
	target, err := url.Parse(authorize)
	require.NoError(t, err)
	state := target.Query().Get("state")
	t.Cleanup(func() { _ = th.Store.Token().Delete(state) })
	return state
}

func TestCompleteDropboxOAuth(t *testing.T) {
	th, ctx := setupDropboxOAuth(t)
	serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth2/token":
			assert.Equal(t, "test-code", r.FormValue("code"))
			assert.Equal(t, "authorization_code", r.FormValue("grant_type"))
			assert.Equal(t, "https://mattermost.example/api/v4/dropbox/oauth/complete", r.FormValue("redirect_uri"))
			io.WriteString(w, `{"access_token":"test-access","refresh_token":"test-refresh","expires_in":3600}`)
		case "/2/users/get_current_account":
			assert.Equal(t, "Bearer test-access", r.Header.Get("Authorization"))
			io.WriteString(w, `{"account_id":"account","name":{"display_name":"Test Account"},"email":"dropbox@example.com","root_info":{".tag":"team","root_namespace_id":"root","home_namespace_id":"home"}}`)
		default:
			t.Errorf("unexpected endpoint %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	})
	require.Nil(t, th.App.SaveDropboxConnection(&model.DropboxConnection{TeamId: th.BasicTeam.Id, RootPath: "/Keep"}))
	t.Cleanup(func() { th.App.DeleteDropboxConnection(th.BasicTeam.Id) })
	state := startDropboxOAuthTestState(t, th, ctx)
	teamID, appErr := th.App.CompleteDropboxOAuth(ctx, th.BasicUser.Id, state, "test-code")
	require.Nil(t, appErr)
	require.Equal(t, th.BasicTeam.Id, teamID)
	connection, appErr := th.App.GetDropboxConnection(teamID)
	require.Nil(t, appErr)
	require.Equal(t, "account", connection.AccountId)
	require.Equal(t, "Test Account", connection.AccountName)
	require.Equal(t, "dropbox@example.com", connection.AccountEmail)
	require.Equal(t, "root", connection.RootNamespaceId)
	require.Equal(t, "home", connection.HomeNamespaceId)
	require.Equal(t, "/Keep", connection.RootPath)
	require.Equal(t, "test-refresh", connection.RefreshToken)
	require.Equal(t, th.BasicUser.Id, connection.ConnectedBy)
	require.NotZero(t, connection.ConnectedAt)
}

func TestCompleteDropboxOAuthBadState(t *testing.T) {
	th, ctx := setupDropboxOAuth(t)
	serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("invalid state reached Dropbox: %s", r.URL.Path)
		w.WriteHeader(http.StatusBadRequest)
	})
	check := func(ctx request.CTX, state string) {
		t.Helper()
		_, appErr := th.App.CompleteDropboxOAuth(ctx, ctx.Session().UserId, state, "test-code")
		require.NotNil(t, appErr)
		require.Equal(t, http.StatusBadRequest, appErr.StatusCode)
		require.Equal(t, "app.dropbox.oauth_state.app_error", appErr.Id)
	}
	check(ctx, model.NewRandomString(model.TokenSize))
	otherUserState := startDropboxOAuthTestState(t, th, ctx)
	check(ctx.WithSession(&model.Session{Id: model.NewId(), UserId: th.BasicUser2.Id}), otherUserState)
	check(ctx, otherUserState)
	otherSessionState := startDropboxOAuthTestState(t, th, ctx)
	check(ctx.WithSession(&model.Session{Id: model.NewId(), UserId: th.BasicUser.Id}), otherSessionState)

	expired := model.NewToken("dropbox_oauth", `{"user_id":"`+th.BasicUser.Id+`","session_id":"`+ctx.Session().Id+`","team_id":"`+th.BasicTeam.Id+`"}`)
	expired.CreateAt -= int64(11 * time.Minute / time.Millisecond)
	require.NoError(t, th.Store.Token().Save(expired))
	check(ctx, expired.Token)
}

func TestDropboxUploadChunkRetries(t *testing.T) {
	for _, upstreamResponseLost := range []bool{false, true} {
		name := "Mattermost response lost"
		if upstreamResponseLost {
			name = "Dropbox response lost"
		}
		t.Run(name, func(t *testing.T) {
			appends := 0
			serveTestDropbox(t, func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/oauth2/token":
					writeDropboxTestToken(w)
				case "/2/files/upload_session/start":
					io.WriteString(w, `{"session_id":"session"}`)
				case "/2/files/upload_session/append_v2":
					data, err := io.ReadAll(r.Body)
					assert.NoError(t, err)
					assert.Equal(t, "ab", string(data))
					appends++
					if upstreamResponseLost {
						if appends == 1 {
							w.WriteHeader(http.StatusServiceUnavailable)
							return
						}
						w.WriteHeader(http.StatusConflict)
						io.WriteString(w, `{"error":{".tag":"incorrect_offset","correct_offset":2}}`)
					}
				case "/2/files/upload_session/finish":
					io.WriteString(w, `{".tag":"file","name":"clip","path_display":"/clip","size":2}`)
				default:
					t.Errorf("unexpected endpoint %s", r.URL.Path)
					w.WriteHeader(http.StatusNotFound)
				}
			})
			app, ctx := testDropboxApp(t, model.DropboxConnection{})
			id, appErr := app.StartDropboxUpload(ctx, dropboxTestTeamID, "user", "", "clip", 2)
			require.Nil(t, appErr)
			appendChunk := func(data string) *model.AppError {
				return app.AppendDropboxUpload(ctx, dropboxTestTeamID, "user", id, 0, strings.NewReader(data))
			}
			first := appendChunk("ab")
			if upstreamResponseLost {
				require.NotNil(t, first)
			} else {
				require.Nil(t, first)
			}
			mismatch := appendChunk("xy")
			require.NotNil(t, mismatch)
			require.Equal(t, http.StatusBadRequest, mismatch.StatusCode)
			require.Nil(t, appendChunk("ab"))
			entry, appErr := app.FinishDropboxUpload(ctx, dropboxTestTeamID, "user", id)
			require.Nil(t, appErr)
			require.EqualValues(t, 2, entry.Size)
			if upstreamResponseLost {
				require.Equal(t, 2, appends)
			} else {
				require.Equal(t, 1, appends)
			}
		})
	}
}
