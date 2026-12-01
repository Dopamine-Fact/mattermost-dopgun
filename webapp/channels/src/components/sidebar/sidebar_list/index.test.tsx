// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {savePreferences} from 'mattermost-redux/actions/preferences';

import {renderWithContext, screen, userEvent} from 'tests/react_testing_utils';

import SidebarList from './index';

jest.mock('mattermost-redux/actions/preferences', () => ({
    ...jest.requireActual('mattermost-redux/actions/preferences'),
    savePreferences: jest.fn(() => ({type: 'MOCK_SAVE_PREFERENCES'})),
}));

// Only the props wired up by the connector matter here.
jest.mock('./sidebar_list', () => (props: {appLinksCollapsed: boolean; currentUserId: string; actions: {setAppLinksCollapsed: (id: string, v: boolean) => void}}) => (
    <button
        onClick={() => props.actions.setAppLinksCollapsed(props.currentUserId, !props.appLinksCollapsed)}
    >
        {`collapsed:${props.appLinksCollapsed}`}
    </button>
));

describe('SidebarList connector', () => {
    const props = {handleOpenMoreDirectChannelsModal: jest.fn(), onDragStart: jest.fn(), onDragEnd: jest.fn()};

    const stateWithPref = (value?: string) => ({
        entities: {
            users: {currentUserId: 'user1'},
            preferences: {
                myPreferences: value === undefined ? {} : {
                    'sidebar_settings--app_links_collapsed': {category: 'sidebar_settings', name: 'app_links_collapsed', user_id: 'user1', value},
                },
            },
        },
    });

    test('app links are expanded when the user never collapsed them', () => {
        renderWithContext(<SidebarList {...props}/>, stateWithPref());
        expect(screen.getByText('collapsed:false')).toBeInTheDocument();
    });

    test('collapsed state is read from the saved preference', () => {
        renderWithContext(<SidebarList {...props}/>, stateWithPref('true'));
        expect(screen.getByText('collapsed:true')).toBeInTheDocument();
    });

    test('toggling saves the preference for the user', async () => {
        renderWithContext(<SidebarList {...props}/>, stateWithPref('false'));
        await userEvent.click(screen.getByText('collapsed:false'));
        expect(savePreferences).toHaveBeenCalledWith('user1', [{
            category: 'sidebar_settings',
            name: 'app_links_collapsed',
            user_id: 'user1',
            value: 'true',
        }]);
    });
});
