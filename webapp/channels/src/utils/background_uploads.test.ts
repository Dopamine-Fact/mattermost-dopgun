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
        global.XMLHttpRequest = realXhr;
        jest.restoreAllMocks();
    });

    test('tracks progress, then saves the blob under the file name', () => {
        act(() => startDownload('http://localhost/api/v4/files/f1?download=1', 'report.pdf'));
        const xhr = FakeXhr.last;
        expect(xhr.send).toHaveBeenCalled();
        expect(Object.values(getState().downloads)).toMatchObject([{name: 'report.pdf', percent: 0}]);

        act(() => xhr.onprogress!({lengthComputable: true, loaded: 25, total: 100}));
        expect(Object.values(getState().downloads)[0].percent).toBe(25);

        xhr.status = 200;
        xhr.response = new Blob(['x']);
        act(() => xhr.onload!());
        expect(getState().downloads).toEqual({});
        expect(clicked).toEqual([{href: 'blob:file', download: 'report.pdf'}]);
    });

    test('falls back to the browser download when the request fails', () => {
        act(() => startDownload('http://localhost/api/v4/files/f2?download=1', 'a.zip'));
        act(() => FakeXhr.last.onerror!());

        expect(getState().downloads).toEqual({});
        expect(clicked).toEqual([{href: 'http://localhost/api/v4/files/f2?download=1', download: 'a.zip'}]);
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
    });

    test('a plain click is tracked, a modified click is left to the browser', () => {
        const a = document.createElement('a');
        a.href = 'http://localhost/api/v4/files/f5?download=1';
        const click = (init: Partial<React.MouseEvent<HTMLElement>>) => {
            const e = {button: 0, defaultPrevented: false, currentTarget: a, preventDefault: jest.fn(), ...init} as unknown as React.MouseEvent<HTMLElement>;
            act(() => trackDownloadClick(e, 'd.png'));
            return e;
        };

        expect(click({metaKey: true}).preventDefault).not.toHaveBeenCalled();
        expect(FakeXhr.last.url).not.toBe(a.href);

        expect(click({}).preventDefault).toHaveBeenCalled();
        expect(FakeXhr.last.url).toBe(a.href);
        act(() => cancelDownload(Object.keys(getState().downloads)[0]));
    });
});
