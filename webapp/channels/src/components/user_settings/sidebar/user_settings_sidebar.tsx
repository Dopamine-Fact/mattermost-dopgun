// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {type JSX} from 'react';
import {FormattedMessage} from 'react-intl';

import type {PreferencesType} from '@mattermost/types/preferences';

import LimitVisibleGMsDMs from './limit_visible_gms_dms';
import ShowDmPanel from './show_dm_panel';
import ShowUnreadsCategory from './show_unreads_category';

import {SettingsGroup, TabHeader} from '../settings_panel';

export interface Props {
    updateSection: (section: string) => void;
    activeSection: string;
    adminMode?: boolean;
    userId: string;
    userPreferences?: PreferencesType;
}

export default function UserSettingsSidebar(props: Props): JSX.Element {
    return (
        <div
            id='sidebarSettings'
            aria-labelledby='sidebarButton'
            role='tabpanel'
        >
            <div
                id='sidebarTitle'
                className='user-settings'
            >
                <TabHeader
                    title={
                        <FormattedMessage
                            id='user.settings.modal.sidebar'
                            defaultMessage='Sidebar'
                        />
                    }
                    description={
                        <FormattedMessage
                            id='user.settings.sidebar.description'
                            defaultMessage='Organize your channels and direct messages'
                        />
                    }
                />
                <SettingsGroup id='sidebarChannels'>
                    <ShowUnreadsCategory
                        adminMode={props.adminMode}
                        userId={props.userId}
                        userPreferences={props.userPreferences}
                    />
                    <LimitVisibleGMsDMs
                        active={props.activeSection === 'limitVisibleGMsDMs'}
                        updateSection={props.updateSection}
                        areAllSectionsInactive={props.activeSection === ''}
                        adminMode={props.adminMode}
                        userId={props.userId}
                        userPreferences={props.userPreferences}
                    />
                    <ShowDmPanel
                        adminMode={props.adminMode}
                        userId={props.userId}
                        userPreferences={props.userPreferences}
                    />
                </SettingsGroup>
            </div>
        </div>
    );
}
