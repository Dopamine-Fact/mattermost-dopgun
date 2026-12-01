// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {DropboxConnectionStatus} from '@mattermost/types/drive';
import type {Team} from '@mattermost/types/teams';

import {Client4} from 'mattermost-redux/client';

import {fireEvent, renderWithContext, screen, waitFor, within} from 'tests/react_testing_utils';

import DropboxSettings from './dropbox_settings';

describe('Dropbox settings', () => {
    const connected: DropboxConnectionStatus = {
        team_id: 'team1',
        connected: true,
        account_name: 'Studio Dropbox',
        account_email: 'studio@example.com',
        root_path: '/Projects',
        connected_at: 1234,
    };
    const disconnected: DropboxConnectionStatus = {
        team_id: 'team2',
        connected: false,
        account_name: '',
        account_email: '',
        root_path: '',
        connected_at: 0,
    };

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('shows each team and allows an admin to connect or confirm disconnection', async () => {
        jest.spyOn(Client4, 'getDropboxConnections').mockResolvedValue([connected, disconnected]);
        jest.spyOn(Client4, 'getTeams').mockResolvedValue([
            {id: 'team1', display_name: 'Studio'} as Team,
            {id: 'team2', display_name: 'Editorial'} as Team,
        ]);
        jest.spyOn(Client4, 'getDropboxConnectUrl').mockImplementation((teamId) => '/api/v4/dropbox/oauth/connect?team_id=' + teamId);
        const disconnect = jest.spyOn(Client4, 'deleteDropboxConnection').mockResolvedValue({status: 'OK'});

        renderWithContext(
            <DropboxSettings
                config={{
                    DropboxSettings: {Enable: true, AppKey: 'key', AppSecret: '********', MaxUploadSizeMB: 10240},
                }}
                disabled={false}
            />,
        );

        const studio = within(await screen.findByRole('row', {name: /Studio Dropbox/}));
        expect(studio.getByText(/studio@example.com/)).toBeInTheDocument();
        const editorial = within(screen.getByRole('row', {name: /Editorial/}));
        expect(editorial.getByText('Not connected')).toBeInTheDocument();
        expect(editorial.getByRole('link', {name: 'Connect'})).toHaveAttribute('href', '/api/v4/dropbox/oauth/connect?team_id=team2');

        fireEvent.click(studio.getByRole('button', {name: 'Disconnect'}));
        expect(disconnect).not.toHaveBeenCalled();
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', {name: 'Disconnect'}));
        await waitFor(() => expect(disconnect).toHaveBeenCalledWith('team1'));
        expect(await studio.findByText('Not connected')).toBeInTheDocument();
    });
});
