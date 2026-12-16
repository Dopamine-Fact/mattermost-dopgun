// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useSyncExternalStore} from 'react';

// Uploads outlive the composer that started them, so they are tracked here instead of in component state.
// The XHR is not serializable, which is why this lives outside Redux.
export type BackgroundUpload = {
    clientId: string;
    channelId: string;
    rootId: string;
    name: string;
    percent: number;
    xhr: XMLHttpRequest;

    // Takes the upload out of its draft, the way removing its preview in the composer does
    onCancel: () => void;
};

type State = {
    uploads: Record<string, BackgroundUpload>;

    // Draft keys (rootId || channelId) whose message is sent once their last upload finishes
    autoSend: Record<string, boolean>;
};

let state: State = {uploads: {}, autoSend: {}};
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

export function addUpload(upload: BackgroundUpload) {
    setState({...state, uploads: {...state.uploads, [upload.clientId]: upload}});
}

export function setUploadPercent(clientId: string, percent: number) {
    const upload = state.uploads[clientId];
    if (upload && upload.percent !== percent) {
        setState({...state, uploads: {...state.uploads, [clientId]: {...upload, percent}}});
    }
}

export function removeUpload(clientId: string) {
    if (!state.uploads[clientId]) {
        return;
    }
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

export function useBackgroundUploads() {
    return useSyncExternalStore(subscribe, () => state);
}
