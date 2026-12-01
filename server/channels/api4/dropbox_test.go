// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package api4

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/v8/config"
)

type dropboxTestTransport struct {
	target *url.URL
}

func (d dropboxTestTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	req := r.Clone(r.Context())
	req.URL.Scheme, req.URL.Host = d.target.Scheme, d.target.Host
	req.Host = d.target.Host
	return http.DefaultTransport.RoundTrip(req)
}

func TestDropboxTeamAndAdminRoutes(t *testing.T) {
	th := Setup(t).InitBasic(t)
	th.App.Srv().SetLicense(model.NewTestLicenseSKU(model.LicenseShortSkuEnterprise))
	th.App.UpdateConfig(func(config *model.Config) {
		*config.GuestAccountsSettings.Enable = true
		*config.DropboxSettings.Enable = true
		*config.DropboxSettings.AppKey = "test-key"
		*config.DropboxSettings.AppSecret = "test-secret"
	})
	fake := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth2/token":
			io.WriteString(w, `{"access_token":"test-access","expires_in":3600}`)
		case "/2/files/list_folder":
			var arg map[string]string
			assert.NoError(t, json.NewDecoder(r.Body).Decode(&arg))
			assert.Equal(t, "/Team", arg["path"])
			io.WriteString(w, `{"entries":[{".tag":"folder","name":"Shots","path_display":"/Team/Shots"}]}`)
		case "/2/files/upload_session/start":
			io.WriteString(w, `{"session_id":"session"}`)
		case "/2/files/get_thumbnail_v2":
			var arg struct {
				Resource struct {
					Path string `json:"path"`
				} `json:"resource"`
				Size string `json:"size"`
			}
			assert.NoError(t, json.Unmarshal([]byte(r.Header.Get("Dropbox-API-Arg")), &arg))
			assert.Equal(t, "/Team/Shots/a.png", arg.Resource.Path)
			assert.Equal(t, "w1024h768", arg.Size)
			io.WriteString(w, "jpeg")
		default:
			t.Errorf("unexpected endpoint %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(fake.Close)
	target, err := url.Parse(fake.URL)
	require.NoError(t, err)
	th.Server.SetDropboxHTTPTransportForTests(dropboxTestTransport{target: target})

	otherClient := th.CreateClient()
	_, _, err = otherClient.Login(context.Background(), th.BasicUser2.Email, th.BasicUser2.Password)
	require.NoError(t, err)
	otherTeam := th.CreateTeamWithClient(t, otherClient)
	_, guestClient := th.CreateGuestAndClient(t)
	for _, teamID := range []string{th.BasicTeam.Id, otherTeam.Id} {
		require.Nil(t, th.App.SaveDropboxConnection(&model.DropboxConnection{
			TeamId: teamID, RefreshToken: "test-refresh", RootPath: "/Team", AccountName: "Test Account",
		}))
		t.Cleanup(func() { th.App.DeleteDropboxConnection(teamID) })
	}

	ctx := context.Background()
	teamRoute := "/teams/" + th.BasicTeam.Id + "/dropbox"
	otherRoute := "/teams/" + otherTeam.Id + "/dropbox"

	t.Run("members can list relative entries", func(t *testing.T) {
		res, err := th.Client.DoAPIGet(ctx, teamRoute+"/items", "")
		require.NoError(t, err)
		defer res.Body.Close()
		var listing model.DropboxListing
		require.NoError(t, json.NewDecoder(res.Body).Decode(&listing))
		require.Equal(t, []*model.DropboxEntry{{Name: "Shots", Path: "Shots", IsFolder: true}}, listing.Entries)
	})

	t.Run("guests and nonmembers are forbidden", func(t *testing.T) {
		for _, tc := range []struct {
			client *model.Client4
			route  string
		}{
			{guestClient, teamRoute},
			{th.Client, otherRoute},
			{th.SystemAdminClient, otherRoute},
		} {
			res, err := tc.client.DoAPIGet(ctx, tc.route+"/items", "")
			require.Error(t, err)
			require.Equal(t, http.StatusForbidden, res.StatusCode)
		}
	})

	t.Run("cross team finish is hidden", func(t *testing.T) {
		res, err := otherClient.DoAPIPost(ctx, otherRoute+"/uploads", `{"path":"","name":"file","size":0}`)
		require.NoError(t, err)
		defer res.Body.Close()
		var start map[string]string
		require.NoError(t, json.NewDecoder(res.Body).Decode(&start))
		require.True(t, model.IsValidId(start["upload_id"]))
		res, err = th.Client.DoAPIPost(ctx, teamRoute+"/uploads/"+start["upload_id"]+"/finish", "")
		require.Error(t, err)
		require.Equal(t, http.StatusNotFound, res.StatusCode)
	})

	t.Run("thumbnails are proxied as images", func(t *testing.T) {
		res, err := th.Client.DoAPIGet(ctx, teamRoute+"/thumbnail?path=Shots%2Fa.png&size=w1024h768", "")
		require.NoError(t, err)
		defer res.Body.Close()
		require.Equal(t, "image/jpeg", res.Header.Get("Content-Type"))
		body, err := io.ReadAll(res.Body)
		require.NoError(t, err)
		require.Equal(t, "jpeg", string(body))

		res, err = th.Client.DoAPIGet(ctx, teamRoute+"/thumbnail?path=..%2Fa.png", "")
		require.Error(t, err)
		require.Equal(t, http.StatusBadRequest, res.StatusCode)
		res, err = th.Client.DoAPIGet(ctx, otherRoute+"/thumbnail?path=Shots%2Fa.png", "")
		require.Error(t, err)
		require.Equal(t, http.StatusForbidden, res.StatusCode)
	})

	t.Run("imports need the team files and their own id", func(t *testing.T) {
		res, err := th.Client.DoAPIPost(ctx, teamRoute+"/imports", `{"path":"Shots/a.png"}`)
		require.Error(t, err)
		require.Equal(t, http.StatusForbidden, res.StatusCode, "a team without its Files template has nowhere to put the copy")
		res, err = th.Client.DoAPIPost(ctx, teamRoute+"/imports", `{"path":"../a.png"}`)
		require.Error(t, err)
		require.Equal(t, http.StatusBadRequest, res.StatusCode)
		res, err = th.Client.DoAPIGet(ctx, teamRoute+"/imports/"+model.NewId(), "")
		require.Error(t, err)
		require.Equal(t, http.StatusNotFound, res.StatusCode)
	})

	t.Run("admin statuses omit secrets", func(t *testing.T) {
		const route = "/dropbox/connections"
		res, err := th.Client.DoAPIGet(ctx, route, "")
		require.Error(t, err)
		require.Equal(t, http.StatusForbidden, res.StatusCode)
		res, err = th.SystemAdminClient.DoAPIGet(ctx, route, "")
		require.NoError(t, err)
		defer res.Body.Close()
		body, err := io.ReadAll(res.Body)
		require.NoError(t, err)
		require.Contains(t, string(body), "Test Account")
		require.NotContains(t, strings.ToLower(string(body)), "refreshtoken")
		require.NotContains(t, strings.ToLower(string(body)), "refresh_token")
		require.NotContains(t, string(body), "test-refresh")
		require.NotContains(t, string(body), "test-secret")
	})

	t.Run("paths cannot escape the root", func(t *testing.T) {
		for _, path := range []string{"../x", "a/../../b", "/abs", `a\..\b`} {
			res, err := th.Client.DoAPIGet(ctx, teamRoute+"/items?path="+url.QueryEscape(path), "")
			require.Error(t, err)
			require.Equal(t, http.StatusBadRequest, res.StatusCode)
		}
	})

	t.Run("admin can change the root and disconnect", func(t *testing.T) {
		route := th.SystemAdminClient.APIURL + "/dropbox/connections/" + otherTeam.Id
		res, err := th.SystemAdminClient.DoAPIRequest(ctx, http.MethodPatch, route, `{"root_path":"/Şirket/Çekim/"}`, "")
		require.NoError(t, err)
		defer res.Body.Close()
		var status model.DropboxConnectionStatus
		require.NoError(t, json.NewDecoder(res.Body).Decode(&status))
		require.Equal(t, "/Şirket/Çekim", status.RootPath)
		res, err = th.SystemAdminClient.DoAPIRequest(ctx, http.MethodDelete, route, "", "")
		require.NoError(t, err)
		res.Body.Close()
		res, err = otherClient.DoAPIGet(ctx, otherRoute+"/items", "")
		require.Error(t, err)
		require.Equal(t, http.StatusConflict, res.StatusCode)
	})
}

func TestDropboxConfigAuditMasksAppSecret(t *testing.T) {
	before, after := &model.Config{}, &model.Config{}
	before.SetDefaults()
	after.SetDefaults()
	*before.DropboxSettings.AppSecret = "previous-test-secret"
	*after.DropboxSettings.AppSecret = "new-test-secret"
	diffs, err := config.Diff(before, after)
	require.NoError(t, err)
	data, err := json.Marshal(diffs.Auditable())
	require.NoError(t, err)
	require.Contains(t, string(data), "DropboxSettings.AppSecret")
	require.NotContains(t, string(data), "test-secret")
}

func TestDropboxConsoleURL(t *testing.T) {
	query := url.Values{"connected": {"team1"}}
	// A SiteURL without a path gives subpath "/"; "//admin_console" would be read as a host.
	assert.Equal(t, "/admin_console/integrations/dropbox?connected=team1", dropboxConsoleURL("/", query))
	assert.Equal(t, "/mm/admin_console/integrations/dropbox?connected=team1", dropboxConsoleURL("/mm", query))
}
