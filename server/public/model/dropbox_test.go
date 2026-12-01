// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package model

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestDropboxJoinPath(t *testing.T) {
	for _, tt := range []struct{ root, relative, want string }{
		{"", "", ""},
		{"", "a/b", "/a/b"},
		{"/Şirket", "Çekim", "/Şirket/Çekim"},
		{"/Şirket/", "/x/", "/Şirket/x"},
	} {
		path, ok := DropboxJoinPath(tt.root, tt.relative)
		require.True(t, ok)
		require.Equal(t, tt.want, path)
	}
	for _, relative := range []string{"../x", "a/../../b", "a/..", `a\..\b`, "a/./b", "a/x?"} {
		_, ok := DropboxJoinPath("/team", relative)
		require.False(t, ok, "%q", relative)
	}
}

func TestDropboxRelPath(t *testing.T) {
	require.Equal(t, "Çekim/a.mov", DropboxRelPath("/Şirket", "/şirket/Çekim/a.mov"))
	require.Equal(t, "a", DropboxRelPath("", "/a"))
}

func TestParseTeamFilesTemplateDropbox(t *testing.T) {
	folders, err := ParseTeamFilesTemplate(`[{"name":"DROPBOX","kind":"dropbox"}]`)
	require.Nil(t, err)
	require.True(t, folders[0].IsVirtual())
	_, err = ParseTeamFilesTemplate(`[{"name":"DROPBOX","kind":"dropbox","children":[{"name":"child"}]}]`)
	require.NotNil(t, err)
}

func TestConfigDefaultsDropbox(t *testing.T) {
	var config Config
	config.SetDefaults()
	require.False(t, *config.DropboxSettings.Enable)
	require.EqualValues(t, 10240, *config.DropboxSettings.MaxUploadSizeMB)
	config.DropboxSettings.AppSecret = NewPointer("test-secret")
	config.Sanitize(nil, nil)
	require.Equal(t, FakeSetting, *config.DropboxSettings.AppSecret)
}
