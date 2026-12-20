// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';
import {useSelector} from 'react-redux';

import {ChevronDownIcon, ChevronUpIcon, CloseIcon, DownloadOutlineIcon, UploadOutlineIcon} from '@mattermost/compass-icons/components';
import {Icon} from '@mattermost/compass-ui/components/icon';
import {IconButton} from '@mattermost/compass-ui/components/icon-button';
import {ProgressBar} from '@mattermost/compass-ui/components/progress-bar';

import {makeGetChannel} from 'mattermost-redux/selectors/entities/channels';

import type {BackgroundDownload, BackgroundUpload} from 'utils/background_uploads';
import {cancelDownload, cancelUpload, getDraftKey, setAutoSend, useBackgroundUploads} from 'utils/background_uploads';

import type {GlobalState} from 'types/store';

import './chat_upload_panel.scss';

type RowProps = {
    name: string;
    percent: number | undefined;
    icon: React.ReactNode;
    cancelLabel: string;
    onCancel: () => void;
    children?: React.ReactNode;
};

const TransferRow = ({name, percent, icon, cancelLabel, onCancel, children}: RowProps) => (
    <li>
        <div className='ChatUploadPanel__name'>
            {icon}
            <span title={name}>{name}</span>
            <IconButton
                size='x-small'
                icon={<Icon glyph={<CloseIcon/>}/>}
                aria-label={cancelLabel}
                onClick={onCancel}
            />
        </div>
        <div className='ChatUploadPanel__progress'>
            <ProgressBar
                size='small'
                value={percent}
                indeterminate={percent === undefined}
                aria-label={name}
            />
            {children}
        </div>
    </li>
);

type GroupProps = {
    draftKey: string;
    uploads: BackgroundUpload[];
    autoSend: boolean;
};

const UploadGroup = ({draftKey, uploads, autoSend}: GroupProps) => {
    const intl = useIntl();
    const getChannel = useMemo(() => makeGetChannel(), []);
    const {channelId, rootId} = uploads[0];
    const channelName = useSelector((state: GlobalState) => getChannel(state, channelId)?.display_name) || channelId;

    return (
        <li className='ChatUploadPanel__group'>
            <div className='ChatUploadPanel__channel'>
                <span title={channelName}>
                    {rootId ? (
                        <FormattedMessage
                            id='chat_upload_panel.thread'
                            defaultMessage='Reply in {channel}'
                            values={{channel: channelName}}
                        />
                    ) : channelName}
                </span>
                <label>
                    <input
                        type='checkbox'
                        checked={autoSend}
                        onChange={(e) => setAutoSend(draftKey, e.target.checked)}
                    />
                    <FormattedMessage
                        id='chat_upload_panel.auto_send'
                        defaultMessage='Send when done'
                    />
                </label>
            </div>
            <ul>
                {uploads.map((u) => (
                    <TransferRow
                        key={u.clientId}
                        name={u.name}
                        percent={u.percent}
                        icon={<UploadOutlineIcon size={16}/>}
                        cancelLabel={intl.formatMessage({id: 'chat_upload_panel.cancel', defaultMessage: 'Cancel upload of {name}'}, {name: u.name})}
                        onCancel={() => cancelUpload(u.clientId)}
                    />
                ))}
            </ul>
        </li>
    );
};

const speedUnits = ['byte-per-second', 'kilobyte-per-second', 'megabyte-per-second', 'gigabyte-per-second'];

const DownloadSpeed = ({bytesPerSecond}: {bytesPerSecond: number}) => {
    const intl = useIntl();
    let value = bytesPerSecond;
    let unit = 0;
    while (value >= 1024 && unit < speedUnits.length - 1) {
        value /= 1024;
        unit++;
    }

    return intl.formatNumber(value, {style: 'unit', unit: speedUnits[unit], maximumFractionDigits: 1});
};

const DownloadGroup = ({downloads}: {downloads: BackgroundDownload[]}) => {
    const intl = useIntl();

    return (
        <li className='ChatUploadPanel__group'>
            <div className='ChatUploadPanel__channel'>
                <FormattedMessage
                    id='chat_upload_panel.downloads'
                    defaultMessage='Downloads'
                />
            </div>
            <ul>
                {downloads.map((d) => (
                    <TransferRow
                        key={d.id}
                        name={d.name}
                        percent={d.percent}
                        icon={<DownloadOutlineIcon size={16}/>}
                        cancelLabel={intl.formatMessage({id: 'chat_upload_panel.cancel_download', defaultMessage: 'Cancel download of {name}'}, {name: d.name})}
                        onCancel={() => cancelDownload(d.id)}
                    >
                        {d.percent !== undefined && (
                            <span
                                className='ChatUploadPanel__percent'
                                aria-hidden='true'
                            >
                                {intl.formatNumber(d.percent / 100, {style: 'percent'})}
                            </span>
                        )}
                        <span className='ChatUploadPanel__speed'>
                            {d.bytesPerSecond !== undefined && <DownloadSpeed bytesPerSecond={d.bytesPerSecond}/>}
                        </span>
                    </TransferRow>
                ))}
            </ul>
        </li>
    );
};

const POSITION_KEY = 'chat_upload_panel_position';
const DRAG_THRESHOLD = 4;

type Position = {left: number; top: number};

function readPosition(): Position | undefined {
    try {
        const pos = JSON.parse(localStorage.getItem(POSITION_KEY) || 'null');
        return typeof pos?.left === 'number' && typeof pos?.top === 'number' ? pos : undefined;
    } catch {
        return undefined;
    }
}

const clampToViewport = (pos: Position, el: HTMLElement): Position => ({
    left: Math.min(Math.max(pos.left, 0), Math.max(window.innerWidth - el.offsetWidth, 0)),
    top: Math.min(Math.max(pos.top, 0), Math.max(window.innerHeight - el.offsetHeight, 0)),
});

/** Uploads and downloads started from any chat, kept visible while the user moves between channels. */
const ChatUploadPanel = () => {
    const intl = useIntl();
    const {uploads, downloads, autoSend} = useBackgroundUploads();
    const [expanded, setExpanded] = useState(true);
    const panelRef = useRef<HTMLElement>(null);
    const [position, setPosition] = useState(readPosition);
    const wasDragged = useRef(false);

    const keepInView = useCallback(() => setPosition((pos) => {
        if (!pos || !panelRef.current) {
            return pos;
        }
        const next = clampToViewport(pos, panelRef.current);
        return next.left === pos.left && next.top === pos.top ? pos : next;
    }), []);

    // The panel can grow (more files, expanded) or the window shrink; either may push it off screen
    useLayoutEffect(keepInView);
    useEffect(() => {
        window.addEventListener('resize', keepInView);
        return () => window.removeEventListener('resize', keepInView);
    }, [keepInView]);

    const startDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
        const panel = panelRef.current;
        if (e.button !== 0 || !panel) {
            return;
        }
        wasDragged.current = false;
        const rect = panel.getBoundingClientRect();
        const startX = e.clientX;
        const startY = e.clientY;
        let latest: Position | undefined;

        const onMove = (ev: PointerEvent) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            if (!latest && Math.hypot(dx, dy) < DRAG_THRESHOLD) {
                return;
            }
            latest = clampToViewport({left: rect.left + dx, top: rect.top + dy}, panel);
            setPosition(latest);
        };
        const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
            if (latest) {
                wasDragged.current = true;
                localStorage.setItem(POSITION_KEY, JSON.stringify(latest));
            }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
    };

    const toggle = () => {
        // The click that ends a drag must not also collapse the panel
        if (wasDragged.current) {
            wasDragged.current = false;
            return;
        }
        setExpanded((prev) => !prev);
    };

    const groups = useMemo(() => {
        const byDraft: Record<string, BackgroundUpload[]> = {};
        for (const upload of Object.values(uploads)) {
            const key = getDraftKey(upload.channelId, upload.rootId);
            (byDraft[key] ||= []).push(upload);
        }
        return Object.entries(byDraft);
    }, [uploads]);

    const downloadList = Object.values(downloads);
    if (!groups.length && !downloadList.length) {
        return null;
    }

    const uploadCount = Object.keys(uploads).length;
    const title = [
        uploadCount && intl.formatMessage({id: 'chat_upload_panel.title', defaultMessage: 'Uploading {count, plural, one {# file} other {# files}}'}, {count: uploadCount}),
        downloadList.length && intl.formatMessage({id: 'chat_upload_panel.download_title', defaultMessage: 'Downloading {count, plural, one {# file} other {# files}}'}, {count: downloadList.length}),
    ].filter(Boolean).join(' · ');

    return (
        <section
            ref={panelRef}
            className='ChatUploadPanel'
            aria-label={title}
            style={position && {...position, right: 'auto', bottom: 'auto'}}
        >
            <button
                type='button'
                className='ChatUploadPanel__header'
                aria-expanded={expanded}
                onPointerDown={startDrag}
                onClick={toggle}
            >
                <span role='status'>{title}</span>
                <Icon glyph={expanded ? <ChevronDownIcon/> : <ChevronUpIcon/>}/>
            </button>
            {expanded && (
                <ul>
                    {groups.map(([key, groupUploads]) => (
                        <UploadGroup
                            key={key}
                            draftKey={key}
                            uploads={groupUploads}
                            autoSend={Boolean(autoSend[key])}
                        />
                    ))}
                    {downloadList.length > 0 && <DownloadGroup downloads={downloadList}/>}
                </ul>
            )}
        </section>
    );
};

export default ChatUploadPanel;
