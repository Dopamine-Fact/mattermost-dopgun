// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useEffect, useRef, useState} from 'react';

import {isFileTransfer, isUriDrop} from 'utils/utils';

// useFileDrop hands files dropped on an element to onFiles and says whether files are being dragged over it.
// It returns a callback ref for that element. Native listeners rather than React's: the channel's own drop zone
// (file_upload's dragster) sits on an ancestor and would otherwise also attach the files to the channel's draft.
export const useFileDrop = (onFiles: (files: File[]) => void) => {
    const [node, setNode] = useState<HTMLElement | null>(null);
    const [dragging, setDragging] = useState(false);
    const onFilesRef = useRef(onFiles);
    onFilesRef.current = onFiles;

    useEffect(() => {
        if (!node) {
            return undefined;
        }

        // dragenter/dragleave fire for every child entered, so count them to know when the pointer leaves the zone.
        let depth = 0;
        const accepts = (e: DragEvent) => Boolean(e.dataTransfer) && isFileTransfer(e.dataTransfer!) && !isUriDrop(e.dataTransfer!);

        const enter = (e: DragEvent) => {
            if (accepts(e)) {
                e.preventDefault();
                e.stopPropagation();
                depth++;
                setDragging(true);
            }
        };
        const over = (e: DragEvent) => {
            if (accepts(e)) {
                e.preventDefault();
                e.stopPropagation();
            }
        };
        const leave = (e: DragEvent) => {
            if (accepts(e)) {
                e.stopPropagation();
                depth = Math.max(0, depth - 1);
                setDragging(depth > 0);
            }
        };
        const drop = (e: DragEvent) => {
            if (!accepts(e)) {
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            depth = 0;
            setDragging(false);

            // Folders arrive as entries without content; skip them like the channel's drop does.
            const items = e.dataTransfer!.items;
            const files = Array.from(e.dataTransfer!.files).filter((file, i) => {
                const entry = items?.[i]?.webkitGetAsEntry?.();
                return entry === undefined || (entry !== null && !entry.isDirectory);
            });
            if (files.length) {
                onFilesRef.current(files);
            }
        };

        node.addEventListener('dragenter', enter);
        node.addEventListener('dragover', over);
        node.addEventListener('dragleave', leave);
        node.addEventListener('drop', drop);
        return () => {
            node.removeEventListener('dragenter', enter);
            node.removeEventListener('dragover', over);
            node.removeEventListener('dragleave', leave);
            node.removeEventListener('drop', drop);
        };
    }, [node]);

    return {dropRef: setNode, dragging};
};
