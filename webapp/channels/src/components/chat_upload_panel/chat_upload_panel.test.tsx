// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {act, renderWithContext, screen, userEvent} from 'tests/react_testing_utils';
import {addUpload, cancelUpload, isAutoSend, removeUpload, setAutoSend, setUploadPercent} from 'utils/background_uploads';
import {TestHelper} from 'utils/test_helper';

import ChatUploadPanel from './chat_upload_panel';

const makeUpload = (clientId: string, channelId: string, rootId = '') => ({
    clientId,
    channelId,
    rootId,
    name: `${clientId}.png`,
    percent: 0,
    xhr: {abort: jest.fn()} as unknown as XMLHttpRequest,
    onCancel: jest.fn(),
});

const state = {
    entities: {
        channels: {
            channels: {
                ch1: TestHelper.getChannelMock({id: 'ch1', display_name: 'Town Square'}),
            },
        },
    },
};

describe('ChatUploadPanel', () => {
    afterEach(() => {
        act(() => {
            ['a', 'b', 'c'].forEach(removeUpload);
            setAutoSend('ch1', false);
        });
    });

    test('shows nothing without uploads', () => {
        const {container} = renderWithContext(<ChatUploadPanel/>, state);
        expect(container).toBeEmptyDOMElement();
    });

    test('groups uploads by channel, collapses, and follows progress', async () => {
        act(() => {
            addUpload(makeUpload('a', 'ch1'));
            addUpload(makeUpload('b', 'ch1'));
            addUpload(makeUpload('c', 'ch2', 'root1'));
        });
        renderWithContext(<ChatUploadPanel/>, state);

        expect(screen.getByRole('status')).toHaveTextContent('Uploading 3 files');
        expect(screen.getByText('Town Square')).toBeInTheDocument();
        expect(screen.getByText('Reply in ch2')).toBeInTheDocument();

        act(() => setUploadPercent('a', 40));
        expect(screen.getByRole('progressbar', {name: 'a.png'})).toHaveAttribute('aria-valuenow', '40');

        const header = screen.getByRole('button', {name: /Uploading 3 files/});
        await userEvent.click(header);
        expect(header).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByText('a.png')).not.toBeInTheDocument();
    });

    test('cancel aborts the request and takes it out of the draft', async () => {
        const upload = makeUpload('a', 'ch1');
        act(() => addUpload(upload));
        renderWithContext(<ChatUploadPanel/>, state);

        await userEvent.click(screen.getByRole('button', {name: 'Cancel upload of a.png'}));

        expect(upload.xhr.abort).toHaveBeenCalled();
        expect(upload.onCancel).toHaveBeenCalled();
        expect(screen.queryByText('a.png')).not.toBeInTheDocument();
    });

    test('send when done is stored per channel', async () => {
        act(() => addUpload(makeUpload('a', 'ch1')));
        renderWithContext(<ChatUploadPanel/>, state);

        await userEvent.click(screen.getByRole('checkbox', {name: 'Send when done'}));
        expect(isAutoSend('ch1')).toBe(true);
    });

    test('cancelUpload ignores unknown uploads', () => {
        expect(() => cancelUpload('missing')).not.toThrow();
    });
});
