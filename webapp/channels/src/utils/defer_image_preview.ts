// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Share the queue across channels, galleries and avatars. Release copies of
// the same avatar together so the browser can share a single request.
const START_INTERVAL_MS = 150;
const RETRY_DELAY_MS = 1000;
type Load = () => void;
const pending = new Map<string | Load, Set<Load>>();
let running = false;

function startNext() {
    const next = pending.entries().next();
    if (next.done) {
        running = false;
        return;
    }

    running = true;
    const [key, loads] = next.value;
    pending.delete(key);
    window.setTimeout(startNext, START_INTERVAL_MS);
    loads.forEach((load) => load());
}

function enqueue(key: string | Load, load: Load) {
    if (!pending.has(key)) {
        pending.set(key, new Set());
    }
    pending.get(key)!.add(load);
    if (!running) {
        startNext();
    }
}

export function deferImagePreview(element: Element, load: Load, key: string | Load = load) {
    if (typeof IntersectionObserver === 'undefined') {
        load();
        return undefined;
    }

    let active = true;
    const start = () => {
        cleanup();
        load();
    };
    function cancel() {
        const loads = pending.get(key);
        if (loads?.delete(start) && !loads.size) {
            pending.delete(key);
        }
    }

    const observer = new IntersectionObserver((entries) => {
        if (!active || !entries[entries.length - 1].isIntersecting) {
            cancel();
            return;
        }
        enqueue(key, start);
    }, {rootMargin: '200px'});

    function cleanup() {
        active = false;
        cancel();
        observer.disconnect();
    }

    observer.observe(element);
    return cleanup;
}

// Native image errors don't expose the HTTP status or Retry-After. Give the
// original URL one delayed attempt before falling back, even on repeated errors.
const retries = new WeakMap<HTMLImageElement, {src: string; pending: boolean}>();

export function retryImageOnce(image: HTMLImageElement) {
    const src = image.getAttribute('src');
    if (!src) {
        return false;
    }
    const previous = retries.get(image);
    if (previous?.src === src) {
        return previous.pending;
    }

    const retry = {src, pending: true};
    retries.set(image, retry);
    const isCurrent = () => image.isConnected && image.getAttribute('src') === src && retries.get(image) === retry;
    window.setTimeout(() => {
        if (!isCurrent()) {
            retry.pending = false;
            return;
        }
        enqueue(src, () => {
            retry.pending = false;
            if (isCurrent()) {
                image.src = src;
            }
        });
    }, RETRY_DELAY_MS);
    return true;
}
