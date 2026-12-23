// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {UserProfile} from '@mattermost/types/users';

import {getAllLanguages} from 'i18n/i18n';
import {renderWithContext, screen, userEvent} from 'tests/react_testing_utils';

import UserSettingsDisplay from './user_settings_display';

jest.mock('./manage_timezones', () => ({
    __esModule: true,
    default: () => <div data-testid='manage-timezones'/>,
}));

jest.mock('./manage_languages', () => ({
    __esModule: true,
    default: () => <div data-testid='manage-languages'/>,
}));

jest.mock('components/user_settings/display/user_settings_theme', () => ({
    __esModule: true,
    default: () => <div data-testid='theme-setting'/>,
}));

jest.mock('utils/timezone', () => ({
    getBrowserTimezone: jest.fn(() => 'America/New_York'),
}));

describe('components/user_settings/display/UserSettingsDisplay', () => {
    const user = {
        id: 'user_id',
        username: 'username',
        locale: 'en',
        timezone: {
            useAutomaticTimezone: 'true',
            automaticTimezone: 'America/New_York',
            manualTimezone: '',
        },
    };

    const requiredProps = {
        adminMode: false,
        user: user as UserProfile,
        updateSection: jest.fn(),
        activeSection: '',
        enableLinkPreviews: true,
        enableThemeSelection: false,
        locales: getAllLanguages(),
        userLocale: 'en',
        canCreatePublicChannel: true,
        canCreatePrivateChannel: true,
        timezoneLabel: '',
        timezones: [
            {
                value: 'Caucasus Standard Time',
                abbr: 'CST',
                offset: 4,
                isdst: false,
                text: '(UTC+04:00) Yerevan',
                utc: [
                    'Asia/Yerevan',
                ],
            },
            {
                value: 'Afghanistan Standard Time',
                abbr: 'AST',
                offset: 4.5,
                isdst: false,
                text: '(UTC+04:30) Kabul',
                utc: [
                    'Asia/Kabul',
                ],
            },
        ],
        userTimezone: {
            useAutomaticTimezone: 'true',
            automaticTimezone: 'America/New_York',
            manualTimezone: '',
        },
        actions: {
            autoUpdateTimezone: jest.fn(),
            savePreferences: jest.fn(),
            updateMe: jest.fn(),
            patchUser: jest.fn(),
        },

        configTeammateNameDisplay: '',
        currentUserTimezone: 'America/New_York',
        shouldAutoUpdateTimezone: true,
        lockTeammateNameDisplay: false,
        collapsedReplyThreads: '',
        collapsedReplyThreadsAllowUserPreference: true,
        allowCustomThemes: true,
        availabilityStatusOnPosts: '',
        militaryTime: '',
        teammateNameDisplay: '',
        channelDisplayMode: '',
        messageDisplay: '',
        colorizeUsernames: '',
        collapseDisplay: '',
        collapseCategoryWithUnreads: 'false',
        linkPreviewDisplay: '',
        globalHeaderDisplay: '',
        globalHeaderAllowed: true,
        lastActiveDisplay: true,
        oneClickReactionsOnPosts: '',
        renderEmoticonsAsEmoji: '',
        emojiPickerEnabled: true,
        clickToReply: '',
        lastActiveTimeEnabled: true,
    };

    test('should have called handleSubmit', async () => {
        const updateSection = jest.fn();

        const props = {...requiredProps, updateSection, activeSection: 'clock'};
        renderWithContext(<UserSettingsDisplay {...props}/>);

        await userEvent.click(screen.getByTestId('saveSetting'));
        expect(updateSection).toHaveBeenCalledWith('');
    });

    test('should have called updateSection', async () => {
        const updateSection = jest.fn();

        const props = {...requiredProps, updateSection, activeSection: 'clock'};
        renderWithContext(<UserSettingsDisplay {...props}/>);

        // Click Save → handleSubmit → updateSection('')
        await userEvent.click(screen.getByTestId('saveSetting'));
        expect(updateSection).toHaveBeenCalledWith('');

        // Click Cancel → updateSection is called again
        updateSection.mockClear();
        await userEvent.click(screen.getByTestId('cancelButton'));
        expect(updateSection).toHaveBeenCalled();
    });

    test('should update militaryTime state', async () => {
        const props = {...requiredProps, activeSection: 'clock'};
        const {container} = renderWithContext(<UserSettingsDisplay {...props}/>);

        const radioA = container.querySelector('#clockFormatA') as HTMLInputElement;
        const radioB = container.querySelector('#clockFormatB') as HTMLInputElement;

        await userEvent.click(radioA);
        expect(radioA).toBeChecked();

        await userEvent.click(radioB);
        expect(radioB).toBeChecked();
    });

    test('should update teammateNameDisplay state', async () => {
        const props = {...requiredProps, activeSection: 'name_format'};
        const {container} = renderWithContext(<UserSettingsDisplay {...props}/>);

        const radioA = container.querySelector('#name_formatFormatA') as HTMLInputElement;
        const radioB = container.querySelector('#name_formatFormatB') as HTMLInputElement;
        const radioC = container.querySelector('#name_formatFormatC') as HTMLInputElement;

        await userEvent.click(radioA);
        expect(radioA).toBeChecked();

        await userEvent.click(radioB);
        expect(radioB).toBeChecked();

        await userEvent.click(radioC);
        expect(radioC).toBeChecked();
    });

    test('should update channelDisplayMode state', async () => {
        const props = {...requiredProps, activeSection: 'channel_display_mode'};
        const {container} = renderWithContext(<UserSettingsDisplay {...props}/>);

        const radioA = container.querySelector('#channel_display_modeFormatA') as HTMLInputElement;
        const radioB = container.querySelector('#channel_display_modeFormatB') as HTMLInputElement;

        await userEvent.click(radioA);
        expect(radioA).toBeChecked();

        await userEvent.click(radioB);
        expect(radioB).toBeChecked();
    });

    test('should update messageDisplay state', async () => {
        const props = {...requiredProps, activeSection: 'message_display'};
        const {container} = renderWithContext(<UserSettingsDisplay {...props}/>);

        const radioA = container.querySelector('#message_displayFormatA') as HTMLInputElement;
        const radioB = container.querySelector('#message_displayFormatB') as HTMLInputElement;

        await userEvent.click(radioA);
        expect(radioA).toBeChecked();

        await userEvent.click(radioB);
        expect(radioB).toBeChecked();
    });

    test('should update collapseDisplay state', async () => {
        const props = {...requiredProps, activeSection: 'collapse'};
        const {container} = renderWithContext(<UserSettingsDisplay {...props}/>);

        const radioA = container.querySelector('#collapseFormatA') as HTMLInputElement;
        const radioB = container.querySelector('#collapseFormatB') as HTMLInputElement;

        await userEvent.click(radioA);
        expect(radioA).toBeChecked();

        await userEvent.click(radioB);
        expect(radioB).toBeChecked();
    });

    test('should update collapsed reply threads state', async () => {
        const props = {...requiredProps, activeSection: 'collapsed_reply_threads', collapsedReplyThreadsAllowUserPreference: true};
        const {container} = renderWithContext(<UserSettingsDisplay {...props}/>);

        const radioA = container.querySelector('#collapsed_reply_threadsFormatA') as HTMLInputElement;
        const radioB = container.querySelector('#collapsed_reply_threadsFormatB') as HTMLInputElement;

        await userEvent.click(radioB);
        expect(radioB).toBeChecked();

        await userEvent.click(radioA);
        expect(radioA).toBeChecked();
    });

    test('should show the collapse category with unread channels setting', () => {
        renderWithContext(<UserSettingsDisplay {...requiredProps}/>);

        expect(screen.getByText('Collapse category with unread channels')).toBeInTheDocument();
    });

    test.each([
        ['Website Link Previews', 'link_previews'],
        ['Click to open threads', 'click_to_reply'],
        ['Quick reactions on messages', 'one_click_reactions_enabled'],
        ['Render emoticons as emojis', 'render_emoticons_as_emoji'],
        ['Collapse category with unread channels', 'collapse_category_with_unreads'],
        ['Show online availability on profile images', 'availability_status_on_posts'],
    ])('saves only "%s" as soon as it is switched', async (title, name) => {
        const savePreferences = jest.fn();
        renderWithContext(
            <UserSettingsDisplay
                {...requiredProps}
                actions={{...requiredProps.actions, savePreferences}}
            />,
        );

        const toggle = screen.getByRole('switch', {name: title});
        expect(toggle).not.toBeChecked();
        await userEvent.click(toggle);

        expect(savePreferences).toHaveBeenCalledTimes(1);
        expect(savePreferences).toHaveBeenCalledWith('user_id', [{user_id: 'user_id', category: 'display_settings', name, value: 'true'}]);
    });

    test('saves the last active time on the user, and goes back when that fails', async () => {
        const updateMe = jest.fn().mockResolvedValue({error: {message: 'No connection'}});
        renderWithContext(
            <UserSettingsDisplay
                {...requiredProps}
                actions={{...requiredProps.actions, updateMe}}
            />,
        );

        const toggle = screen.getByRole('switch', {name: 'Share last active time'});
        expect(toggle).toBeChecked();
        await userEvent.click(toggle);

        expect(updateMe).toHaveBeenCalledWith({...user, props: {show_last_active: 'false'}});
        expect(await screen.findByText('No connection')).toBeInTheDocument();
        expect(toggle).toBeChecked();
    });

    test('saving an open editor leaves a setting that was switched meanwhile alone', async () => {
        const savePreferences = jest.fn();
        const props = {...requiredProps, activeSection: 'clock', actions: {...requiredProps.actions, savePreferences}};
        renderWithContext(<UserSettingsDisplay {...props}/>);

        await userEvent.click(screen.getByTestId('saveSetting'));

        const saved = savePreferences.mock.calls[0][1].map((preference: {name: string}) => preference.name);
        expect(saved).toContain('use_military_time');
        expect(saved).not.toContain('link_previews');
        expect(saved).not.toContain('click_to_reply');
    });
});
