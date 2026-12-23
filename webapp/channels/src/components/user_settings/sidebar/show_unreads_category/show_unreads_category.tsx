// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {FormattedMessage} from 'react-intl';

import type {PreferenceType} from '@mattermost/types/preferences';

import {Preferences} from 'mattermost-redux/constants';
import type {ActionResult} from 'mattermost-redux/types/actions';

import {SettingToggle} from 'components/user_settings/settings_panel';

import type {OwnProps} from './index';

type Props = OwnProps & {
    savePreferences: (userId: string, preferences: PreferenceType[]) => Promise<ActionResult>;
    showUnreadsCategory: boolean;
};

export default function ShowUnreadsCategory({userId, savePreferences, showUnreadsCategory}: Props) {
    return (
        <SettingToggle
            section='showUnreadsCategory'
            title={
                <FormattedMessage
                    id='user.settings.sidebar.showUnreadsCategoryTitle'
                    defaultMessage='Group unread channels separately'
                />
            }
            description={
                <FormattedMessage
                    id='user.settings.sidebar.showUnreadsCategoryDesc'
                    defaultMessage='When enabled, all unread channels and direct messages will be grouped together in the sidebar.'
                />
            }
            checked={showUnreadsCategory}
            onChange={(checked) => savePreferences(userId, [{
                user_id: userId,
                category: Preferences.CATEGORY_SIDEBAR_SETTINGS,
                name: Preferences.SHOW_UNREAD_SECTION,
                value: String(checked),
            }])}
        />
    );
}
