// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {act, fireEvent, renderWithContext, screen, userEvent} from 'tests/react_testing_utils';
import {addUpload, cancelDownload, cancelUpload, isAutoSend, removeUpload, setAutoSend, setUploadProgress, startDownload} from 'utils/background_uploads';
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
    const realXhr = global.XMLHttpRequest;
    const xhrs: Array<{abort: jest.Mock; onprogress?: (event: ProgressEvent) => void}> = [];

    beforeEach(() => {
        global.XMLHttpRequest = jest.fn(() => {
            const xhr = {open: jest.fn(), setRequestHeader: jest.fn(), getResponseHeader: jest.fn(() => null), send: jest.fn(), abort: jest.fn()};
            xhrs.push(xhr);
            return xhr;
        }) as unknown as typeof XMLHttpRequest;
    });

    afterEach(() => {
        act(() => {
            ['a', 'b', 'c'].forEach(removeUpload);
            ['download-0', 'download-1', 'download-2'].forEach(cancelDownload);
            setAutoSend('ch1', false);
        });
        global.XMLHttpRequest = realXhr;
        jest.useRealTimers();
        localStorage.clear();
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

        act(() => setUploadProgress('a', 40, 400));
        expect(screen.getByRole('progressbar', {name: 'a.png'})).toHaveAttribute('aria-valuenow', '40');
        expect(screen.getByText('40%')).toBeVisible();

        const header = screen.getByRole('button', {name: /Uploading 3 files/});
        await userEvent.click(header);
        expect(header).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByText('a.png')).not.toBeInTheDocument();
    });

    test('tracks upload speeds independently even when the displayed percentage stays the same', () => {
        jest.useFakeTimers({doNotFake: []});
        renderWithContext(<ChatUploadPanel/>, state);
        act(() => {
            addUpload(makeUpload('a', 'ch1'));
            addUpload(makeUpload('b', 'ch1'));
            setUploadProgress('a', 1, 1024 ** 2);
            setUploadProgress('b', 20, 2048);
            jest.advanceTimersByTime(500);
        });
        expect(screen.getByText('2 MB/s')).toBeVisible();
        expect(screen.getByText('4 kB/s')).toBeVisible();

        act(() => {
            setUploadProgress('a', 1, (1024 ** 2) + 4096);
            jest.advanceTimersByTime(500);
        });
        expect(screen.getByText('1%')).toBeVisible();
        expect(screen.getByText('8 kB/s')).toBeVisible();
        expect(screen.getByText('0 byte/s')).toBeVisible();

        act(() => {
            removeUpload('a');
            cancelUpload('b');
        });
        expect(jest.getTimerCount()).toBe(0);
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

    test('lists downloads next to uploads, and cancels them', async () => {
        act(() => {
            addUpload(makeUpload('a', 'ch1'));
            addUpload(makeUpload('b', 'ch1'));
            startDownload('http://localhost/api/v4/files/f1?download=1', 'report.pdf');
        });
        renderWithContext(<ChatUploadPanel/>, state);

        expect(screen.getByRole('status')).toHaveTextContent('Uploading 2 files · Downloading 1 file');
        expect(screen.getByText('Downloads')).toBeInTheDocument();

        await userEvent.click(screen.getByRole('button', {name: 'Cancel download of report.pdf'}));

        expect(xhrs[xhrs.length - 1].abort).toHaveBeenCalled();
        expect(screen.queryByText('report.pdf')).not.toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent(/^Uploading 2 files$/);
    });

    test('shows download speed even before the percentage is known', () => {
        jest.useFakeTimers({doNotFake: []});
        act(() => startDownload('http://localhost/api/v4/files/f2?download=1', 'x.zip'));
        renderWithContext(<ChatUploadPanel/>, state);

        expect(screen.getByRole('status')).toHaveTextContent(/^Downloading 1 file$/);
        const bar = screen.getByRole('progressbar', {name: 'x.zip'});
        expect(bar).not.toHaveAttribute('aria-valuenow');

        const xhr = xhrs[xhrs.length - 1];
        act(() => {
            xhr.onprogress!(new ProgressEvent('progress', {loaded: 1024, lengthComputable: true, total: 0}));
            jest.advanceTimersByTime(500);
        });
        expect(bar).not.toHaveAttribute('aria-valuenow');
        expect(screen.queryByText(/%/)).not.toBeInTheDocument();
        expect(screen.getByText('2 kB/s')).toBeVisible();

        act(() => {
            xhr.onprogress!(new ProgressEvent('progress', {loaded: 1024 ** 2, lengthComputable: true, total: 2.5 * (1024 ** 2)}));
            jest.advanceTimersByTime(500);
        });
        expect(bar).toHaveAttribute('aria-valuenow', '40');
        expect(screen.getByText('40%')).toBeVisible();
        expect(screen.getByText('2 MB/s')).toBeVisible();
    });

    // jsdom has no PointerEvent, so pointer events are sent as mouse events that carry coordinates
    const pointer = (target: Element | Window, type: string, clientX = 0, clientY = 0) => fireEvent(target, new MouseEvent(type, {bubbles: true, button: 0, clientX, clientY}));

    test('dragging the header moves the panel and remembers where, without collapsing it', () => {
        act(() => addUpload(makeUpload('a', 'ch1')));
        const {unmount} = renderWithContext(<ChatUploadPanel/>, state);
        const header = screen.getByRole('button', {name: /Uploading 1 file/});

        pointer(header, 'pointerdown', 10, 10);
        pointer(window, 'pointermove', 110, 60);
        pointer(window, 'pointerup');
        fireEvent.click(header);

        expect(screen.getByRole('region')).toHaveStyle({left: '100px', top: '50px'});
        expect(header).toHaveAttribute('aria-expanded', 'true');
        expect(JSON.parse(localStorage.getItem('chat_upload_panel_position')!)).toEqual({left: 100, top: 50});

        // A click without movement still toggles
        pointer(header, 'pointerdown', 10, 10);
        pointer(window, 'pointerup');
        fireEvent.click(header);
        expect(header).toHaveAttribute('aria-expanded', 'false');

        unmount();
        renderWithContext(<ChatUploadPanel/>, state);
        expect(screen.getByRole('region')).toHaveStyle({left: '100px', top: '50px'});
    });

    test('keeps a stored position inside the window', () => {
        localStorage.setItem('chat_upload_panel_position', JSON.stringify({left: 5000, top: -20}));
        act(() => addUpload(makeUpload('a', 'ch1')));
        renderWithContext(<ChatUploadPanel/>, state);

        expect(screen.getByRole('region')).toHaveStyle({left: `${window.innerWidth}px`, top: '0px'});
    });

    test('cancelUpload ignores unknown uploads', () => {
        expect(() => cancelUpload('missing')).not.toThrow();
    });
});
