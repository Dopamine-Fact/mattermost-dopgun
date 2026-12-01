// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useCallback, useEffect, useRef, useState} from 'react';
import {useIntl} from 'react-intl';

import {Client4} from 'mattermost-redux/client';

import {generateId} from 'utils/utils';

import type {Upload, UploadRequest} from './use_explorer_uploads';

const chunkSize = 8 * 1024 * 1024;
const maxAttempts = 4;

export function useDropboxUploads(teamId: string, onComplete?: () => void) {
    const intl = useIntl();
    const [uploads, setUploads] = useState<Upload[]>([]);
    const pending = useRef(new Set<string>());
    const queue = useRef(Promise.resolve());
    const genericError = intl.formatMessage({id: 'file_upload.generic_error', defaultMessage: 'There was a problem uploading your files.'});

    useEffect(() => {
        const active = pending.current;
        return () => active.clear();
    }, [teamId]);

    const update = useCallback((id: string, patch: Partial<Upload>) => {
        setUploads((list) => list.map((item) => (item.id === id ? {...item, ...patch} : item)));
    }, []);

    const enqueue = useCallback((files: UploadRequest[], parent: string) => {
        const batch = files.map((item) => ({...item, id: generateId()}));
        for (const item of batch) {
            pending.current.add(item.id);
        }
        setUploads((list) => [...list, ...batch.map(({id, relPath}): Upload => ({id, name: relPath, percent: 0, status: 'queued'}))]);

        const done = queue.current.then(async () => {
            const folders = new Map<string, Promise<string>>();
            function folderFor(dirs: string[]): Promise<string> {
                if (dirs.length === 0) {
                    return Promise.resolve(parent);
                }
                const key = dirs.join('/');
                const existing = folders.get(key);
                if (existing) {
                    return existing;
                }
                const created = folderFor(dirs.slice(0, -1)).
                    then((path) => Client4.createDropboxFolder(teamId, path, dirs[dirs.length - 1])).
                    then((folder) => folder.path);
                folders.set(key, created);
                return created;
            }

            /* eslint-disable no-await-in-loop -- Dropbox expects chunks in offset order and the upload queue sends one file at a time. */
            for (const {id, file, relPath} of batch) {
                if (!pending.current.has(id)) {
                    continue;
                }
                update(id, {status: 'uploading'});
                let committing = false;
                try {
                    const path = await folderFor(relPath.split('/').slice(0, -1));
                    if (!pending.current.has(id)) {
                        continue;
                    }
                    const {upload_id: uploadId} = await Client4.startDropboxUpload(teamId, path, file.name, file.size);
                    for (let offset = 0; offset < file.size && pending.current.has(id); offset += chunkSize) {
                        const end = Math.min(offset + chunkSize, file.size);
                        const chunk = file.slice(offset, end);
                        for (let attempt = 1; attempt <= maxAttempts && pending.current.has(id); attempt++) {
                            try {
                                await Client4.appendDropboxUpload(teamId, uploadId, offset, chunk);
                                break;
                            } catch (error) {
                                if (attempt === maxAttempts) {
                                    throw error;
                                }
                            }
                        }
                        if (pending.current.has(id)) {
                            update(id, {percent: Math.floor((end / file.size) * 100)});
                        }
                    }
                    if (pending.current.delete(id)) {
                        committing = true;
                        await Client4.finishDropboxUpload(teamId, uploadId);
                        update(id, {status: 'done', percent: 100});
                    }
                } catch (error) {
                    if (committing || pending.current.has(id)) {
                        update(id, {status: 'error', error: (error as Error)?.message || genericError});
                    }
                } finally {
                    pending.current.delete(id);
                }
            }
            /* eslint-enable no-await-in-loop */
            onComplete?.();
        });
        queue.current = done.catch(() => {});
        return done;
    }, [genericError, onComplete, teamId, update]);

    const cancel = useCallback((id: string) => {
        if (pending.current.delete(id)) {
            update(id, {status: 'cancelled'});
        }
    }, [update]);

    const clearFinished = useCallback(() => {
        setUploads((list) => list.filter((item) => item.status === 'queued' || item.status === 'uploading'));
    }, []);

    return {uploads, enqueue, cancel, clearFinished};
}
