// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {FormattedMessage} from 'react-intl';
import {useDispatch, useSelector} from 'react-redux';

import type {PreferencesType} from '@mattermost/types/preferences';

import {savePreferences} from 'mattermost-redux/actions/preferences';
import {Preferences} from 'mattermost-redux/constants';
import {shouldShowDmPanel} from 'mattermost-redux/selectors/entities/preferences';
import {getCurrentUserId} from 'mattermost-redux/selectors/entities/users';

import {SettingToggle} from 'components/user_settings/settings_panel';

import type {GlobalState} from 'types/store';

type Props = {
    adminMode?: boolean;
    userId: string;
    userPreferences?: PreferencesType;
};

/** Settings > Sidebar choice between the right-hand DM panel and the classic sidebar DM category. */
export default function ShowDmPanel(props: Props) {
    const dispatch = useDispatch();
    const userPreferences = props.adminMode ? props.userPreferences : undefined;
    const userId = useSelector((state: GlobalState) => (props.adminMode ? props.userId : getCurrentUserId(state)));
    const showDmPanel = useSelector((state: GlobalState) => shouldShowDmPanel(state, userPreferences));

    return (
        <SettingToggle
            section='showDmPanel'
            title={
                <FormattedMessage
                    id='user.settings.sidebar.showDmPanelTitle'
                    defaultMessage='Show direct messages in a right panel'
                />
            }
            description={
                <FormattedMessage
                    id='user.settings.sidebar.showDmPanelDesc'
                    defaultMessage='When enabled, direct messages are listed in a collapsible panel on the right instead of the sidebar.'
                />
            }
            checked={showDmPanel}
            onChange={(checked) => dispatch(savePreferences(userId, [{
                user_id: userId,
                category: Preferences.CATEGORY_SIDEBAR_SETTINGS,
                name: Preferences.SHOW_DM_PANEL,
                value: String(checked),
            }]))}
        />
    );
}
