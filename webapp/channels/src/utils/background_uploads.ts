// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type React from 'react';
import {useSyncExternalStore} from 'react';

import {Client4} from 'mattermost-redux/client';

type Transfer = {
    name: string;
    xhr: XMLHttpRequest;
    bytesPerSecond?: number;
    speedTracker: ReturnType<typeof trackSpeed>;
};

// Uploads outlive the composer that started them, so they are tracked here instead of in component state.
// The XHR is not serializable, which is why this lives outside Redux.
export type BackgroundUpload = Transfer & {
    clientId: string;
    channelId: string;
    rootId: string;
    percent: number;

    // Takes the upload out of its draft, the way removing its preview in the composer does
    onCancel: () => void;
};

// Chat file downloads, shown in the same panel so they too survive channel switches
export type BackgroundDownload = Transfer & {
    id: string;
    percent?: number;
};

type State = {
    uploads: Record<string, BackgroundUpload>;
    downloads: Record<string, BackgroundDownload>;

    // Draft keys (rootId || channelId) whose message is sent once their last upload finishes
    autoSend: Record<string, boolean>;
};

let state: State = {uploads: {}, downloads: {}, autoSend: {}};
const listeners = new Set<() => void>();

const setState = (next: State) => {
    state = next;
    listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
};

export const getDraftKey = (channelId: string, rootId?: string) => rootId || channelId;

type TransferGroup = 'uploads' | 'downloads';

function updateTransfer(group: TransferGroup, id: string, field: 'percent' | 'bytesPerSecond', value: number) {
    const transfer = state[group][id];
    if (transfer && transfer[field] !== value) {
        setState({...state, [group]: {...state[group], [id]: {...transfer, [field]: value}}});
    }
}

// Sample independently of progress events so a stalled transfer drops to zero.
function trackSpeed(group: TransferGroup, id: string) {
    let loaded = 0;
    let lastLoaded = 0;
    let lastTime = performance.now();
    const timer = window.setInterval(() => {
        const now = performance.now();
        const elapsed = now - lastTime;
        if (elapsed > 0) {
            updateTransfer(group, id, 'bytesPerSecond', Math.round(((loaded - lastLoaded) * 1000) / elapsed));
            lastLoaded = loaded;
            lastTime = now;
        }
    }, 500);

    return {
        record: (bytes: number) => {
            loaded = bytes;
        },
        stop: () => window.clearInterval(timer),
    };
}

export function addUpload(upload: Omit<BackgroundUpload, 'speedTracker'>) {
    const {clientId} = upload;
    state.uploads[clientId]?.speedTracker.stop();
    const speedTracker = trackSpeed('uploads', clientId);
    setState({...state, uploads: {...state.uploads, [clientId]: {...upload, speedTracker}}});
}

export function setUploadProgress(clientId: string, percent: number, loaded: number) {
    state.uploads[clientId]?.speedTracker.record(loaded);
    updateTransfer('uploads', clientId, 'percent', percent);
}

export function removeUpload(clientId: string) {
    if (!state.uploads[clientId]) {
        return;
    }
    state.uploads[clientId].speedTracker.stop();
    const uploads = {...state.uploads};
    Reflect.deleteProperty(uploads, clientId);
    setState({...state, uploads});
}

// Stops the request only; the caller updates the draft
export function abortUpload(clientId: string) {
    state.uploads[clientId]?.xhr.abort();
    removeUpload(clientId);
}

// Stops the request and takes it out of its draft, for callers that do not hold the draft
export function cancelUpload(clientId: string) {
    const upload = state.uploads[clientId];
    abortUpload(clientId);
    upload?.onCancel();
}

export function setAutoSend(draftKey: string, value: boolean) {
    const autoSend = {...state.autoSend};
    if (value) {
        autoSend[draftKey] = true;
    } else {
        Reflect.deleteProperty(autoSend, draftKey);
    }
    setState({...state, autoSend});
}

export function isAutoSend(draftKey: string) {
    return Boolean(state.autoSend[draftKey]);
}

let nextDownloadId = 0;

function saveLink(href: string, name: string) {
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
}

// The desktop app cancels the first download, shows its save dialog, then fetches the same URL again,
// so the URL must still work after the user has picked a folder.
// shortcut: a save dialog left open longer than this still fails; the page is not told when it closes.
const BLOB_URL_LIFETIME_MS = 10 * 60 * 1000;

export function saveBlob(blob: Blob, name: string) {
    const href = URL.createObjectURL(blob);
    saveLink(href, name);
    setTimeout(() => URL.revokeObjectURL(href), BLOB_URL_LIFETIME_MS);
}

function removeDownload(id: string) {
    if (!state.downloads[id]) {
        return;
    }
    state.downloads[id].speedTracker.stop();
    const downloads = {...state.downloads};
    Reflect.deleteProperty(downloads, id);
    setState({...state, downloads});
}

// shortcut: the whole file is held in memory as a blob before it is saved; stream to disk if very large files become common.
export function startDownload(url: string, name: string, fileSize = 0) {
    const id = `download-${nextDownloadId++}`;
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.responseType = 'blob';
    const headers = Client4.getOptions({method: 'GET'}).headers;
    Object.keys(headers).forEach((header) => {
        if (headers[header]) {
            xhr.setRequestHeader(header, headers[header]);
        }
    });

    const speedTracker = trackSpeed('downloads', id);
    let total: number | undefined;
    xhr.onprogress = (e) => {
        speedTracker.record(e.loaded);
        if (e.lengthComputable && e.total > 0) {
            total = e.total;
        } else if (total === undefined) {
            // Gzip responses can omit Content-Length. Proxies may also strip the size header.
            const uncompressed = Number(xhr.getResponseHeader('X-Uncompressed-Content-Length'));
            total = Number.isFinite(uncompressed) && uncompressed > 0 ? uncompressed : fileSize;
        }
        if (total > 0 && Number.isFinite(total)) {
            updateTransfer('downloads', id, 'percent', Math.min(100, Math.floor((e.loaded * 100) / total)));
        }
    };
    xhr.onload = () => {
        removeDownload(id);
        if (xhr.status < 200 || xhr.status >= 300) {
            saveLink(url, name);
            return;
        }
        saveBlob(xhr.response, name);
    };

    // A blocked request (a CORS-refused redirect to S3, for example) falls back to the browser's own download
    xhr.onerror = () => {
        removeDownload(id);
        saveLink(url, name);
    };

    setState({...state, downloads: {...state.downloads, [id]: {id, name, xhr, speedTracker}}});
    xhr.send();
}

export function cancelDownload(id: string) {
    state.downloads[id]?.xhr.abort();
    removeDownload(id);
}

// A plain click on a download link goes through the panel; modified clicks (new tab, save as) stay with the browser
export function trackDownloadClick(e: React.MouseEvent<HTMLElement>, name: string, fileSize?: number) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
        return;
    }
    e.preventDefault();
    startDownload((e.currentTarget as HTMLAnchorElement).href, name, fileSize);
}

export function useBackgroundUploads() {
    return useSyncExternalStore(subscribe, () => state);
}
