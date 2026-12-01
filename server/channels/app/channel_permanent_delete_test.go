// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

package app

import (
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// TestPermanentDeleteChannelForkData checks that the fork's per-channel data goes with the channel.
func TestPermanentDeleteChannelForkData(t *testing.T) {
	th := setupDrive(t)
	s := th.App.Srv().Store()
	ch := th.CreateChannel(t, th.BasicTeam)
	other := th.CreateChannel(t, th.BasicTeam)

	newSection := func(channelID string) *model.TaskSection {
		section, err := s.Task().SaveSection(&model.TaskSection{TeamId: th.BasicTeam.Id, Name: "Episode", ChannelId: channelID})
		require.NoError(t, err)
		return section
	}
	newTask := func(sectionID, parentID string) *model.Task {
		task, err := s.Task().Save(&model.Task{TeamId: th.BasicTeam.Id, SectionId: sectionID, ParentId: parentID, Title: "Shot", Status: model.TaskStatusTodo, CreatorId: th.BasicUser.Id})
		require.NoError(t, err)
		return task
	}

	section := newSection(ch.Id)
	task := newTask(section.Id, "")
	keptSection := newSection(other.Id)
	keptTask := newTask(keptSection.Id, "")
	crossSubtask := newTask(keptSection.Id, task.Id)

	comment, err := s.Task().SaveComment(&model.TaskComment{TaskId: task.Id, UserId: th.BasicUser.Id, Message: "ok"})
	require.NoError(t, err)
	stage, err := s.Task().SaveStage(&model.TaskStage{TeamId: th.BasicTeam.Id, SectionId: section.Id, Name: "Layout", TaskIds: model.StringArray{task.Id}})
	require.NoError(t, err)
	keptStage, err := s.Task().SaveStage(&model.TaskStage{TeamId: th.BasicTeam.Id, SectionId: keptSection.Id, Name: "Layout"})
	require.NoError(t, err)
	_, err = s.Task().SaveSectionVideo(&model.TaskSectionVideo{SectionId: section.Id, FileId: model.NewId(), CreatorId: th.BasicUser.Id})
	require.NoError(t, err)

	_, err = s.Canvas().Save(&model.Canvas{ChannelId: ch.Id, TeamId: th.BasicTeam.Id, CreatorId: th.BasicUser.Id})
	require.NoError(t, err)
	_, err = s.Canvas().AppendUpdate(ch.Id, th.BasicUser.Id, []byte{1})
	require.NoError(t, err)
	_, err = s.Canvas().Save(&model.Canvas{ChannelId: other.Id, TeamId: th.BasicTeam.Id, CreatorId: th.BasicUser.Id})
	require.NoError(t, err)

	folder := driveFolder(t, th, th.BasicUser, ch, "", "Shared")
	require.NoError(t, s.DriveItem().SetShares(folder.Id, []string{model.NewId()}, th.BasicUser.Id))

	require.Nil(t, th.App.PermanentDeleteChannel(th.Context, ch))

	_, err = s.Task().GetSection(section.Id)
	require.Error(t, err, "section of the deleted channel")
	_, err = s.Task().Get(task.Id)
	require.Error(t, err, "task of the deleted channel")
	_, err = s.Task().GetComment(comment.Id)
	require.Error(t, err, "comment on a deleted task")
	_, err = s.Task().GetStage(stage.Id)
	require.Error(t, err, "stage of the deleted section")
	videos, err := s.Task().GetSectionVideos(section.Id)
	require.NoError(t, err)
	require.Empty(t, videos)
	_, err = s.Canvas().Get(ch.Id)
	require.Error(t, err, "canvas of the deleted channel")
	_, err = s.Canvas().GetState(ch.Id, 0)
	require.Error(t, err, "canvas updates of the deleted channel")
	shares, err := s.DriveItem().GetShares([]string{folder.Id})
	require.NoError(t, err)
	require.Empty(t, shares)

	// Other channels keep their data; a subtask elsewhere is detached from its deleted parent.
	_, err = s.Task().GetSection(keptSection.Id)
	require.NoError(t, err)
	_, err = s.Task().Get(keptTask.Id)
	require.NoError(t, err)
	_, err = s.Task().GetStage(keptStage.Id)
	require.NoError(t, err)
	sub, err := s.Task().Get(crossSubtask.Id)
	require.NoError(t, err)
	require.Empty(t, sub.ParentId)
	_, err = s.Canvas().Get(other.Id)
	require.NoError(t, err)
}
