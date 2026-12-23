// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {useIntl} from 'react-intl';

import PluggableErrorBoundary from 'plugins/pluggable/error_boundary';

import type {PluginConfiguration} from 'types/plugins/user_settings';

import PluginAction from './plugin_action';
import PluginSetting from './plugin_setting';

import {SettingsGroup, TabHeader} from '../settings_panel';

type Props = {
    updateSection: (section: string) => void;
    activeSection: string;
    settings: PluginConfiguration;
};

const PluginTab = ({
    activeSection,
    settings,
    updateSection,
}: Props) => {
    const intl = useIntl();

    const headerText = intl.formatMessage(
        {id: 'user.settings.plugins.title', defaultMessage: '{pluginName} Settings'},
        {pluginName: settings.uiName},
    );

    return (
        <div
            id={`${settings.id}Settings`}
            aria-labelledby={`${settings.id}Button`}
            role='tabpanel'
        >
            <div className='user-settings'>
                <TabHeader title={headerText}/>
                <PluginAction action={settings.action}/>
                <SettingsGroup id={`${settings.id}Sections`}>
                    {settings.sections.map((v) => {
                        let sectionEl;
                        if ('component' in v) {
                            const CustomComponent = v.component;
                            sectionEl = (
                                <PluggableErrorBoundary
                                    pluginId={settings.id}
                                >
                                    <CustomComponent/>
                                </PluggableErrorBoundary>
                            );
                        } else {
                            sectionEl = (
                                <PluginSetting
                                    pluginId={settings.id}
                                    activeSection={activeSection}
                                    section={v}
                                    updateSection={updateSection}
                                />
                            );
                        }

                        return (
                            <React.Fragment key={v.title}>
                                {sectionEl}
                            </React.Fragment>
                        );
                    },
                    )}
                </SettingsGroup>
            </div>
        </div>
    );
};

export default PluginTab;
