// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';

import {getFileDownloadUrl, getFilePreviewUrl} from 'mattermost-redux/utils/file_utils';

import {fileSizeToString} from 'utils/utils';

import {EntryIcon, RemoteImage, entryCreator, entryModified, entryType} from './explorer_items';
import type {ExplorerEntry} from './use_explorer_data';

type Props = {
    entries: ExplorerEntry[];
    onOpen: (entry: ExplorerEntry) => void;

    /** Downloads a file that has no FileInfo of ours yet (a Dropbox file); otherwise the button links to it. */
    onDownload?: (entry: ExplorerEntry) => void;
    getUserName: (userId: string) => string;
};

const PREVIEW_MIN_WIDTH = 1100;

/** Whether the window has room for the preview pane. */
export function useWideEnough() {
    const [wide, setWide] = useState(() => window.innerWidth >= PREVIEW_MIN_WIDTH);
    useEffect(() => {
        const onResize = () => setWide(window.innerWidth >= PREVIEW_MIN_WIDTH);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    return wide;
}

export const totalSize = (entries: ExplorerEntry[]) => entries.reduce((sum, e) => sum + (e.fileInfo?.size ?? 0), 0);

const ExplorerPreviewPane = ({entries, onOpen, onDownload, getUserName}: Props) => {
    const intl = useIntl();
    const label = intl.formatMessage({id: 'file_explorer.preview', defaultMessage: 'Preview'});

    if (entries.length !== 1) {
        return (
            <aside
                className='ExplorerPreview ExplorerPreview--empty'
                aria-label={label}
            >
                {entries.length === 0 ? (
                    <FormattedMessage
                        id='file_explorer.preview.none'
                        defaultMessage='Select a file to see its preview.'
                    />
                ) : (
                    <FormattedMessage
                        id='file_explorer.preview.many'
                        defaultMessage='{count} items selected · {size}'
                        values={{count: entries.length, size: fileSizeToString(totalSize(entries))}}
                    />
                )}
            </aside>
        );
    }

    const [entry] = entries;
    const info = entry.fileInfo;
    const modified = entryModified(entry);
    const rows: Array<[string, string]> = [
        [intl.formatMessage({id: 'file_explorer.column.type', defaultMessage: 'Type'}), entryType(entry, intl)],
    ];
    if (info) {
        rows.push([intl.formatMessage({id: 'file_explorer.column.size', defaultMessage: 'Size'}), fileSizeToString(info.size)]);
        if (info.width && info.height) {
            rows.push([intl.formatMessage({id: 'file_explorer.dimensions', defaultMessage: 'Dimensions'}), `${info.width} × ${info.height}`]);
        }
    }
    const creator = getUserName(entryCreator(entry));
    if (creator) {
        rows.push([intl.formatMessage({id: 'file_explorer.column.creator', defaultMessage: 'Uploaded by'}), creator]);
    }
    if (modified) {
        rows.push([intl.formatMessage({id: 'file_explorer.column.modified', defaultMessage: 'Date modified'}), intl.formatDate(modified, {dateStyle: 'medium', timeStyle: 'short'})]);
    }

    let image = (
        <EntryIcon
            entry={entry}
            large={true}
        />
    );
    if (info?.has_preview_image) {
        image = (
            <img
                src={getFilePreviewUrl(info.id)}
                alt={entry.name}
            />
        );
    } else if (entry.previewUrl) {
        image = (
            <RemoteImage
                src={entry.previewUrl}
                alt={entry.name}
                extension={info?.extension ?? ''}
            />
        );
    }
    const downloadLabel = (
        <FormattedMessage
            id='file_explorer.download'
            defaultMessage='Download'
        />
    );

    return (
        <aside
            className='ExplorerPreview'
            aria-label={label}
        >
            <div className='ExplorerPreview__image'>{image}</div>
            <h2 className='ExplorerPreview__name'>{entry.name}</h2>
            <dl>
                {rows.map(([term, value]) => (
                    <React.Fragment key={term}>
                        <dt>{term}</dt>
                        <dd>{value}</dd>
                    </React.Fragment>
                ))}
            </dl>
            <div className='ExplorerPreview__actions'>
                <button
                    type='button'
                    className='btn btn-primary btn-sm'
                    onClick={() => onOpen(entry)}
                >
                    <FormattedMessage
                        id='file_explorer.open'
                        defaultMessage='Open'
                    />
                </button>
                {info && onDownload && (
                    <button
                        type='button'
                        className='btn btn-tertiary btn-sm'
                        onClick={() => onDownload(entry)}
                    >
                        {downloadLabel}
                    </button>
                )}
                {info && !onDownload && (
                    <a
                        className='btn btn-tertiary btn-sm'
                        href={getFileDownloadUrl(info.id)}
                        download={entry.name}
                    >
                        {downloadLabel}
                    </a>
                )}
            </div>
        </aside>
    );
};

export default ExplorerPreviewPane;
