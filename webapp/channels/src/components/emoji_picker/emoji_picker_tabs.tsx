// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useState} from 'react';
import {Tab, Tabs} from 'react-bootstrap';
import {FormattedMessage, useIntl} from 'react-intl';

import {EmoticonCustomOutlineIcon} from '@mattermost/compass-icons/components';
import type {CustomEmoji, Emoji} from '@mattermost/types/emojis';

import EmojiPicker from 'components/emoji_picker';
import EmojiPickerHeader from 'components/emoji_picker/components/emoji_picker_header';
import StickerPicker from 'components/emoji_picker/components/sticker_picker';
import EmojiIcon from 'components/widgets/icons/emoji_icon';

export interface Props {
    onEmojiClose: () => void;
    onEmojiClick: (emoji: Emoji) => void;
    onStickerClick?: (emoji: CustomEmoji) => void;
    onAddCustomEmojiClick?: () => void;
}

export default function EmojiPickerTabs(props: Props) {
    const intl = useIntl();

    const [activeKey, setActiveKey] = useState(1);
    const [filter, setFilter] = useState('');

    const onStickerClick = props.onStickerClick;

    if (onStickerClick) {
        let dialogLabel = intl.formatMessage({id: 'emoji_gif_picker.dialog.emojis', defaultMessage: 'Emoji Picker'});
        if (activeKey === 2) {
            dialogLabel = intl.formatMessage({id: 'emoji_gif_picker.dialog.stickers', defaultMessage: 'Sticker Picker'});
        }

        return (
            <div
                id='emojiGifPicker'
                className='a11y__popup emoji-picker'
                role='dialog'
                aria-label={dialogLabel}
                aria-modal='true'
            >
                <EmojiPickerHeader handleEmojiPickerClose={props.onEmojiClose}/>
                <Tabs
                    id='emoji-picker-tabs'
                    defaultActiveKey={1}
                    justified={true}
                    mountOnEnter={true}
                    unmountOnExit={true}
                    activeKey={activeKey}
                    onSelect={(activeKey) => setActiveKey(activeKey)}
                >
                    <Tab
                        eventKey={1}
                        title={
                            <div className={'custom-emoji-tab__icon__text'}>
                                <EmojiIcon
                                    className='custom-emoji-tab__icon'
                                    aria-hidden={true}
                                />
                                <FormattedMessage
                                    id='emoji_gif_picker.tabs.emojis'
                                    defaultMessage='Emojis'
                                />
                            </div>
                        }
                        unmountOnExit={true}
                        tabClassName={'custom-emoji-tab'}
                    >
                        <EmojiPicker
                            filter={filter}
                            onEmojiClick={props.onEmojiClick}
                            handleFilterChange={setFilter}
                            handleEmojiPickerClose={props.onEmojiClose}
                        />
                    </Tab>
                    {onStickerClick && (
                        <Tab
                            eventKey={2}
                            title={
                                <div className={'custom-emoji-tab__icon__text'}>
                                    <EmoticonCustomOutlineIcon
                                        className='custom-emoji-tab__icon'
                                        size={16}
                                        aria-hidden={true}
                                    />
                                    <FormattedMessage
                                        id='emoji_gif_picker.tabs.stickers'
                                        defaultMessage='Stickers'
                                    />
                                </div>
                            }
                            unmountOnExit={true}
                            tabClassName={'custom-emoji-tab'}
                        >
                            <StickerPicker onStickerClick={onStickerClick}/>
                        </Tab>
                    )}
                </Tabs>
            </div>
        );
    }

    return (
        <div
            id='emojiPicker'
            className='a11y__popup emoji-picker emoji-picker--single'
            role='dialog'
            aria-label={intl.formatMessage({id: 'emoji_gif_picker.dialog.emojis', defaultMessage: 'Emoji Picker'})}
            aria-modal='true'
        >
            <EmojiPickerHeader handleEmojiPickerClose={props.onEmojiClose}/>
            <EmojiPicker
                filter={filter}
                onEmojiClick={props.onEmojiClick}
                handleFilterChange={setFilter}
                handleEmojiPickerClose={props.onEmojiClose}
                onAddCustomEmojiClick={props.onAddCustomEmojiClick}
            />
        </div>
    );
}
