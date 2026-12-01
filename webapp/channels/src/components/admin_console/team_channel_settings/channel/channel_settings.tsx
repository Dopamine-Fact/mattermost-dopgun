// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useState} from 'react';
import {FormattedMessage, defineMessage} from 'react-intl';
import {useLocation} from 'react-router-dom';

import ChannelsList from 'components/admin_console/team_channel_settings/channel/list';
import AlertBanner from 'components/alert_banner';
import AdminHeader from 'components/widgets/admin_console/admin_header';
import AdminPanel from 'components/widgets/admin_console/admin_panel';

type Props = {
    siteName?: string;
};

export const ChannelsSettings = ({siteName}: Props) => {
    // The channel details page passes the name of a channel it just deleted for good.
    const deletedChannel = useLocation<{deletedChannel?: string} | undefined>().state?.deletedChannel;
    const [showDeleted, setShowDeleted] = useState(Boolean(deletedChannel));

    return (
        <div className='wrapper--fixed'>
            <AdminHeader>
                <FormattedMessage
                    id='admin.channel_settings.groupsPageTitle'
                    defaultMessage='{siteName} Channels'
                    values={{siteName}}
                />
            </AdminHeader>

            <div className='admin-console__wrapper'>
                <div className='admin-console__content'>
                    {showDeleted && (
                        <AlertBanner
                            mode='success'
                            message={
                                <FormattedMessage
                                    id='admin.channel_settings.channel_deleted'
                                    defaultMessage='{name} was permanently deleted.'
                                    values={{name: deletedChannel}}
                                />
                            }
                            onDismiss={() => setShowDeleted(false)}
                        />
                    )}
                    <AdminPanel
                        id='channels'
                        title={defineMessage({id: 'admin.channel_settings.title', defaultMessage: 'Channels'})}
                        subtitle={defineMessage({id: 'admin.channel_settings.description', defaultMessage: 'Manage channel settings.'})}
                        subtitleValues={{startCount: 0, endCount: 1, total: 0}}
                    >
                        <ChannelsList/>
                    </AdminPanel>
                </div>
            </div>
        </div>
    );
};
