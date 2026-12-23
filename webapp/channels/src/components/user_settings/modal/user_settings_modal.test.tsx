// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {screen, waitFor} from '@testing-library/react';
import type {ComponentProps} from 'react';
import React from 'react';

import type {DeepPartial} from '@mattermost/types/utilities';

import {Client4} from 'mattermost-redux/client';

import mergeObjects from 'packages/mattermost-redux/test/merge_objects';
import {renderWithContext, userEvent} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import type {GlobalState} from 'types/store';

import UserSettingsModal from './index';

type Props = ComponentProps<typeof UserSettingsModal>;

const baseProps: Props = {
    isContentProductSettings: true,
    onExited: jest.fn(),
};

const baseState: DeepPartial<GlobalState> = {
    entities: {
        users: {
            currentUserId: 'id',
            profiles: {
                id: TestHelper.getUserMock({id: 'id'}),
            },
        },
    },
};

jest.mock('@mattermost/client', () => ({
    ...jest.requireActual('@mattermost/client'),
    Client4: class MockClient4 extends jest.requireActual('@mattermost/client').Client4 {
        getUserCustomProfileAttributesValues = jest.fn();
    },
}));

jest.mock('utils/url', () => ({
    ...jest.requireActual('utils/url'),
    isValidUrl: jest.fn((url = '') => (/^https?:\/\//i).test(url)),
}));

jest.mock('utils/utils', () => ({
    ...jest.requireActual('utils/utils'),
    getDisplayName: jest.fn(() => 'Test User'),
}));

describe('do first render to avoid other testing issues', () => {
    // For some reason, the first time we render, the modal does not
    // completly renders. This makes it so further tests go properly
    // through.
    renderWithContext(<UserSettingsModal {...baseProps}/>, baseState);
});

describe('plugin tabs are only rendered on content product settings', () => {
    it('plugin tabs are properly rendered', async () => {
        const uiName1 = 'plugin_a';
        const uiName2 = 'plugin_b';
        const state: DeepPartial<GlobalState> = {
            plugins: {
                userSettings: {
                    plugin_a: {
                        id: 'plugin_a',
                        sections: [],
                        uiName: uiName1,
                    },
                    plugin_b: {
                        id: 'plugin_b',
                        sections: [],
                        uiName: uiName2,
                    },
                },
            },
        };

        renderWithContext(
            <UserSettingsModal
                {...baseProps}
                isContentProductSettings={false}
            />,
            mergeObjects(baseState, state),
        );

        expect(screen.queryByText(uiName1)).not.toBeInTheDocument();
        expect(screen.queryByText(uiName2)).not.toBeInTheDocument();
    });
});

describe('tabs are properly rendered', () => {
    it('plugin tabs are properly rendered', async () => {
        const uiName1 = 'plugin_a';
        const uiName2 = 'plugin_b';
        const state: DeepPartial<GlobalState> = {
            plugins: {
                userSettings: {
                    plugin_a: {
                        id: 'plugin_a',
                        sections: [],
                        uiName: uiName1,
                    },
                    plugin_b: {
                        id: 'plugin_b',
                        sections: [],
                        uiName: uiName2,
                    },
                },
            },
        };

        renderWithContext(<UserSettingsModal {...baseProps}/>, mergeObjects(baseState, state));

        expect(screen.queryByText(uiName1)).toBeInTheDocument();
        expect(screen.queryByText(uiName2)).toBeInTheDocument();
    });

    it('retains the plugin preferences heading for content product settings with plugin tabs', () => {
        const state: DeepPartial<GlobalState> = {
            plugins: {
                userSettings: {
                    plugin_a: {
                        id: 'plugin_a',
                        sections: [],
                        uiName: 'plugin_a',
                    },
                },
            },
        };

        renderWithContext(<UserSettingsModal {...baseProps}/>, mergeObjects(baseState, state));

        expect(screen.getByText('PLUGIN PREFERENCES')).toBeInTheDocument();
    });

    it('plugin settings tabs can be selected', async () => {
        const uiName1 = 'plugin A';
        const uiName2 = 'plugin B';
        const state: DeepPartial<GlobalState> = {
            plugins: {
                userSettings: {
                    plugin_a: {
                        id: 'plugin_a',
                        sections: [
                            {
                                title: 'plugin A section',
                                settings: [
                                    {
                                        name: 'plugin A setting',
                                    },
                                ],
                            },
                        ],
                        uiName: uiName1,
                    },
                    plugin_b: {
                        id: 'plugin_b',
                        sections: [
                            {
                                title: 'plugin B section',
                                settings: [
                                    {
                                        name: 'plugin B setting',
                                    },
                                ],
                            },
                        ],
                        uiName: uiName2,
                    },
                },
            },
        };

        renderWithContext(
            <UserSettingsModal
                {...baseProps}
                activeTab='plugin_b'
            />,
            mergeObjects(baseState, state),
        );

        expect(screen.queryByText(uiName1)).toBeInTheDocument();
        expect(screen.queryByText(uiName2)).toBeInTheDocument();
        expect(screen.getByRole('heading', {name: 'plugin B Settings'})).toBeInTheDocument();
        expect(screen.queryByText('plugin A Settings')).not.toBeInTheDocument();
    });
});

describe('settings editors', () => {
    it('keeps the tabs visible after one is selected', async () => {
        renderWithContext(<UserSettingsModal {...baseProps}/>, baseState);

        await userEvent.click(screen.getByRole('tab', {name: 'display'}));

        expect(screen.getByRole('tab', {name: 'display'})).toHaveAttribute('aria-selected', 'true');
        expect(document.querySelector('.settings-modal')).not.toHaveClass('display--content');
    });

    it('asks before another tab replaces unsaved changes', async () => {
        renderWithContext(<UserSettingsModal {...baseProps}/>, baseState);

        await userEvent.click(screen.getByRole('tab', {name: 'display'}));
        await userEvent.click(document.getElementById('clockEdit')!);
        await userEvent.click(document.getElementById('clockFormatB')!);
        expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

        await userEvent.click(document.getElementById('sidebarButton')!);
        expect(await screen.findByText('Discard Changes?')).toBeInTheDocument();
        await userEvent.click(document.getElementById('cancelModalButton')!);
        expect(document.getElementById('clockFormatB')).toBeChecked();

        await userEvent.click(document.getElementById('sidebarButton')!);
        await userEvent.click(await screen.findByRole('button', {name: 'Yes, Discard'}));
        expect(document.getElementById('sidebarSettings')).toBeInTheDocument();
    });
});

describe('plugin tabs use the correct icon', () => {
    it('use power plug when no icon', () => {
        const uiName = 'plugin_a';
        const state: DeepPartial<GlobalState> = {
            plugins: {
                userSettings: {
                    plugin_a: {
                        id: 'plugin_a',
                        sections: [],
                        uiName,
                    },
                },
            },
        };

        renderWithContext(<UserSettingsModal {...baseProps}/>, mergeObjects(baseState, state));

        const element = screen.queryByTitle(uiName);
        expect(element).toBeInTheDocument();
        expect(element!.nodeName).toBe('I');
        expect(element?.className).toBe('icon icon-power-plug-outline');
    });

    it('use image when icon URL provided', () => {
        const uiName = 'plugin_a';
        const icon = 'http://localhost:8065/plugins/com.mattermost.plugin_a/public/icon.svg';
        const state: DeepPartial<GlobalState> = {
            plugins: {
                userSettings: {
                    plugin_a: {
                        id: 'plugin_a',
                        sections: [],
                        uiName,
                        icon,
                    },
                },
            },
        };
        renderWithContext(<UserSettingsModal {...baseProps}/>, mergeObjects(baseState, state));

        const element = screen.queryByAltText(uiName);
        expect(element).toBeInTheDocument();
        expect(element!.nodeName).toBe('IMG');
        expect(element!.getAttribute('src')).toBe(icon);
    });

    it('use image when icon path provided', () => {
        const uiName = 'plugin_a';
        const icon = '/plugins/com.mattermost.plugin_a/public/icon.svg';
        const state: DeepPartial<GlobalState> = {
            plugins: {
                userSettings: {
                    plugin_a: {
                        id: 'plugin_a',
                        sections: [],
                        uiName,
                        icon,
                    },
                },
            },
        };
        renderWithContext(<UserSettingsModal {...baseProps}/>, mergeObjects(baseState, state));

        const element = screen.queryByAltText(uiName);
        expect(element).toBeInTheDocument();
        expect(element!.nodeName).toBe('IMG');
        expect(element!.getAttribute('src')).toBe(icon);
    });

    it('prefixes root-relative icon paths with the base path', () => {
        const uiName = 'plugin_a';
        const icon = '/plugins/com.mattermost.plugin_a/public/icon.svg';
        const state: DeepPartial<GlobalState> = {
            entities: {
                general: {
                    config: {
                        SiteURL: 'http://localhost:8065/subpath',
                    },
                },
            },
            plugins: {
                userSettings: {
                    plugin_a: {
                        id: 'plugin_a',
                        sections: [],
                        uiName,
                        icon,
                    },
                },
            },
        };
        renderWithContext(<UserSettingsModal {...baseProps}/>, mergeObjects(baseState, state));

        const element = screen.queryByAltText(uiName);
        expect(element).toBeInTheDocument();
        expect(element!.getAttribute('src')).toBe(`/subpath${icon}`);
    });

    it('use class name when icon name provided', () => {
        const uiName = 'plugin_a';
        const icon = 'icon-phone-in-talk';
        const state: DeepPartial<GlobalState> = {
            plugins: {
                userSettings: {
                    plugin_a: {
                        id: 'plugin_a',
                        sections: [],
                        uiName,
                        icon,
                    },
                },
            },
        };

        renderWithContext(<UserSettingsModal {...baseProps}/>, mergeObjects(baseState, state));

        const element = screen.queryByTitle(uiName);
        expect(element).toBeInTheDocument();
        expect(element!.nodeName).toBe('I');
        expect(element?.className).toBe('icon icon-phone-in-talk');
    });
});

describe('profile panel', () => {
    const renderPanel = (user = TestHelper.getUserMock({id: 'id', auth_service: '', nickname: 'old'})) => renderWithContext(
        <UserSettingsModal
            {...baseProps}
            isContentProductSettings={false}
        />,
        mergeObjects(baseState, {entities: {users: {profiles: {id: user}}}}),
    );
    const editButton = (section: string) => document.getElementById(`${section}Edit`)!;

    // By id, because the panel is hidden from roles while the discard dialog fades out.
    const nicknameInput = () => document.getElementById('nickname');

    it('shows profile details and security together, without tabs', () => {
        renderPanel();

        expect(screen.getByRole('region', {name: 'Profile details'})).toContainElement(editButton('name'));
        expect(screen.getByRole('region', {name: 'Security'})).toContainElement(editButton('password'));
        expect(editButton('picture')).toHaveTextContent('Change picture');
        expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    });

    it('asks before another section replaces unsaved changes, and keeps them when the user stays', async () => {
        renderPanel();

        await userEvent.click(editButton('nickname'));
        expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();
        await userEvent.type(nicknameInput()!, 'er');
        expect(screen.getByText('Unsaved changes')).toBeInTheDocument();

        await userEvent.click(editButton('password'));
        expect(await screen.findByText('Discard Changes?')).toBeInTheDocument();
        await userEvent.click(document.getElementById('cancelModalButton')!);
        expect(nicknameInput()).toHaveValue('older');

        await userEvent.click(editButton('password'));
        await userEvent.click(await screen.findByRole('button', {name: 'Yes, Discard'}));
        expect(nicknameInput()).not.toBeInTheDocument();
        expect(screen.getByLabelText('New Password')).toBeInTheDocument();

        // The discarded draft is gone.
        await userEvent.click(editButton('nickname'));
        expect(nicknameInput()).toHaveValue('old');
    });

    it('discards without asking on Cancel, but asks when the modal is closed', async () => {
        renderPanel();

        await userEvent.click(editButton('nickname'));
        await userEvent.type(nicknameInput()!, 'er');
        await userEvent.click(screen.getByRole('button', {name: 'Cancel'}));
        expect(screen.queryByText('Discard Changes?')).not.toBeInTheDocument();
        expect(nicknameInput()).not.toBeInTheDocument();

        await userEvent.click(editButton('nickname'));
        expect(nicknameInput()).toHaveValue('old');
        await userEvent.type(nicknameInput()!, 'er');
        await userEvent.click(screen.getByRole('button', {name: 'Close'}));
        expect(await screen.findByText('Discard Changes?')).toBeInTheDocument();
        expect(nicknameInput()).toHaveValue('older');
    });

    it('asks before a profile section replaces a typed password, then forgets it', async () => {
        renderPanel();

        await userEvent.click(editButton('password'));
        await userEvent.type(screen.getByLabelText('Current Password'), 'secret');
        await userEvent.click(editButton('nickname'));
        await userEvent.click(await screen.findByRole('button', {name: 'Yes, Discard'}));

        await userEvent.click(editButton('password'));
        expect(screen.getByLabelText('Current Password')).toHaveValue('');
    });

    it('switches sections and saves without asking when there is nothing to lose', async () => {
        const user = TestHelper.getUserMock({id: 'id', auth_service: '', nickname: 'old'});
        const patchMe = jest.spyOn(Client4, 'patchMe').mockResolvedValue({...user, nickname: 'older'});
        renderPanel(user);

        await userEvent.click(editButton('username'));
        await userEvent.click(editButton('nickname'));
        await userEvent.type(nicknameInput()!, 'er');
        await userEvent.click(screen.getByRole('button', {name: 'Save'}));

        await waitFor(() => expect(document.getElementById('nicknameDesc')).toHaveTextContent('older'));
        expect(patchMe).toHaveBeenCalledTimes(1);
        expect(screen.queryByText('Discard Changes?')).not.toBeInTheDocument();
    });

    it('marks fields that the login provider manages', () => {
        renderPanel(TestHelper.getUserMock({id: 'id', auth_service: 'gitlab'}));

        for (const section of ['name', 'username', 'email', 'password']) {
            expect(editButton(section)).toHaveTextContent('Managed by your organization');
        }
        expect(editButton('nickname')).toHaveTextContent('Edit');
    });
});
