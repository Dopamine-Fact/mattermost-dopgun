// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type React from 'react';

import type {FileInfo} from '@mattermost/types/files';

import {onSubmit} from 'actions/views/create_comment';

import {act, renderHookWithContext} from 'tests/react_testing_utils';
import {isAutoSend, setAutoSend} from 'utils/background_uploads';
import {TestHelper} from 'utils/test_helper';

import type {PostDraft} from 'types/store/draft';

import useUploadFiles from './use_upload_files';

jest.mock('components/file_upload', () => () => null);
jest.mock('components/file_preview', () => () => null);
jest.mock('actions/views/create_comment', () => ({
    onSubmit: jest.fn(() => () => Promise.resolve({data: true})),
}));

describe('useUploadFiles ABAC upload gate', () => {
    const channel = TestHelper.getChannelMock({id: 'channelid1channelid1channelid1', team_id: 'teamid1teamid1teamid1teamid1te'});
    const channelId = channel.id;
    const draft = {message: '', fileInfos: [], uploadsInProgress: [], channelId, rootId: ''} as unknown as PostDraft;

    function stateWithDecision(decision?: {allowed: boolean; evaluated: boolean}) {
        return {
            entities: {
                channels: {channels: {[channelId]: channel}},
                general: {
                    config: {FeatureFlagPermissionPolicies: 'true'},
                    license: {},
                },
                renderPermissions: {
                    byResource: decision ? {
                        channel: {
                            [channelId]: {
                                upload_file_attachment: {...decision, generation: 1},
                            },
                        },
                    } : {},
                },
            },
        };
    }

    function renderUpload(initialState: ReturnType<typeof stateWithDecision>) {
        return renderHookWithContext(() => useUploadFiles(
            draft,
            '',
            channelId,
            false,
            {current: {}},
            false, // isDisabled
            {current: null} as any,
            jest.fn(),
            jest.fn(),
            jest.fn(),
            false, // isPostBeingEdited
        ), initialState);
    }

    test('renders the upload control enabled when policy allows upload', () => {
        const {result} = renderUpload(stateWithDecision({allowed: true, evaluated: true}));

        const [, fileUploadJSX] = result.current as [unknown, React.ReactElement<any>];
        expect(fileUploadJSX.props.disabledByPolicy).toBe(false);
    });

    test('renders the upload control disabled when policy denies upload', () => {
        const {result} = renderUpload(stateWithDecision({allowed: false, evaluated: true}));

        const [, fileUploadJSX] = result.current as [unknown, React.ReactElement<any>];
        expect(fileUploadJSX.props.disabledByPolicy).toBe(true);
    });

    test('renders the upload control enabled while no decision is cached', () => {
        const {result} = renderUpload(stateWithDecision());

        const [, fileUploadJSX] = result.current as [unknown, React.ReactElement<any>];
        expect(fileUploadJSX.props.disabledByPolicy).toBe(false);
    });
});

describe('useUploadFiles send when done', () => {
    const channelId = 'ch1';
    const draft = {message: 'here it is', fileInfos: [], uploadsInProgress: ['c1'], channelId, rootId: '', createAt: 0, updateAt: 0} as PostDraft;
    const fileInfo = {id: 'f1', name: 'a.png'} as FileInfo;

    afterEach(() => {
        setAutoSend(channelId, false);
        jest.clearAllMocks();
    });

    async function finishUpload() {
        const handleDraftChange = jest.fn();
        const {result} = renderHookWithContext(() => useUploadFiles(
            draft,
            '',
            channelId,
            false,
            {current: {[channelId]: draft}},
            false,
            {current: null} as any,
            handleDraftChange,
            jest.fn(),
            jest.fn(),
        ));
        const [, fileUploadJSX] = result.current as [unknown, React.ReactElement<any>];

        await act(async () => {
            fileUploadJSX.props.onFileUpload([fileInfo], ['c1'], channelId, '');
        });

        return handleDraftChange;
    }

    test('sends the draft once its last upload finishes', async () => {
        setAutoSend(channelId, true);
        const handleDraftChange = await finishUpload();

        expect(onSubmit).toHaveBeenCalledWith(channelId, '', expect.objectContaining({message: 'here it is', fileInfos: [fileInfo], uploadsInProgress: []}), {});
        expect(handleDraftChange).toHaveBeenLastCalledWith(expect.objectContaining({message: '', fileInfos: [], channelId}), {instant: true});
        expect(isAutoSend(channelId)).toBe(false);
    });

    test('only attaches the file when it is off', async () => {
        const handleDraftChange = await finishUpload();

        expect(onSubmit).not.toHaveBeenCalled();
        expect(handleDraftChange).toHaveBeenCalledWith(expect.objectContaining({fileInfos: [fileInfo], uploadsInProgress: []}), {instant: true});
    });
});
