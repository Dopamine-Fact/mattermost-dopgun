// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, renderHook} from '@testing-library/react';
import type React from 'react';

import {cancelDownload, startDownload, trackDownloadClick, useBackgroundUploads} from './background_uploads';

// Stands in for XMLHttpRequest so a test drives each request's events by hand
class FakeXhr {
    static last: FakeXhr;
    url = '';
    status = 0;
    response: unknown = null;
    responseType = '';
    onprogress?: (e: Partial<ProgressEvent>) => void;
    onload?: () => void;
    onerror?: () => void;
    open = jest.fn((_method: string, url: string) => {
        this.url = url;
    });
    setRequestHeader = jest.fn();
    getResponseHeader = jest.fn().mockReturnValue(null);
    send = jest.fn();
    abort = jest.fn();
    constructor() {
        FakeXhr.last = this;
    }
}

describe('background downloads', () => {
    const realXhr = global.XMLHttpRequest;
    let clicked: Array<{href: string; download: string}>;
    let getState: () => ReturnType<typeof useBackgroundUploads>;

    beforeEach(() => {
        jest.useFakeTimers({doNotFake: []});
        global.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
        URL.createObjectURL = jest.fn(() => 'blob:file');
        URL.revokeObjectURL = jest.fn();
        clicked = [];
        jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
            clicked.push({href: this.href, download: this.download});
        });
        const {result} = renderHook(() => useBackgroundUploads());
        getState = () => result.current;
    });

    afterEach(() => {
        act(() => Object.keys(getState().downloads).forEach(cancelDownload));
        jest.useRealTimers();
        global.XMLHttpRequest = realXhr;
        jest.restoreAllMocks();
    });

    test('tracks progress, then saves the blob under the file name', () => {
        act(() => startDownload('http://localhost/api/v4/files/f1?download=1', 'report.pdf'));
        const xhr = FakeXhr.last;
        expect(xhr.send).toHaveBeenCalled();
        const [download] = Object.values(getState().downloads);
        expect(download.name).toBe('report.pdf');
        expect(download.percent).toBeUndefined();

        act(() => xhr.onprogress!({lengthComputable: true, loaded: 25, total: 100}));
        expect(Object.values(getState().downloads)[0].percent).toBe(25);

        xhr.status = 200;
        xhr.response = new Blob(['x']);
        act(() => xhr.onload!());
        expect(getState().downloads).toEqual({});
        expect(clicked).toEqual([{href: 'blob:file', download: 'report.pdf'}]);

        // The desktop app fetches the URL again once its save dialog closes, so it has to outlive the dialog
        act(() => jest.advanceTimersByTime(5 * 60 * 1000));
        expect(URL.revokeObjectURL).not.toHaveBeenCalled();
        act(() => jest.advanceTimersByTime(5 * 60 * 1000));
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:file');
        expect(jest.getTimerCount()).toBe(0);
    });

    test('uses the uncompressed size for gzip responses without a computable length', () => {
        act(() => startDownload('/files/f1', 'report.pdf'));
        const xhr = FakeXhr.last;
        xhr.getResponseHeader.mockReturnValue('400');

        act(() => xhr.onprogress!({lengthComputable: false, loaded: 100, total: 0}));
        const [download] = Object.values(getState().downloads);
        expect(xhr.getResponseHeader).toHaveBeenCalledWith('X-Uncompressed-Content-Length');
        expect(download.percent).toBe(25);
    });

    test('measures each download independently, including unknown totals, stalls and resumes', () => {
        act(() => startDownload('/files/f1', 'first.zip', 1000000));
        const first = FakeXhr.last;
        act(() => startDownload('/files/f2', 'second.zip'));
        const second = FakeXhr.last;
        const [firstId, secondId] = Object.keys(getState().downloads);

        act(() => {
            first.onprogress!({loaded: 5000});
            second.onprogress!({loaded: 1024});
            jest.advanceTimersByTime(500);
        });
        expect(getState().downloads[firstId]).toMatchObject({percent: 0, bytesPerSecond: 10000});
        expect(getState().downloads[secondId].bytesPerSecond).toBe(2048);
        expect(getState().downloads[secondId].percent).toBeUndefined();

        act(() => {
            first.onprogress!({loaded: 6000});
            jest.advanceTimersByTime(500);
        });
        expect(getState().downloads[firstId]).toMatchObject({percent: 0, bytesPerSecond: 2000});
        expect(getState().downloads[secondId].bytesPerSecond).toBe(0);

        act(() => {
            second.onprogress!({loaded: 1536});
            jest.advanceTimersByTime(500);
        });
        expect(getState().downloads[secondId].bytesPerSecond).toBe(1024);
    });

    test('uses the attachment size for an invalid size header, then prefers the measured total', () => {
        act(() => startDownload('/files/f1', 'report.pdf', 400));
        const xhr = FakeXhr.last;
        xhr.getResponseHeader.mockReturnValue('invalid');
        act(() => xhr.onprogress!({lengthComputable: false, loaded: 100, total: 0}));
        const [download] = Object.values(getState().downloads);
        expect(download.percent).toBe(25);

        act(() => xhr.onprogress!({lengthComputable: true, loaded: 150, total: 300}));
        expect(getState().downloads[download.id].percent).toBe(50);
    });

    test('falls back to the browser download when the request fails', () => {
        act(() => startDownload('http://localhost/api/v4/files/f2?download=1', 'a.zip'));
        act(() => FakeXhr.last.onerror!());

        expect(getState().downloads).toEqual({});
        expect(clicked).toEqual([{href: 'http://localhost/api/v4/files/f2?download=1', download: 'a.zip'}]);
        expect(jest.getTimerCount()).toBe(0);
    });

    test('falls back to the browser download on an error status', () => {
        act(() => startDownload('http://localhost/api/v4/files/f3?download=1', 'b.zip'));
        FakeXhr.last.status = 500;
        act(() => FakeXhr.last.onload!());

        expect(clicked).toEqual([{href: 'http://localhost/api/v4/files/f3?download=1', download: 'b.zip'}]);
    });

    test('cancel aborts the request and saves nothing', () => {
        act(() => startDownload('http://localhost/api/v4/files/f4?download=1', 'c.zip'));
        const xhr = FakeXhr.last;
        const [id] = Object.keys(getState().downloads);

        act(() => cancelDownload(id));

        expect(xhr.abort).toHaveBeenCalled();
        expect(getState().downloads).toEqual({});
        expect(clicked).toEqual([]);
        expect(jest.getTimerCount()).toBe(0);
    });

    test('a plain click is tracked, a modified click is left to the browser', () => {
        const a = document.createElement('a');
        a.href = 'http://localhost/api/v4/files/f5?download=1';
        const click = (init: Partial<React.MouseEvent<HTMLElement>>) => {
            const e = {button: 0, defaultPrevented: false, currentTarget: a, preventDefault: jest.fn(), ...init} as unknown as React.MouseEvent<HTMLElement>;
            act(() => trackDownloadClick(e, 'd.png', 200));
            return e;
        };

        expect(click({metaKey: true}).preventDefault).not.toHaveBeenCalled();
        expect(FakeXhr.last.url).not.toBe(a.href);

        expect(click({}).preventDefault).toHaveBeenCalled();
        expect(FakeXhr.last.url).toBe(a.href);
        act(() => FakeXhr.last.onprogress!({lengthComputable: false, loaded: 100, total: 0}));
        expect(Object.values(getState().downloads)[0].percent).toBe(50);
    });
});
