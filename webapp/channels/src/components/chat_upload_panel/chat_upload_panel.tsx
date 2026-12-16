// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useMemo, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';
import {useSelector} from 'react-redux';

import {ChevronDownIcon, ChevronUpIcon, CloseIcon} from '@mattermost/compass-icons/components';
import {Icon} from '@mattermost/compass-ui/components/icon';
import {IconButton} from '@mattermost/compass-ui/components/icon-button';
import {ProgressBar} from '@mattermost/compass-ui/components/progress-bar';

import {makeGetChannel} from 'mattermost-redux/selectors/entities/channels';

import type {BackgroundUpload} from 'utils/background_uploads';
import {cancelUpload, getDraftKey, setAutoSend, useBackgroundUploads} from 'utils/background_uploads';

import type {GlobalState} from 'types/store';

import './chat_upload_panel.scss';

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
                    <li key={u.clientId}>
                        <div className='ChatUploadPanel__name'>
                            <span title={u.name}>{u.name}</span>
                            <IconButton
                                size='x-small'
                                icon={<Icon glyph={<CloseIcon/>}/>}
                                aria-label={intl.formatMessage({id: 'chat_upload_panel.cancel', defaultMessage: 'Cancel upload of {name}'}, {name: u.name})}
                                onClick={() => cancelUpload(u.clientId)}
                            />
                        </div>
                        <ProgressBar
                            size='small'
                            value={u.percent}
                            aria-label={u.name}
                        />
                    </li>
                ))}
            </ul>
        </li>
    );
};

/** Uploads started from any chat composer, kept visible while the user moves between channels. */
const ChatUploadPanel = () => {
    const intl = useIntl();
    const {uploads, autoSend} = useBackgroundUploads();
    const [expanded, setExpanded] = useState(true);

    const groups = useMemo(() => {
        const byDraft: Record<string, BackgroundUpload[]> = {};
        for (const upload of Object.values(uploads)) {
            const key = getDraftKey(upload.channelId, upload.rootId);
            (byDraft[key] ||= []).push(upload);
        }
        return Object.entries(byDraft);
    }, [uploads]);

    if (!groups.length) {
        return null;
    }

    const count = Object.keys(uploads).length;
    const title = intl.formatMessage({id: 'chat_upload_panel.title', defaultMessage: 'Uploading {count, plural, one {# file} other {# files}}'}, {count});

    return (
        <section
            className='ChatUploadPanel'
            aria-label={title}
        >
            <button
                type='button'
                className='ChatUploadPanel__header'
                aria-expanded={expanded}
                onClick={() => setExpanded((prev) => !prev)}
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
                </ul>
            )}
        </section>
    );
};

export default ChatUploadPanel;
