// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React, {memo, useCallback, useEffect, useMemo, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';
import {useDispatch, useSelector} from 'react-redux';

import {CheckIcon} from '@mattermost/compass-icons/components';
import type {Channel} from '@mattermost/types/channels';
import type {UserProfile} from '@mattermost/types/users';

import {createDirectChannel, favoriteChannel, unfavoriteChannel} from 'mattermost-redux/actions/channels';
import {getProfilesInTeam, getStatusesByIds} from 'mattermost-redux/actions/users';
import {CategoryTypes} from 'mattermost-redux/constants/channel_categories';
import {getAllDirectChannels, getChannelMessageCounts, getMyChannelMemberships} from 'mattermost-redux/selectors/entities/channels';
import {isCollapsedThreadsEnabled, getTeammateNameDisplaySetting, shouldShowDmPanel} from 'mattermost-redux/selectors/entities/preferences';
import {getCurrentTeam} from 'mattermost-redux/selectors/entities/teams';
import {getCurrentUserId, getProfilesInCurrentTeam, getUserStatuses, getUsers} from 'mattermost-redux/selectors/entities/users';
import {calculateUnreadCount, getDirectChannelName} from 'mattermost-redux/utils/channel_utils';
import {displayUsername} from 'mattermost-redux/utils/user_utils';

import {openModal} from 'actions/views/modals';
import {getCategoriesForCurrentTeam} from 'selectors/views/channel_sidebar';

import * as Menu from 'components/menu';
import MoreDirectChannels from 'components/more_direct_channels';
import ProfilePicture from 'components/profile_picture';
import {ranksHeldBy, useTeamDepartments} from 'components/profile_popover/use_custom_roles';

import {getHistory} from 'utils/browser_history';
import {ModalIdentifiers, UserStatuses} from 'utils/constants';
import {imageURLForUser} from 'utils/utils';

import type {GlobalState} from 'types/store';

import './dm_panel.scss';

const COLLAPSED_KEY = 'dm_panel_collapsed';
const FILTERS_KEY = 'dm_panel_filters';
const PROFILE_PAGE_SIZE = 200;

type Filters = {online: boolean; favorites: boolean; department: boolean};
const NO_FILTERS: Filters = {online: false, favorites: false, department: false};

function readFilters(): Filters {
    try {
        return {...NO_FILTERS, ...JSON.parse(localStorage.getItem(FILTERS_KEY) || '{}')};
    } catch {
        return NO_FILTERS;
    }
}

function writeFilters(filters: Filters) {
    try {
        localStorage.setItem(FILTERS_KEY, JSON.stringify(filters));
    } catch {
        // storage blocked; the filters still apply for this page view
    }
}

function readCollapsed() {
    try {
        return localStorage.getItem(COLLAPSED_KEY) === 'true';
    } catch {
        return false;
    }
}

function writeCollapsed(collapsed: boolean) {
    try {
        localStorage.setItem(COLLAPSED_KEY, String(collapsed));
    } catch {
        // storage blocked; the panel still toggles for this page view
    }
}

type Row = {
    key: string;
    name: string;
    path: string;
    unread: boolean;
    mentions: number;
    user?: UserProfile;
    status?: string;
    color?: string;
    channelId?: string;
    favorite: boolean;
};

type RowProps = Omit<Row, 'key'> & {onFavorite: (channelId: string | undefined, userId: string | undefined, favorite: boolean) => void};

// Memoized so a status or unread change re-renders only the rows it touches.
const DmRow = memo(({name, path, unread, mentions, user, status, color, channelId, favorite, onFavorite}: RowProps) => (
    <li className='DmPanel__item'>
        <button
            className={classNames('DmPanel__row', {'DmPanel__row--unread': unread, 'DmPanel__row--offline': status === UserStatuses.OFFLINE})}
            onClick={() => getHistory().push(path)}
        >
            {user ? (
                <ProfilePicture
                    src={imageURLForUser(user.id, user.last_picture_update)}
                    status={status}
                    size='sm'
                />
            ) : (
                <span className='DmPanel__groupIcon'>
                    <i className='icon icon-account-multiple-outline'/>
                </span>
            )}
            <span
                className='DmPanel__name'
                style={color ? {color} : undefined}
            >
                {name}
            </span>
            {mentions > 0 && <span className='DmPanel__badge badge'>{mentions}</span>}
        </button>
        <button
            className={classNames('DmPanel__star btn btn-icon btn-xs', {'DmPanel__star--active': favorite})}
            onClick={() => onFavorite(channelId, user?.id, favorite)}
        >
            <i className={favorite ? 'icon icon-star' : 'icon icon-star-outline'}/>
            <span className='sr-only'>
                {favorite ? (
                    <FormattedMessage
                        id='dm_panel.unfavorite'
                        defaultMessage='Remove {name} from favorites'
                        values={{name}}
                    />
                ) : (
                    <FormattedMessage
                        id='dm_panel.favorite'
                        defaultMessage='Add {name} to favorites'
                        values={{name}}
                    />
                )}
            </span>
        </button>
    </li>
));
DmRow.displayName = 'DmRow';

/** Right-hand panel listing group DMs and every teammate, replacing the sidebar's direct messages category. */
export default function DmPanel() {
    const intl = useIntl();
    const dispatch = useDispatch();
    const show = useSelector(shouldShowDmPanel);
    const team = useSelector(getCurrentTeam);
    const currentUserId = useSelector(getCurrentUserId);
    const profiles = useSelector((state: GlobalState) => getProfilesInCurrentTeam(state));
    const users = useSelector(getUsers);
    const statuses = useSelector(getUserStatuses);
    const directChannels = useSelector(getAllDirectChannels);
    const members = useSelector(getMyChannelMemberships);
    const messageCounts = useSelector(getChannelMessageCounts);
    const crt = useSelector(isCollapsedThreadsEnabled);
    const nameDisplay = useSelector(getTeammateNameDisplaySetting);
    const categories = useSelector(getCategoriesForCurrentTeam);
    const departments = useTeamDepartments(team?.id ?? '');
    const [collapsed, setCollapsed] = useState(readCollapsed);
    const [filters, setFilters] = useState(readFilters);

    const toggleFavorite = useCallback(async (channelId: string | undefined, userId: string | undefined, favorite: boolean) => {
        if (favorite && channelId) {
            dispatch(unfavoriteChannel(channelId));
            return;
        }
        let id = channelId;
        if (!id && userId) {
            const {data} = await (dispatch(createDirectChannel(currentUserId, userId)) as unknown as Promise<{data?: Channel}>);
            id = data?.id;
        }
        if (id) {
            dispatch(favoriteChannel(id));
        }
    }, [dispatch, currentUserId]);

    useEffect(() => {
        if (!show || !team?.id) {
            return;
        }

        // shortcut: only the first 200 active teammates are listed; page through if teams grow past that.
        (dispatch(getProfilesInTeam(team.id, 0, PROFILE_PAGE_SIZE, '', {active: true})) as unknown as Promise<{data?: UserProfile[]}>).then(({data}) => {
            if (data?.length) {
                dispatch(getStatusesByIds(data.map((u) => u.id)));
            }
        });
    }, [show, team?.id, dispatch]);

    const rows = useMemo(() => {
        if (!team) {
            return [];
        }
        const byName = new Map<string, Channel>(directChannels.map((c) => [c.name, c]));
        const byId = new Map<string, Channel>(directChannels.map((c) => [c.id, c]));
        const unreadOf = (channel?: Channel) => (channel ? calculateUnreadCount(messageCounts[channel.id], members[channel.id], crt) : undefined);
        const alpha = (a: Row, b: Row) => a.name.localeCompare(b.name);

        // Favoriting moves a DM or group out of the direct messages category, so both are read.
        const favoriteIds = new Set(categories.find((c) => c.type === CategoryTypes.FAVORITES)?.channel_ids);
        const dmIds = [...(categories.find((c) => c.type === CategoryTypes.DIRECT_MESSAGES)?.channel_ids ?? []), ...favoriteIds];
        const groups: Row[] = dmIds.
            map((id) => byId.get(id)).
            filter((c): c is Channel => c?.type === 'G').
            map((c) => {
                const unread = unreadOf(c);
                return {key: c.id, name: c.display_name, path: `/${team.name}/messages/${c.name}`, unread: Boolean(unread?.showUnread), mentions: unread?.mentions ?? 0, channelId: c.id, favorite: favoriteIds.has(c.id)};
            }).
            sort(alpha);

        const teammates = profiles.filter((u) => u.id !== currentUserId && !u.is_bot && !u.delete_at);

        // Every other open DM (outside the team, bots, deactivated users, self) stays reachable, since the sidebar no longer lists them.
        const listed = new Set(teammates.map((u) => u.id));
        const others = dmIds.
            map((id) => byId.get(id)).
            filter((c): c is Channel => c?.type === 'D' && Boolean(c.teammate_id) && !listed.has(c.teammate_id!)).
            map((c) => users[c.teammate_id!]).
            filter(Boolean);
        const people: Row[] = [...teammates, ...others].
            map((u) => {
                const channel = byName.get(getDirectChannelName(currentUserId, u.id));
                const unread = unreadOf(channel);
                return {
                    key: u.id,
                    name: displayUsername(u, nameDisplay),
                    path: `/${team.name}/messages/@${u.username}`,
                    unread: Boolean(unread?.showUnread),
                    mentions: unread?.mentions ?? 0,
                    user: u,
                    status: statuses[u.id] || UserStatuses.OFFLINE,
                    color: ranksHeldBy(departments, u.id)[0]?.color,
                    channelId: channel?.id,
                    favorite: Boolean(channel && favoriteIds.has(channel.id)),
                };
            });
        const tier = (r: Row) => {
            if (r.unread) {
                return 0;
            }
            return r.status === UserStatuses.OFFLINE ? 2 : 1;
        };
        people.sort((a, b) => tier(a) - tier(b) || alpha(a, b));

        let ordered = [...groups, ...people];
        if (filters.department) {
            // Stüdyo geneli holds everyone, so only the real departments count.
            const mine = departments.filter((d) => !d.is_studio && d.ranks.some((r) => r.member_ids.includes(currentUserId)));
            const sharesDepartment = (r: Row) => Boolean(r.user && mine.some((d) => d.ranks.some((rank) => rank.member_ids.includes(r.user!.id))));
            ordered = [...people.filter(sharesDepartment), ...groups, ...people.filter((r) => !sharesDepartment(r))];
        }
        return ordered.filter((r) => (!filters.online || (r.user && r.status !== UserStatuses.OFFLINE)) && (!filters.favorites || r.favorite));
    }, [team, directChannels, messageCounts, members, crt, categories, profiles, users, currentUserId, nameDisplay, statuses, departments, filters]);

    if (!show || !team) {
        return null;
    }

    const toggle = () => {
        writeCollapsed(!collapsed);
        setCollapsed(!collapsed);
    };

    const toggleFilter = (key: keyof Filters) => {
        const next = {...filters, [key]: !filters[key]};
        writeFilters(next);
        setFilters(next);
    };
    const filterItem = (key: keyof Filters, label: string) => (
        <Menu.Item
            id={`dmPanelFilter-${key}`}
            role='menuitemcheckbox'
            aria-checked={filters[key]}
            labels={<span>{label}</span>}
            onClick={() => toggleFilter(key)}
            trailingElements={filters[key] ? <CheckIcon size={16}/> : null}
        />
    );
    const filterLabel = intl.formatMessage({id: 'dm_panel.filter', defaultMessage: 'Filter direct messages'});

    return (
        <aside
            className={classNames('DmPanel', {'DmPanel--collapsed': collapsed})}
            aria-label={intl.formatMessage({id: 'dm_panel.label', defaultMessage: 'Direct messages'})}
        >
            <div className='DmPanel__header'>
                {!collapsed && (
                    <>
                        <span className='DmPanel__title'>
                            <FormattedMessage
                                id='dm_panel.title'
                                defaultMessage='Direct Messages'
                            />
                        </span>
                        <button
                            id='dmPanelNewButton'
                            className='DmPanel__toggle btn btn-icon btn-sm'
                            onClick={() => dispatch(openModal({
                                modalId: ModalIdentifiers.CREATE_DM_CHANNEL,
                                dialogType: MoreDirectChannels,
                                dialogProps: {isExistingChannel: false, focusOriginElement: 'dmPanelNewButton'},
                            }))}
                            aria-label={intl.formatMessage({id: 'dm_panel.new', defaultMessage: 'Write a direct message'})}
                        >
                            <i className='icon icon-plus'/>
                        </button>
                        <Menu.Container
                            menuButton={{
                                id: 'dmPanelFilterButton',
                                class: classNames('DmPanel__toggle btn btn-icon btn-sm', {'btn-force-active': filters.online || filters.favorites || filters.department}),
                                'aria-label': filterLabel,
                                children: <i className='icon icon-filter-variant'/>,
                            }}
                            menuButtonTooltip={{text: filterLabel}}
                            menu={{id: 'dmPanelFilterMenu', 'aria-label': filterLabel}}
                        >
                            {filterItem('online', intl.formatMessage({id: 'dm_panel.filter.online', defaultMessage: 'Only online'}))}
                            {filterItem('favorites', intl.formatMessage({id: 'dm_panel.filter.favorites', defaultMessage: 'Only favorites'}))}
                            {filterItem('department', intl.formatMessage({id: 'dm_panel.filter.department', defaultMessage: 'My department first'}))}
                        </Menu.Container>
                    </>
                )}
                <button
                    className='DmPanel__toggle btn btn-icon btn-sm'
                    onClick={toggle}
                    aria-label={collapsed ? intl.formatMessage({id: 'dm_panel.expand', defaultMessage: 'Expand direct messages'}) : intl.formatMessage({id: 'dm_panel.collapse', defaultMessage: 'Collapse direct messages'})}
                    aria-expanded={!collapsed}
                >
                    <i className={collapsed ? 'icon icon-chevron-left' : 'icon icon-chevron-right'}/>
                </button>
            </div>
            {!collapsed && (
                <ul className='DmPanel__list'>
                    {rows.map(({key, ...row}) => (
                        <DmRow
                            key={key}
                            {...row}
                            onFavorite={toggleFavorite}
                        />
                    ))}
                </ul>
            )}
        </aside>
    );
}
