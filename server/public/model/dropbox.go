// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package model

import "strings"

// DropboxConnection is stored on the server and must not be returned to clients.
type DropboxConnection struct {
	TeamId, AccountId, AccountName, AccountEmail, RootNamespaceId, HomeNamespaceId, RootPath, RefreshToken, ConnectedBy string
	ConnectedAt                                                                                                         int64
}

type DropboxConnectionStatus struct {
	TeamId       string `json:"team_id"`
	Connected    bool   `json:"connected"`
	AccountName  string `json:"account_name"`
	AccountEmail string `json:"account_email"`
	RootPath     string `json:"root_path"`
	ConnectedAt  int64  `json:"connected_at"`
}

func (c *DropboxConnection) Status() *DropboxConnectionStatus {
	return &DropboxConnectionStatus{
		TeamId: c.TeamId, Connected: true, AccountName: c.AccountName,
		AccountEmail: c.AccountEmail, RootPath: c.RootPath, ConnectedAt: c.ConnectedAt,
	}
}

type DropboxEntry struct {
	Name       string `json:"name"`
	Path       string `json:"path"`
	IsFolder   bool   `json:"is_folder"`
	Size       int64  `json:"size"`
	ModifiedAt int64  `json:"modified_at"`
}

// DropboxImport is a Dropbox file being copied into the team's Files; FileInfo is set once it is there.
type DropboxImport struct {
	Id        string    `json:"id"`
	Path      string    `json:"path"`
	Size      int64     `json:"size"`
	Copied    int64     `json:"copied"`
	Done      bool      `json:"done"`
	DrivePath string    `json:"drive_path"`
	FileInfo  *FileInfo `json:"file_info,omitempty"`
	Stale     bool      `json:"stale,omitempty"` // Dropbox could not be reached; this is the last copy, maybe outdated
}

type DropboxListing struct {
	Entries []*DropboxEntry `json:"entries"`
	Path    string          `json:"path"`
}

// DropboxJoinPath joins a relative path under root. The account root is "".
func DropboxJoinPath(root, rel string) (string, bool) {
	segments := strings.FieldsFunc(rel, func(r rune) bool { return r == '/' || r == '\\' })
	for _, segment := range segments {
		if !IsValidDriveItemName(segment) {
			return "", false
		}
	}
	root = strings.TrimRight(root, "/")
	if len(segments) == 0 {
		return root, true
	}
	return root + "/" + strings.Join(segments, "/"), true
}

// DropboxRelPath strips the root prefix using Dropbox's case-insensitive paths.
func DropboxRelPath(root, full string) string {
	rootParts := strings.Split(strings.Trim(root, "/"), "/")
	full = strings.Trim(full, "/")
	fullParts := strings.Split(full, "/")
	if rootParts[0] == "" || len(fullParts) < len(rootParts) {
		return full
	}
	for i, part := range rootParts {
		if !strings.EqualFold(part, fullParts[i]) {
			return full
		}
	}
	return strings.Join(fullParts[len(rootParts):], "/")
}
