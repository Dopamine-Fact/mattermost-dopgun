// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {PreferencesType} from '@mattermost/types/preferences';
import type {UserProfile} from '@mattermost/types/users';

import type {PluginConfiguration} from 'types/plugins/user_settings';

import AdvancedTab from './advanced';
import DisplayTab from './display';
import GeneralTab from './general';
import NotificationsTab from './notifications';
import PluginTab from './plugin';
import SecurityTab from './security';
import SidebarTab from './sidebar';

export type Props = {
    user: UserProfile;
    activeTab?: string;
    activeSection: string;
    updateSection: (section?: string) => void;
    updateTab: (notifications: string) => void;
    closeModal: () => void;
    setRequireConfirm: (requireConfirm?: boolean) => void;
    pluginSettings: {[tabName: string]: PluginConfiguration};
    userPreferences?: PreferencesType;
    adminMode?: boolean;
};

export default function UserSettings(props: Props) {
    if (props.activeTab === 'profile' || props.activeTab === 'security') {
        return (
            <div className='user-settings'>
                <GeneralTab
                    user={props.user}
                    activeSection={props.activeSection}
                    updateSection={props.updateSection}
                    updateTab={props.updateTab}
                />
                <SecurityTab
                    user={props.user}
                    activeSection={props.activeSection}
                    updateSection={props.updateSection}
                    setRequireConfirm={props.setRequireConfirm}
                />
            </div>
        );
    } else if (props.activeTab === 'notifications') {
        return (
            <div>
                <NotificationsTab
                    user={props.user}
                    activeSection={props.activeSection}
                    updateSection={props.updateSection}
                    closeModal={props.closeModal}
                    adminMode={props.adminMode}
                    userPreferences={props.userPreferences}
                />
            </div>
        );
    } else if (props.activeTab === 'display') {
        return (
            <div>
                <DisplayTab
                    user={props.user}
                    activeSection={props.activeSection}
                    updateSection={props.updateSection}
                    adminMode={props.adminMode}
                    userPreferences={props.userPreferences}
                />
            </div>
        );
    } else if (props.activeTab === 'sidebar') {
        return (
            <div>
                <SidebarTab
                    activeSection={props.activeSection}
                    updateSection={props.updateSection}
                    adminMode={props.adminMode}
                    userId={props.user.id}
                    userPreferences={props.userPreferences}
                />
            </div>
        );
    } else if (props.activeTab === 'advanced') {
        return (
            <div>
                <AdvancedTab
                    activeSection={props.activeSection}
                    updateSection={props.updateSection}
                    adminMode={props.adminMode}
                    user={props.user}
                    userPreferences={props.userPreferences}
                />
            </div>
        );
    } else if (props.activeTab && props.pluginSettings[props.activeTab]) {
        return (
            <div>
                <PluginTab
                    activeSection={props.activeSection}
                    updateSection={props.updateSection}
                    settings={props.pluginSettings[props.activeTab]}
                />
            </div>
        );
    }

    return null;
}
