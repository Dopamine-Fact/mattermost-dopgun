// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {FormattedMessage} from 'react-intl';

import type {PreferenceType} from '@mattermost/types/preferences';

import {Preferences} from 'mattermost-redux/constants';
import type {ActionResult} from 'mattermost-redux/types/actions';

import {SettingToggle} from 'components/user_settings/settings_panel';

import {AdvancedSections} from 'utils/constants';

import type {OwnProps} from './index';

type Props = OwnProps & {
    joinLeave: string;
    actions: {
        savePreferences: (userId: string, preferences: PreferenceType[]) => Promise<ActionResult> | void;
    };
};

export default function JoinLeaveSection({userId, joinLeave, actions}: Props) {
    return (
        <SettingToggle
            section={AdvancedSections.JOIN_LEAVE}
            title={
                <FormattedMessage
                    id='user.settings.advance.joinLeaveTitle'
                    defaultMessage='Enable Join/Leave Messages'
                />
            }
            description={
                <FormattedMessage
                    id='user.settings.advance.joinLeaveDesc'
                    defaultMessage='When "On", System Messages saying a user has joined or left a channel will be visible. When "Off", the System Messages about joining or leaving a channel will be hidden. A message will still show up when you are added to a channel, so you can receive a notification.'
                />
            }
            checked={joinLeave !== 'false'}
            onChange={(checked) => actions.savePreferences(userId, [{
                user_id: userId,
                category: Preferences.CATEGORY_ADVANCED_SETTINGS,
                name: Preferences.ADVANCED_FILTER_JOIN_LEAVE,
                value: String(checked),
            }])}
        />
    );
}
