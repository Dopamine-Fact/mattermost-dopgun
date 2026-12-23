// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import deepEqual from 'fast-deep-equal';
import React from 'react';
import type {JSX, ReactNode} from 'react';
import {FormattedMessage, defineMessages} from 'react-intl';

import {Radio} from '@mattermost/compass-ui/components/radio';
import {isMac} from '@mattermost/shared/utils/user_agent';
import type {PreferencesType, PreferenceType} from '@mattermost/types/preferences';
import type {UserProfile} from '@mattermost/types/users';

import {emitUserLoggedOutEvent} from 'actions/global_actions';

import ConfirmModal from 'components/confirm_modal';
import SettingItem from 'components/setting_item';
import SettingItemMax from 'components/setting_item_max';

import Constants, {AdvancedSections, Preferences} from 'utils/constants';
import {a11yFocus} from 'utils/utils';

import JoinLeaveSection from './join_leave_section';
import PerformanceDebuggingSection from './performance_debugging_section';
import WysiwygEditorSection from './wysiwyg_editor_section';

import {SettingToggle, SettingsGroup, TabHeader, UnsavedChanges} from '../settings_panel';

import type {PropsFromRedux} from './index';

type Settings = {
    [key: string]: string | undefined;
    send_on_ctrl_enter: Props['sendOnCtrlEnter'];
    code_block_ctrl_enter: Props['codeBlockOnCtrlEnter'];
};

export type OwnProps = {
    adminMode?: boolean;
    user: UserProfile;
    userPreferences?: PreferencesType;
    updateSection: (section?: string) => void;
    activeSection: string;
};

export type Props = OwnProps & PropsFromRedux;

type State = {
    settings: Settings;

    /** The section the drafts in settings belong to. */
    section: string;
    isSaving: boolean;
    showDeactivateAccountModal: boolean;
    serverError: string;
};

export default class AdvancedSettingsDisplay extends React.PureComponent<Props, State> {
    constructor(props: Props) {
        super(props);

        this.state = AdvancedSettingsDisplay.getStateFromProps(props);
    }

    // Every section starts from the saved values. This follows the prop because the modal may keep a section with unsaved changes open.
    static getDerivedStateFromProps(props: Props, state: State) {
        return props.activeSection === state.section ? null : AdvancedSettingsDisplay.getStateFromProps(props);
    }

    static getStateFromProps(props: Props): State {
        const settings: Settings = {
            send_on_ctrl_enter: props.sendOnCtrlEnter,
            code_block_ctrl_enter: props.codeBlockOnCtrlEnter,
            [Preferences.UNREAD_SCROLL_POSITION]: props.unreadScrollPosition,
        };

        const isSaving = false;

        const showDeactivateAccountModal = false;

        return {
            settings,
            section: props.activeSection,
            isSaving,
            showDeactivateAccountModal,
            serverError: '',
        };
    }

    updateSetting = (setting: string, value: string, e?: React.ChangeEvent): void => {
        this.setState((prevState) => ({settings: {...prevState.settings, [setting]: value}}));
        a11yFocus(e?.currentTarget as HTMLElement);
    };

    handleSubmit = async (settings: string[]): Promise<void> => {
        if (!this.props.user) {
            return;
        }

        const preferences: PreferenceType[] = [];
        const {actions, user} = this.props;
        const userId = user.id;

        // this should be refactored so we can actually be certain about what type everything is
        (Array.isArray(settings) ? settings : [settings]).forEach((setting) => {
            preferences.push({
                user_id: userId,
                category: Constants.Preferences.CATEGORY_ADVANCED_SETTINGS,
                name: setting,
                value: this.state.settings[setting]!,
            });
        });

        this.setState({isSaving: true});
        await actions.savePreferences(userId, preferences);

        this.handleUpdateSection('');
    };

    handleDeactivateAccountSubmit = async (): Promise<void> => {
        const userId = this.props.user.id;

        this.setState({isSaving: true});

        this.props.actions.updateUserActive(userId, false).
            then(({error}) => {
                if (error) {
                    this.setState({serverError: error.message});
                }
            });

        const {data, error} = await this.props.actions.revokeAllSessionsForUser(userId);
        if (data) {
            emitUserLoggedOutEvent();
        } else if (error) {
            this.setState({serverError: error.message});
        }
    };

    handleShowDeactivateAccountModal = (): void => {
        this.setState({
            showDeactivateAccountModal: true,
        });
    };

    handleHideDeactivateAccountModal = (): void => {
        this.setState({
            showDeactivateAccountModal: false,
        });
    };

    handleUpdateSection = (section?: string): void => {
        this.props.updateSection(section);
    };

    renderUnsavedChanges = () => {
        const unsaved = !this.state.isSaving && !deepEqual(this.state.settings, AdvancedSettingsDisplay.getStateFromProps(this.props).settings);
        return <UnsavedChanges when={unsaved}/>;
    };

    savePreference = (name: string, checked: boolean) => {
        const userId = this.props.user.id;
        return this.props.actions.savePreferences(userId, [{
            user_id: userId,
            category: Constants.Preferences.CATEGORY_ADVANCED_SETTINGS,
            name,
            value: String(checked),
        }]);
    };

    // This function changes ctrl to cmd when OS is mac
    getCtrlSendText = () => {
        const description = defineMessages({
            default: {
                id: 'user.settings.advance.sendDesc',
                defaultMessage: 'When enabled, CTRL + ENTER will send the message and ENTER inserts a new line.',
            },
            mac: {
                id: 'user.settings.advance.sendDesc.mac',
                defaultMessage: 'When enabled, ⌘ + ENTER will send the message and ENTER inserts a new line.',
            },
        });
        const title = defineMessages({
            default: {
                id: 'user.settings.advance.sendTitle',
                defaultMessage: 'Send Messages on CTRL+ENTER',
            },
            mac: {
                id: 'user.settings.advance.sendTitle.mac',
                defaultMessage: 'Send Messages on ⌘+ENTER',
            },
        });
        if (isMac()) {
            return {
                ctrlSendTitle: title.mac,
                ctrlSendDesc: description.mac,
            };
        }
        return {
            ctrlSendTitle: title.default,
            ctrlSendDesc: description.default,
        };
    };

    renderUnreadScrollPositionLabel(option?: string): JSX.Element {
        if (option === Preferences.UNREAD_SCROLL_POSITION_START_FROM_LEFT) {
            return (
                <FormattedMessage
                    id='user.settings.advance.startFromLeftOff'
                    defaultMessage='Start me where I left off'
                />
            );
        }

        return (
            <FormattedMessage
                id='user.settings.advance.startFromNewest'
                defaultMessage='Start me at the newest message'
            />
        );
    }

    renderCtrlEnterLabel(): JSX.Element {
        const ctrlEnter = this.state.settings.send_on_ctrl_enter;
        const codeBlockCtrlEnter = this.state.settings.code_block_ctrl_enter;
        if (ctrlEnter === 'false' && codeBlockCtrlEnter === 'false') {
            return (
                <FormattedMessage
                    id='user.settings.advance.off'
                    defaultMessage='Off'
                />
            );
        } else if (ctrlEnter === 'true' && codeBlockCtrlEnter === 'true') {
            return (
                <FormattedMessage
                    id='user.settings.advance.onForAllMessages'
                    defaultMessage='On for all messages'
                />
            );
        }
        return (
            <FormattedMessage
                id='user.settings.advance.onForCode'
                defaultMessage='On only for code blocks starting with ```'
            />
        );
    }

    renderFormattingSection = () => (
        <SettingToggle
            section='formatting'
            title={
                <FormattedMessage
                    id='user.settings.advance.formattingTitle'
                    defaultMessage='Enable Post Formatting'
                />
            }
            description={
                <FormattedMessage
                    id='user.settings.advance.formattingDesc'
                    defaultMessage='If enabled, posts will be formatted to create links, show emoji, style the text, and add line breaks. By default, this setting is enabled.'
                />
            }
            checked={this.props.formatting !== 'false'}
            onChange={(checked) => this.savePreference('formatting', checked)}
        />
    );

    renderUnreadScrollPositionSection = () => {
        const active = this.props.activeSection === Preferences.UNREAD_SCROLL_POSITION;
        let max = null;
        if (active) {
            max = (
                <SettingItemMax
                    title={
                        <FormattedMessage
                            id='user.settings.advance.unreadScrollPositionTitle'
                            defaultMessage='Scroll position when viewing an unread channel'
                        />
                    }
                    inputs={[
                        <fieldset key='unreadScrollPositionSetting'>
                            <legend className='form-legend hidden-label'>
                                <FormattedMessage
                                    id='user.settings.advance.unreadScrollPositionTitle'
                                    defaultMessage='Scroll position when viewing an unread channel'
                                />
                            </legend>
                            <div className='settings-radio-group'>
                                <Radio
                                    id='unreadPositionStartFromLeftOff'
                                    name='unreadScrollPosition'
                                    checked={this.state.settings.unread_scroll_position === Preferences.UNREAD_SCROLL_POSITION_START_FROM_LEFT}
                                    onChange={this.updateSetting.bind(this, Preferences.UNREAD_SCROLL_POSITION, Preferences.UNREAD_SCROLL_POSITION_START_FROM_LEFT)}
                                >
                                    <FormattedMessage
                                        id='user.settings.advance.startFromLeftOff'
                                        defaultMessage='Start me where I left off'
                                    />
                                </Radio>
                                <Radio
                                    id='unreadPositionStartFromNewest'
                                    name='unreadScrollPosition'
                                    checked={this.state.settings.unread_scroll_position === Preferences.UNREAD_SCROLL_POSITION_START_FROM_NEWEST}
                                    onChange={this.updateSetting.bind(this, Preferences.UNREAD_SCROLL_POSITION, Preferences.UNREAD_SCROLL_POSITION_START_FROM_NEWEST)}
                                >
                                    <FormattedMessage
                                        id='user.settings.advance.startFromNewest'
                                        defaultMessage='Start me at the newest message'
                                    />
                                </Radio>
                            </div>
                            <div className='mt-5'>
                                <FormattedMessage
                                    id='user.settings.advance.unreadScrollPositionDesc'
                                    defaultMessage='Choose your scroll position when you view an unread channel. Channels will always be marked as read when viewed.'
                                />
                            </div>
                        </fieldset>,
                    ]}
                    submit={this.handleSubmit.bind(this, [Preferences.UNREAD_SCROLL_POSITION])}
                    submitExtra={this.renderUnsavedChanges()}
                    saving={this.state.isSaving}
                    serverError={this.state.serverError}
                    updateSection={this.handleUpdateSection}
                />
            );
        }

        return (
            <SettingItem
                active={active}
                areAllSectionsInactive={this.props.activeSection === ''}
                title={
                    <FormattedMessage
                        id='user.settings.advance.unreadScrollPositionTitle'
                        defaultMessage='Scroll position when viewing an unread channel'
                    />
                }
                describe={this.renderUnreadScrollPositionLabel(this.state.settings[Preferences.UNREAD_SCROLL_POSITION])}
                section={Preferences.UNREAD_SCROLL_POSITION}
                updateSection={this.handleUpdateSection}
                max={max}
            />
        );
    };

    renderSyncDraftsSection = () => (
        <SettingToggle
            section={AdvancedSections.SYNC_DRAFTS}
            title={
                <FormattedMessage
                    id='user.settings.advance.syncDrafts.Title'
                    defaultMessage='Allow message drafts to sync with the server'
                />
            }
            description={
                <FormattedMessage
                    id='user.settings.advance.syncDrafts.Desc'
                    defaultMessage='When enabled, message drafts are synced with the server so they can be accessed from any device. When disabled, message drafts are only saved locally on the device where they are composed.'
                />
            }
            checked={this.props.syncDrafts !== 'false'}
            onChange={(checked) => this.savePreference('sync_drafts', checked)}
        />
    );

    renderCtrlSendSection = () => {
        const active = this.props.activeSection === 'advancedCtrlSend';
        const serverError = this.state.serverError || null;
        const {ctrlSendTitle, ctrlSendDesc} = this.getCtrlSendText();
        let max = null;
        if (active) {
            const ctrlSendActive = [
                this.state.settings.send_on_ctrl_enter === 'true',
                this.state.settings.send_on_ctrl_enter === 'false' && this.state.settings.code_block_ctrl_enter === 'true',
                this.state.settings.send_on_ctrl_enter === 'false' && this.state.settings.code_block_ctrl_enter === 'false',
            ];

            const inputs = [
                <fieldset key='ctrlSendSetting'>
                    <legend className='form-legend hidden-label'>
                        <FormattedMessage {...ctrlSendTitle}/>
                    </legend>
                    <div className='settings-radio-group'>
                        <Radio
                            id='ctrlSendOn'
                            name='sendOnCtrlEnter'
                            checked={ctrlSendActive[0]}
                            onChange={(e) => {
                                this.updateSetting('send_on_ctrl_enter', 'true');
                                this.updateSetting('code_block_ctrl_enter', 'true');
                                a11yFocus(e.currentTarget);
                            }}
                        >
                            <FormattedMessage
                                id='user.settings.advance.onForAllMessages'
                                defaultMessage='On for all messages'
                            />
                        </Radio>
                        <Radio
                            id='ctrlSendOnForCode'
                            name='sendOnCtrlEnter'
                            checked={ctrlSendActive[1]}
                            onChange={(e) => {
                                this.updateSetting('send_on_ctrl_enter', 'false');
                                this.updateSetting('code_block_ctrl_enter', 'true');
                                a11yFocus(e.currentTarget);
                            }}
                        >
                            <FormattedMessage
                                id='user.settings.advance.onForCode'
                                defaultMessage='On only for code blocks starting with ```'
                            />
                        </Radio>
                        <Radio
                            id='ctrlSendOff'
                            name='sendOnCtrlEnter'
                            checked={ctrlSendActive[2]}
                            onChange={(e) => {
                                this.updateSetting('send_on_ctrl_enter', 'false');
                                this.updateSetting('code_block_ctrl_enter', 'false');
                                a11yFocus(e.currentTarget);
                            }}
                        >
                            <FormattedMessage
                                id='user.settings.advance.off'
                                defaultMessage='Off'
                            />
                        </Radio>
                    </div>
                    <div>
                        <br/>
                        <FormattedMessage {...ctrlSendDesc}/>
                    </div>
                </fieldset>,
            ];
            max = (
                <SettingItemMax
                    title={
                        <FormattedMessage {...ctrlSendTitle}/>
                    }
                    inputs={inputs}
                    submit={this.handleSubmit.bind(this, ['send_on_ctrl_enter', 'code_block_ctrl_enter'])}
                    submitExtra={this.renderUnsavedChanges()}
                    saving={this.state.isSaving}
                    serverError={serverError}
                    updateSection={this.handleUpdateSection}
                />
            );
        }
        return (
            <SettingItem
                active={active}
                areAllSectionsInactive={this.props.activeSection === ''}
                title={
                    <FormattedMessage {...ctrlSendTitle}/>
                }
                describe={this.renderCtrlEnterLabel()}
                section={'advancedCtrlSend'}
                updateSection={this.handleUpdateSection}
                max={max}
            />
        );
    };

    render() {
        let deactivateAccountSection: ReactNode = null;
        let makeConfirmationModal: ReactNode = null;

        if (this.props.user.auth_service === '' && this.props.enableUserDeactivation && !this.props.adminMode) {
            const active = this.props.activeSection === 'deactivateAccount';
            let max = null;
            if (active) {
                max = (
                    <SettingItemMax
                        title={
                            <FormattedMessage
                                id='user.settings.advance.deactivateAccountTitle'
                                defaultMessage='Deactivate Account'
                            />
                        }
                        inputs={[
                            <div key='formattingSetting'>
                                <div>
                                    <br/>
                                    <FormattedMessage
                                        id='user.settings.advance.deactivateDesc'
                                        defaultMessage='Deactivating your account removes your ability to log in to this server and disables all email and mobile notifications. To reactivate your account, contact your System Administrator.'
                                    />
                                </div>
                            </div>,
                        ]}
                        saveButtonText={'Deactivate'}
                        saveButtonVariant='destructive'
                        setting={'deactivateAccount'}
                        submit={this.handleShowDeactivateAccountModal}
                        saving={this.state.isSaving}
                        serverError={this.state.serverError}
                        updateSection={this.handleUpdateSection}
                    />
                );
            }
            deactivateAccountSection = (
                <SettingItem
                    active={active}
                    areAllSectionsInactive={this.props.activeSection === ''}
                    title={
                        <FormattedMessage
                            id='user.settings.advance.deactivateAccountTitle'
                            defaultMessage='Deactivate Account'
                        />
                    }
                    describe={
                        <FormattedMessage
                            id='user.settings.advance.deactivateDescShort'
                            defaultMessage="Click 'Edit' to deactivate your account"
                        />
                    }
                    section={'deactivateAccount'}
                    updateSection={this.handleUpdateSection}
                    max={max}
                />
            );

            const deactivateMemberButton = (
                <FormattedMessage
                    id='user.settings.advance.deactivate_member_modal.deactivateButton'
                    defaultMessage='Yes, deactivate my account'
                />
            );

            makeConfirmationModal = (
                <ConfirmModal
                    show={this.state.showDeactivateAccountModal}
                    title={
                        <FormattedMessage
                            id='user.settings.advance.confirmDeactivateAccountTitle'
                            defaultMessage='Confirm Deactivation'
                        />
                    }
                    message={
                        <FormattedMessage
                            id='user.settings.advance.confirmDeactivateDesc'
                            defaultMessage='Are you sure you want to deactivate your account? This can only be reversed by your System Administrator.'
                        />
                    }
                    destructive={true}
                    confirmButtonText={deactivateMemberButton}
                    onConfirm={this.handleDeactivateAccountSubmit}
                    onCancel={this.handleHideDeactivateAccountModal}
                />
            );
        }

        return (
            <div
                id='advancedSettings'
                aria-labelledby='advancedButton'
                role='tabpanel'
            >
                <div className='user-settings'>
                    <TabHeader
                        title={
                            <FormattedMessage
                                id='user.settings.modal.advanced'
                                defaultMessage='Advanced'
                            />
                        }
                        description={
                            <FormattedMessage
                                id='user.settings.advance.description'
                                defaultMessage='Manage editor, behavior, and account settings'
                            />
                        }
                    />
                    <SettingsGroup
                        id='advancedCompose'
                        icon='icon-pencil-outline'
                        title={
                            <FormattedMessage
                                id='user.settings.advance.compose.title'
                                defaultMessage='Compose'
                            />
                        }
                        description={
                            <FormattedMessage
                                id='user.settings.advance.compose.description'
                                defaultMessage='Control how you write and send messages'
                            />
                        }
                    >
                        {this.renderCtrlSendSection()}
                        <WysiwygEditorSection
                            active={this.props.activeSection === 'wysiwygEditor'}
                            areAllSectionsInactive={this.props.activeSection === ''}
                            onUpdateSection={this.handleUpdateSection}
                            user={this.props.user}
                        />
                        {this.renderFormattingSection()}
                        {this.props.syncedDraftsAreAllowed && this.renderSyncDraftsSection()}
                    </SettingsGroup>
                    <SettingsGroup
                        id='advancedChannels'
                        icon='icon-message-text-outline'
                        title={
                            <FormattedMessage
                                id='user.settings.advance.channels.title'
                                defaultMessage='Channel behavior'
                            />
                        }
                        description={
                            <FormattedMessage
                                id='user.settings.advance.channels.description'
                                defaultMessage='Adjust messages and navigation'
                            />
                        }
                    >
                        <JoinLeaveSection
                            adminMode={this.props.adminMode}
                            userPreferences={this.props.userPreferences}
                            userId={this.props.user.id}
                        />
                        {this.renderUnreadScrollPositionSection()}
                    </SettingsGroup>
                    <SettingsGroup
                        id='advancedTroubleshooting'
                        icon='icon-cog-outline'
                        title={
                            <FormattedMessage
                                id='user.settings.advance.troubleshooting.title'
                                defaultMessage='Troubleshooting'
                            />
                        }
                        description={
                            <FormattedMessage
                                id='user.settings.advance.troubleshooting.description'
                                defaultMessage='Settings for diagnosing performance'
                            />
                        }
                    >
                        <PerformanceDebuggingSection
                            active={this.props.activeSection === AdvancedSections.PERFORMANCE_DEBUGGING}
                            onUpdateSection={this.handleUpdateSection}
                            areAllSectionsInactive={this.props.activeSection === ''}
                            adminMode={this.props.adminMode}
                            userId={this.props.user.id}
                        />
                    </SettingsGroup>
                    <SettingsGroup
                        id='advancedAccount'
                        icon='icon-account-outline'
                        title={
                            <FormattedMessage
                                id='user.settings.advance.account.title'
                                defaultMessage='Account'
                            />
                        }
                        description={
                            <FormattedMessage
                                id='user.settings.advance.account.description'
                                defaultMessage='Manage access to your account'
                            />
                        }
                    >
                        {deactivateAccountSection}
                    </SettingsGroup>
                    {makeConfirmationModal}
                </div>
            </div>
        );
    }
}
