// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/* eslint-disable max-lines */

import React from 'react';
import type {MessageDescriptor} from 'react-intl';
import {FormattedMessage, defineMessage} from 'react-intl';
import type {Timezone} from 'timezones.json';

import {Checkbox} from '@mattermost/compass-ui/components/checkbox';
import {Radio} from '@mattermost/compass-ui/components/radio';
import type {PreferencesType, PreferenceType} from '@mattermost/types/preferences';
import type {UserProfile, UserTimezone} from '@mattermost/types/users';

import type {ActionResult} from 'mattermost-redux/types/actions';

import SettingItem from 'components/setting_item';
import SettingItemMax from 'components/setting_item_max';
import ThemeSetting from 'components/user_settings/display/user_settings_theme';

import {getLanguageInfo} from 'i18n/i18n';
import type {Language} from 'i18n/i18n';
import Constants from 'utils/constants';
import {getBrowserTimezone} from 'utils/timezone';
import {a11yFocus} from 'utils/utils';

import ManageLanguages from './manage_languages';
import ManageTimezones from './manage_timezones';

import {SettingToggle, SettingsGroup, TabHeader, UnsavedChanges} from '../settings_panel';

const Preferences = Constants.Preferences;

function getDisplayStateFromProps(props: Props) {
    return {
        militaryTime: props.militaryTime,
        teammateNameDisplay: props.teammateNameDisplay,
        channelDisplayMode: props.channelDisplayMode,
        messageDisplay: props.messageDisplay,
        colorizeUsernames: props.colorizeUsernames,
        collapseDisplay: props.collapseDisplay,
        collapsedReplyThreads: props.collapsedReplyThreads,
    };
}

type ChildOption = {
    label: MessageDescriptor;
    value: string;
    display: string;
    more: MessageDescriptor;
};

type Option = {
    value: string;
    radionButtonText: {
        label: MessageDescriptor;
        more?: MessageDescriptor;
    };
    childOption?: ChildOption;
};

type SectionProps = {
    section: string;
    display: string;
    defaultDisplay: string;
    value: string;
    title: MessageDescriptor;
    firstOption: Option;
    secondOption: Option;
    thirdOption?: Option;
    description: MessageDescriptor;
    disabled?: boolean;
    onSubmit?: () => void;
};

export type OwnProps = {
    user: UserProfile;
    adminMode?: boolean;
    userPreferences?: PreferencesType;
};

type Props = OwnProps & {
    user: UserProfile;
    updateSection: (section: string) => void;
    activeSection?: string;
    timezones: Timezone[];
    userTimezone: UserTimezone;
    allowCustomThemes: boolean;
    enableLinkPreviews: boolean;
    locales: Record<string, Language>;
    userLocale: string;
    enableThemeSelection: boolean;
    configTeammateNameDisplay: string;
    shouldAutoUpdateTimezone: boolean | string;
    lockTeammateNameDisplay: boolean;
    militaryTime: string;
    teammateNameDisplay: string;
    availabilityStatusOnPosts: string;
    channelDisplayMode: string;
    messageDisplay: string;
    colorizeUsernames: string;
    collapseDisplay: string;
    collapseCategoryWithUnreads: string;
    collapsedReplyThreads: string;
    collapsedReplyThreadsAllowUserPreference: boolean;
    clickToReply: string;
    linkPreviewDisplay: string;
    oneClickReactionsOnPosts: string;
    emojiPickerEnabled: boolean;
    timezoneLabel: string;
    lastActiveDisplay: boolean;
    lastActiveTimeEnabled: boolean;
    renderEmoticonsAsEmoji: string;
    actions: {
        savePreferences: (userId: string, preferences: PreferenceType[]) => Promise<ActionResult> | void;
        autoUpdateTimezone: (deviceTimezone: string) => void;
        updateMe: (user: UserProfile) => Promise<ActionResult>;
        patchUser: (user: UserProfile) => Promise<ActionResult>;
    };
};

type State = {
    [key: string]: any;

    /** The section the drafts below belong to. */
    section?: string;
    isSaving: boolean;
    militaryTime: string;
    teammateNameDisplay: string;
    channelDisplayMode: string;
    messageDisplay: string;
    colorizeUsernames: string;
    collapseDisplay: string;
    collapsedReplyThreads: string;
    handleSubmit?: () => void;
    serverError?: string;
};

export default class UserSettingsDisplay extends React.PureComponent<Props, State> {
    constructor(props: Props) {
        super(props);

        this.state = {
            ...getDisplayStateFromProps(props),
            section: props.activeSection,
            isSaving: false,
        };
    }

    // Every section starts from the saved values. This follows the prop because the modal may keep a section with unsaved changes open.
    static getDerivedStateFromProps(props: Props, state: State) {
        if (props.activeSection === state.section) {
            return null;
        }
        return {...getDisplayStateFromProps(props), section: props.activeSection, isSaving: false, serverError: undefined};
    }

    componentDidMount() {
        const {actions, shouldAutoUpdateTimezone} = this.props;

        if (shouldAutoUpdateTimezone) {
            actions.autoUpdateTimezone(getBrowserTimezone());
        }
    }

    componentDidUpdate(prevProps: Props) {
        if (this.props.teammateNameDisplay !== prevProps.teammateNameDisplay) {
            this.updateState();
        }
    }

    hasUnsavedChanges = () => {
        return !this.state.isSaving && Object.entries(getDisplayStateFromProps(this.props)).some(([key, value]) => this.state[key] !== value);
    };

    saveLastActive = (checked: boolean) => {
        const {user, actions} = this.props;
        const updatedUser = {
            ...user,
            props: {
                ...user.props,
                show_last_active: String(checked),
            },
        };

        return this.props.adminMode ? actions.patchUser(updatedUser) : actions.updateMe(updatedUser);
    };

    savePreference = (name: string, checked: boolean) => {
        const userId = this.props.user.id;
        return this.props.actions.savePreferences(userId, [{
            user_id: userId,
            category: Preferences.CATEGORY_DISPLAY_SETTINGS,
            name,
            value: String(checked),
        }]);
    };

    handleSubmit = async () => {
        const userId = this.props.user.id;

        const timePreference = {
            user_id: userId,
            category: Preferences.CATEGORY_DISPLAY_SETTINGS,
            name: Preferences.USE_MILITARY_TIME,
            value: this.state.militaryTime,
        };
        const teammateNameDisplayPreference = {
            user_id: userId,
            category: Preferences.CATEGORY_DISPLAY_SETTINGS,
            name: Preferences.NAME_NAME_FORMAT,
            value: this.state.teammateNameDisplay,
        };
        const channelDisplayModePreference = {
            user_id: userId,
            category: Preferences.CATEGORY_DISPLAY_SETTINGS,
            name: Preferences.CHANNEL_DISPLAY_MODE,
            value: this.state.channelDisplayMode,
        };
        const messageDisplayPreference = {
            user_id: userId,
            category: Preferences.CATEGORY_DISPLAY_SETTINGS,
            name: Preferences.MESSAGE_DISPLAY,
            value: this.state.messageDisplay,
        };
        const colorizeUsernamesPreference = {
            user_id: userId,
            category: Preferences.CATEGORY_DISPLAY_SETTINGS,
            name: Preferences.COLORIZE_USERNAMES,
            value: this.state.colorizeUsernames,
        };
        const collapseDisplayPreference = {
            user_id: userId,
            category: Preferences.CATEGORY_DISPLAY_SETTINGS,
            name: Preferences.COLLAPSE_DISPLAY,
            value: this.state.collapseDisplay,
        };
        const collapsedReplyThreadsPreference = {
            user_id: userId,
            category: Preferences.CATEGORY_DISPLAY_SETTINGS,
            name: Preferences.COLLAPSED_REPLY_THREADS,
            value: this.state.collapsedReplyThreads,
        };

        this.setState({isSaving: true});

        const preferences = [
            timePreference,
            channelDisplayModePreference,
            messageDisplayPreference,
            collapsedReplyThreadsPreference,
            collapseDisplayPreference,
            teammateNameDisplayPreference,
            colorizeUsernamesPreference,
        ];

        await this.props.actions.savePreferences(userId, preferences);

        this.updateSection('');
    };

    handleOnChange(e: React.ChangeEvent, display: {[key: string]: any}) {
        this.setState({...display});
        a11yFocus(e.currentTarget as HTMLElement);
    }

    updateSection = (section: string) => {
        this.props.updateSection(section);
    };

    updateState = () => {
        this.setState({...getDisplayStateFromProps(this.props), isSaving: false});
    };

    createToggle(section: string, title: MessageDescriptor, description: MessageDescriptor, value: string, onChange: (checked: boolean) => Promise<ActionResult> | void) {
        return (
            <SettingToggle
                section={section}
                title={<FormattedMessage {...title}/>}
                description={<FormattedMessage {...description}/>}
                checked={value === 'true'}
                onChange={onChange}
            />
        );
    }

    createSection(props: SectionProps) {
        const {
            section,
            display,
            value,
            title,
            firstOption,
            secondOption,
            thirdOption,
            description,
            disabled,
            onSubmit,
        } = props;
        let extraInfo = null;
        let submit: (() => Promise<void>) | (() => void) | null = onSubmit || this.handleSubmit;

        const firstMessage = (
            <FormattedMessage
                id={firstOption.radionButtonText.label.id}
                defaultMessage={firstOption.radionButtonText.label.defaultMessage}
            />
        );

        let moreColon;
        let firstMessageMore;
        if (firstOption.radionButtonText.more?.id) {
            moreColon = ': ';
            firstMessageMore = (
                <span className='font-weight--normal'>
                    <FormattedMessage
                        id={firstOption.radionButtonText.more.id}
                        defaultMessage={firstOption.radionButtonText.more.defaultMessage}
                    />
                </span>
            );
        }

        const secondMessage = (
            <FormattedMessage
                id={secondOption.radionButtonText.label.id}
                defaultMessage={secondOption.radionButtonText.label.defaultMessage}
            />
        );

        let secondMessageMore;
        if (secondOption.radionButtonText.more?.id) {
            secondMessageMore = (
                <span className='font-weight--normal'>
                    <FormattedMessage
                        id={secondOption.radionButtonText.more.id}
                        defaultMessage={secondOption.radionButtonText.more.defaultMessage}
                    />
                </span>
            );
        }

        let thirdMessage;
        if (thirdOption) {
            thirdMessage = (
                <FormattedMessage
                    id={thirdOption.radionButtonText.label.id}
                    defaultMessage={thirdOption.radionButtonText.label.defaultMessage}
                />
            );
        }

        const messageTitle = (
            <FormattedMessage
                id={title.id}
                defaultMessage={title.defaultMessage}
            />
        );

        const messageDesc = (
            <FormattedMessage
                id={description.id}
                defaultMessage={description.defaultMessage}
            />
        );

        const active = this.props.activeSection === section;
        let max = null;
        if (active) {
            const format = [false, false, false];
            let childOptionToShow: ChildOption | undefined;
            if (value === firstOption.value) {
                format[0] = true;
                childOptionToShow = firstOption.childOption;
            } else if (value === secondOption.value) {
                format[1] = true;
                childOptionToShow = secondOption.childOption;
            } else {
                format[2] = true;
                if (thirdOption) {
                    childOptionToShow = thirdOption.childOption;
                }
            }

            const name = section + 'Format';
            const key = section + 'UserDisplay';

            const firstDisplay = {
                [display]: firstOption.value,
            };

            const secondDisplay = {
                [display]: secondOption.value,
            };

            let thirdSection;
            if (thirdOption && thirdMessage) {
                const thirdDisplay = {
                    [display]: thirdOption.value,
                };

                thirdSection = (
                    <Radio
                        id={name + 'C'}
                        name={name}
                        checked={format[2]}
                        onChange={(e) => this.handleOnChange(e, thirdDisplay)}
                    >
                        {thirdMessage}
                    </Radio>
                );
            }

            let childOptionSection;
            if (childOptionToShow) {
                const childDisplay = childOptionToShow.display;
                childOptionSection = (
                    <div className='checkbox no-padding'>
                        <hr/>
                        <Checkbox
                            id={name + 'childOption'}
                            name={childOptionToShow.label.id}
                            checked={childOptionToShow.value === 'true'}
                            onChange={(e) => {
                                this.handleOnChange(e, {[childDisplay]: e.target.checked ? 'true' : 'false'});
                            }}
                        >
                            <FormattedMessage
                                id={childOptionToShow.label.id}
                                defaultMessage={childOptionToShow.label.defaultMessage}
                            />
                            {moreColon}
                            <span className='font-weight--normal'>
                                <FormattedMessage
                                    id={childOptionToShow.more.id}
                                    defaultMessage={childOptionToShow.more.defaultMessage}
                                />
                            </span>
                        </Checkbox>
                        <br/>
                    </div>
                );
            }

            let inputs = [
                <fieldset key={key}>
                    <legend className='form-legend hidden-label'>
                        {messageTitle}
                    </legend>
                    <div className='settings-radio-group'>
                        <Radio
                            id={name + 'A'}
                            name={name}
                            checked={format[0]}
                            onChange={(e) => this.handleOnChange(e, firstDisplay)}
                        >
                            {firstMessage}
                            {moreColon}
                            {firstMessageMore}
                        </Radio>
                        <Radio
                            id={name + 'B'}
                            name={name}
                            checked={format[1]}
                            onChange={(e) => this.handleOnChange(e, secondDisplay)}
                        >
                            {secondMessage}
                            {moreColon}
                            {secondMessageMore}
                        </Radio>
                        {thirdSection}
                    </div>
                    <div>
                        <br/>
                        {messageDesc}
                    </div>
                    {childOptionSection}
                </fieldset>,
            ];

            if (display === 'teammateNameDisplay' && disabled) {
                extraInfo = (
                    <span>
                        <FormattedMessage
                            id='user.settings.display.teammateNameDisplay'
                            defaultMessage='This field is handled through your System Administrator. If you want to change it, you need to do so through your System Administrator.'
                        />
                    </span>
                );
                submit = null;
                inputs = [];
            }
            max = (
                <SettingItemMax
                    title={messageTitle}
                    inputs={inputs}
                    submit={submit}
                    saving={this.state.isSaving}
                    serverError={this.state.serverError}
                    extraInfo={extraInfo}
                    submitExtra={<UnsavedChanges when={this.hasUnsavedChanges()}/>}
                    updateSection={this.updateSection}
                />);
        }

        let describe;
        if (value === firstOption.value) {
            describe = firstMessage;
        } else if (value === secondOption.value) {
            describe = secondMessage;
        } else {
            describe = thirdMessage;
        }

        return (
            <SettingItem
                active={active}
                areAllSectionsInactive={this.props.activeSection === ''}
                title={messageTitle}
                describe={describe}
                section={section}
                updateSection={this.updateSection}
                max={max}
            />
        );
    }

    render() {
        const collapseSection = this.createSection({
            section: 'collapse',
            display: 'collapseDisplay',
            value: this.state.collapseDisplay,
            defaultDisplay: 'false',
            title: defineMessage({
                id: 'user.settings.display.collapseDisplay',
                defaultMessage: 'Default Appearance of Image Previews',
            }),
            firstOption: {
                value: 'false',
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.collapseOn',
                        defaultMessage: 'Expanded',
                    }),
                },
            },
            secondOption: {
                value: 'true',
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.collapseOff',
                        defaultMessage: 'Collapsed',
                    }),
                },
            },
            description: defineMessage({
                id: 'user.settings.display.collapseDesc',
                defaultMessage: 'Set whether previews of image links and image attachment thumbnails show as expanded or collapsed by default. This setting can also be controlled using the slash commands /expand and /collapse.',
            }),
        });

        let linkPreviewSection = null;

        if (this.props.enableLinkPreviews) {
            linkPreviewSection = this.createToggle(
                'linkpreview',
                defineMessage({
                    id: 'user.settings.display.linkPreviewDisplay',
                    defaultMessage: 'Website Link Previews',
                }),
                defineMessage({
                    id: 'user.settings.display.linkPreviewDesc',
                    defaultMessage: 'When available, the first web link in a message will show a preview of the website content below the message.',
                }),
                this.props.linkPreviewDisplay,
                (checked) => this.savePreference(Preferences.LINK_PREVIEW_DISPLAY, checked),
            );
        }

        let lastActiveSection = null;

        if (this.props.lastActiveTimeEnabled) {
            lastActiveSection = this.createToggle(
                'lastactive',
                defineMessage({
                    id: 'user.settings.display.lastActiveDisplay',
                    defaultMessage: 'Share last active time',
                }),
                defineMessage({
                    id: 'user.settings.display.lastActiveDesc',
                    defaultMessage: 'When enabled, other users will see when you were last active.',
                }),
                String(this.props.lastActiveDisplay),
                this.saveLastActive,
            );
        }

        const clockSection = this.createSection({
            section: 'clock',
            display: 'militaryTime',
            value: this.state.militaryTime,
            defaultDisplay: 'false',
            title: defineMessage({
                id: 'user.settings.display.clockDisplay',
                defaultMessage: 'Clock Display',
            }),
            firstOption: {
                value: 'false',
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.normalClock',
                        defaultMessage: '12-hour clock (example: 4:00 PM)',
                    }),
                },
            },
            secondOption: {
                value: 'true',
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.militaryClock',
                        defaultMessage: '24-hour clock (example: 16:00)',
                    }),
                },
            },
            description: defineMessage({
                id: 'user.settings.display.preferTime',
                defaultMessage: 'Select how you prefer time displayed.',
            }),
        });

        const teammateNameDisplaySection = this.createSection({
            section: Preferences.NAME_NAME_FORMAT,
            display: 'teammateNameDisplay',
            value: this.props.lockTeammateNameDisplay ? this.props.configTeammateNameDisplay : this.state.teammateNameDisplay,
            defaultDisplay: this.props.configTeammateNameDisplay,
            title: defineMessage({
                id: 'user.settings.display.teammateNameDisplayTitle',
                defaultMessage: 'Teammate Name Display',
            }),
            firstOption: {
                value: Constants.TEAMMATE_NAME_DISPLAY.SHOW_USERNAME,
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.teammateNameDisplayUsername',
                        defaultMessage: 'Show username',
                    }),
                },
            },
            secondOption: {
                value: Constants.TEAMMATE_NAME_DISPLAY.SHOW_NICKNAME_FULLNAME,
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.teammateNameDisplayNicknameFullname',
                        defaultMessage: 'Show nickname if one exists, otherwise show first and last name',
                    }),
                },
            },
            thirdOption: {
                value: Constants.TEAMMATE_NAME_DISPLAY.SHOW_FULLNAME,
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.teammateNameDisplayFullname',
                        defaultMessage: 'Show first and last name',
                    }),
                },
            },
            description: defineMessage({
                id: 'user.settings.display.teammateNameDisplayDescription',
                defaultMessage: 'Set how to display other users\' names in posts and the Direct Messages list.',
            }),
            disabled: this.props.lockTeammateNameDisplay,
        });

        const availabilityStatusOnPostsSection = this.createToggle(
            'availabilityStatus',
            defineMessage({
                id: 'user.settings.display.availabilityStatusOnPostsTitle',
                defaultMessage: 'Show online availability on profile images',
            }),
            defineMessage({
                id: 'user.settings.display.availabilityStatusOnPostsDescription',
                defaultMessage: 'When enabled, online availability is displayed on profile images in the message list.',
            }),
            this.props.availabilityStatusOnPosts,
            (checked) => this.savePreference(Preferences.AVAILABILITY_STATUS_ON_POSTS, checked),
        );

        let timezoneSelection;
        if (!this.props.shouldAutoUpdateTimezone) {
            const userTimezone = this.props.userTimezone;
            const active = this.props.activeSection === 'timezone';
            let max = null;
            if (active) {
                max = (
                    <ManageTimezones
                        user={this.props.user}
                        useAutomaticTimezone={Boolean(userTimezone.useAutomaticTimezone)}
                        automaticTimezone={userTimezone.automaticTimezone}
                        manualTimezone={userTimezone.manualTimezone}
                        updateSection={this.updateSection}
                        adminMode={this.props.adminMode}
                    />
                );
            }
            timezoneSelection = (
                <SettingItem
                    active={active}
                    areAllSectionsInactive={this.props.activeSection === ''}
                    title={
                        <FormattedMessage
                            id='user.settings.display.timezone'
                            defaultMessage='Timezone'
                        />
                    }
                    describe={this.props.timezoneLabel}
                    section={'timezone'}
                    updateSection={this.updateSection}
                    max={max}
                />
            );
        }

        const messageDisplaySection = this.createSection({
            section: Preferences.MESSAGE_DISPLAY,
            display: 'messageDisplay',
            value: this.state.messageDisplay,
            defaultDisplay: Preferences.MESSAGE_DISPLAY_CLEAN,
            title: defineMessage({
                id: 'user.settings.display.messageDisplayTitle',
                defaultMessage: 'Message Display',
            }),
            firstOption: {
                value: Preferences.MESSAGE_DISPLAY_CLEAN,
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.messageDisplayClean',
                        defaultMessage: 'Standard',
                    }),
                    more: defineMessage({
                        id: 'user.settings.display.messageDisplayCleanDes',
                        defaultMessage: 'Easy to scan and read.',
                    }),
                },
            },
            secondOption: {
                value: Preferences.MESSAGE_DISPLAY_COMPACT,
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.messageDisplayCompact',
                        defaultMessage: 'Compact',
                    }),
                    more: defineMessage({
                        id: 'user.settings.display.messageDisplayCompactDes',
                        defaultMessage: 'Fit as many messages on the screen as we can.',
                    }),
                },
                childOption: {
                    label: defineMessage({
                        id: 'user.settings.display.colorize',
                        defaultMessage: 'Colorize usernames',
                    }),
                    value: this.state.colorizeUsernames,
                    display: 'colorizeUsernames',
                    more: defineMessage({
                        id: 'user.settings.display.colorizeDes',
                        defaultMessage: 'Use colors to distinguish users in compact mode',
                    }),
                },
            },
            description: defineMessage({
                id: 'user.settings.display.messageDisplayDescription',
                defaultMessage: 'Select how messages in a channel should be displayed.',
            }),
        });

        let collapsedReplyThreads;

        if (this.props.collapsedReplyThreadsAllowUserPreference) {
            collapsedReplyThreads = this.createSection({
                section: Preferences.COLLAPSED_REPLY_THREADS,
                display: 'collapsedReplyThreads',
                value: this.state.collapsedReplyThreads,
                defaultDisplay: Preferences.COLLAPSED_REPLY_THREADS_FALLBACK_DEFAULT,
                title: defineMessage({
                    id: 'user.settings.display.collapsedReplyThreadsTitle',
                    defaultMessage: 'Threaded Discussions',
                }),
                firstOption: {
                    value: Preferences.COLLAPSED_REPLY_THREADS_ON,
                    radionButtonText: {
                        label: defineMessage({
                            id: 'user.settings.display.collapsedReplyThreadsOn',
                            defaultMessage: 'On',
                        }),
                    },
                },
                secondOption: {
                    value: Preferences.COLLAPSED_REPLY_THREADS_OFF,
                    radionButtonText: {
                        label: defineMessage({
                            id: 'user.settings.display.collapsedReplyThreadsOff',
                            defaultMessage: 'Off',
                        }),
                    },
                },
                description: defineMessage({
                    id: 'user.settings.display.collapsedReplyThreadsDescription',
                    defaultMessage: 'When enabled, reply messages are not shown in the channel and you\'ll be notified about threads you\'re following in the "Threads" view.',
                }),
            });
        }

        const clickToReply = this.createToggle(
            Preferences.CLICK_TO_REPLY,
            defineMessage({
                id: 'user.settings.display.clickToReply',
                defaultMessage: 'Click to open threads',
            }),
            defineMessage({
                id: 'user.settings.display.clickToReplyDescription',
                defaultMessage: 'When enabled, click anywhere on a message to open the reply thread.',
            }),
            this.props.clickToReply,
            (checked) => this.savePreference(Preferences.CLICK_TO_REPLY, checked),
        );

        const channelDisplayModeSection = this.createSection({
            section: Preferences.CHANNEL_DISPLAY_MODE,
            display: 'channelDisplayMode',
            value: this.state.channelDisplayMode,
            defaultDisplay: Preferences.CHANNEL_DISPLAY_MODE_FULL_SCREEN,
            title: defineMessage({
                id: 'user.settings.display.channelDisplayTitle',
                defaultMessage: 'Channel Display',
            }),
            firstOption: {
                value: Preferences.CHANNEL_DISPLAY_MODE_FULL_SCREEN,
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.fullScreen',
                        defaultMessage: 'Full width',
                    }),
                },
            },
            secondOption: {
                value: Preferences.CHANNEL_DISPLAY_MODE_CENTERED,
                radionButtonText: {
                    label: defineMessage({
                        id: 'user.settings.display.fixedWidthCentered',
                        defaultMessage: 'Fixed width, centered',
                    }),
                },
            },
            description: defineMessage({
                id: 'user.settings.display.channeldisplaymode',
                defaultMessage: 'Select the width of the center channel.',
            }),
        });

        const collapseCategoryWithUnreadsSection = this.createToggle(
            Preferences.COLLAPSE_CATEGORY_WITH_UNREADS,
            defineMessage({
                id: 'user.settings.display.collapseCategoryWithUnreadsTitle',
                defaultMessage: 'Collapse category with unread channels',
            }),
            defineMessage({
                id: 'user.settings.display.collapseCategoryWithUnreadsDescription',
                defaultMessage: 'When enabled, collapsing a sidebar category hides all of its channels, including unread channels and channels with mentions. The channel you are viewing stays visible.',
            }),
            this.props.collapseCategoryWithUnreads,
            (checked) => this.savePreference(Preferences.COLLAPSE_CATEGORY_WITH_UNREADS, checked),
        );

        let languagesSection;
        const userLocale = this.props.userLocale;
        const localeName = getLanguageInfo(userLocale).name;

        languagesSection = (
            <SettingItem
                active={this.props.activeSection === 'languages'}
                areAllSectionsInactive={this.props.activeSection === ''}
                title={
                    <FormattedMessage
                        id='user.settings.display.language'
                        defaultMessage='Language'
                    />
                }
                describe={localeName}
                section={'languages'}
                updateSection={this.updateSection}
                max={(
                    <ManageLanguages
                        user={this.props.user}
                        locale={userLocale}
                        updateSection={this.updateSection}
                        adminMode={this.props.adminMode}
                    />
                )}
            />
        );

        if (Object.keys(this.props.locales).length === 1) {
            languagesSection = null;
        }

        let themeSection;
        if (this.props.enableThemeSelection && !this.props.adminMode) {
            themeSection = (
                <ThemeSetting
                    selected={this.props.activeSection === 'theme'}
                    areAllSectionsInactive={this.props.activeSection === ''}
                    updateSection={this.updateSection}
                    allowCustomThemes={this.props.allowCustomThemes}
                />
            );
        }

        let oneClickReactionsOnPostsSection;
        if (this.props.emojiPickerEnabled) {
            oneClickReactionsOnPostsSection = this.createToggle(
                Preferences.ONE_CLICK_REACTIONS_ENABLED,
                defineMessage({
                    id: 'user.settings.display.oneClickReactionsOnPostsTitle',
                    defaultMessage: 'Quick reactions on messages',
                }),
                defineMessage({
                    id: 'user.settings.display.oneClickReactionsOnPostsDescription',
                    defaultMessage: 'When enabled, you can react quickly with recently used reactions when hovering over a message.',
                }),
                this.props.oneClickReactionsOnPosts,
                (checked) => this.savePreference(Preferences.ONE_CLICK_REACTIONS_ENABLED, checked),
            );
        }

        const renderEmoticonsAsEmojiSection = this.createToggle(
            'renderEmoticonsAsEmoji',
            defineMessage({
                id: 'user.settings.display.renderEmoticonsAsEmojiTitle',
                defaultMessage: 'Render emoticons as emojis',
            }),
            defineMessage({
                id: 'user.settings.display.renderEmoticonsAsEmojiDesc',
                defaultMessage: 'When enabled, text emoticons in messages will automatically be rendered as emojis (For example :D as 😄)',
            }),
            this.props.renderEmoticonsAsEmoji,
            (checked) => this.savePreference(Preferences.RENDER_EMOTICONS_AS_EMOJI, checked),
        );

        return (
            <div
                id='displaySettings'
                aria-labelledby='displayButton'
                role='tabpanel'
            >
                <div className='user-settings'>
                    <TabHeader
                        id='displaySettingsTitle'
                        title={
                            <FormattedMessage
                                id='user.settings.modal.display'
                                defaultMessage='Display'
                            />
                        }
                        description={
                            <FormattedMessage
                                id='user.settings.display.description'
                                defaultMessage='Personalize how your workspace looks'
                            />
                        }
                    />
                    <SettingsGroup
                        id='displayAppearance'
                        icon='icon-palette-outline'
                        title={
                            <FormattedMessage
                                id='user.settings.display.appearance.title'
                                defaultMessage='Appearance'
                            />
                        }
                        description={
                            <FormattedMessage
                                id='user.settings.display.appearance.description'
                                defaultMessage='Make the workspace your own'
                            />
                        }
                    >
                        {themeSection}
                        {clockSection}
                        {teammateNameDisplaySection}
                        {availabilityStatusOnPostsSection}
                        {lastActiveSection}
                        {timezoneSelection}
                        {languagesSection}
                    </SettingsGroup>
                    <SettingsGroup
                        id='displayMessages'
                        icon='icon-message-text-outline'
                        title={
                            <FormattedMessage
                                id='user.settings.display.messages.title'
                                defaultMessage='Messages and threads'
                            />
                        }
                        description={
                            <FormattedMessage
                                id='user.settings.display.messages.description'
                                defaultMessage='Choose how conversations appear'
                            />
                        }
                    >
                        {collapsedReplyThreads}
                        {linkPreviewSection}
                        {collapseSection}
                        {messageDisplaySection}
                        {clickToReply}
                        {oneClickReactionsOnPostsSection}
                        {renderEmoticonsAsEmojiSection}
                    </SettingsGroup>
                    <SettingsGroup
                        id='displayChannels'
                        icon='icon-format-list-bulleted'
                        title={
                            <FormattedMessage
                                id='user.settings.display.channels.title'
                                defaultMessage='Channels'
                            />
                        }
                        description={
                            <FormattedMessage
                                id='user.settings.display.channels.description'
                                defaultMessage='Adjust the channel layout'
                            />
                        }
                    >
                        {channelDisplayModeSection}
                        {collapseCategoryWithUnreadsSection}
                    </SettingsGroup>
                </div>
            </div>
        );
    }
}
