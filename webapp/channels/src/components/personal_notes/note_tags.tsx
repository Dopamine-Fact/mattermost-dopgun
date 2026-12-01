// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';
import {useDispatch, useSelector} from 'react-redux';

import {CloseIcon} from '@mattermost/compass-icons/components';
import type {PersonalNoteVisibility} from '@mattermost/types/personal_notes';
import type {UserProfile} from '@mattermost/types/users';

import {getProfilesInTeam as fetchProfilesInTeam} from 'mattermost-redux/actions/users';
import {getTeammateNameDisplaySetting} from 'mattermost-redux/selectors/entities/preferences';
import {getProfilesInTeam, getUsers} from 'mattermost-redux/selectors/entities/users';
import {displayUsername, isGuest} from 'mattermost-redux/utils/user_utils';

import Avatar from 'components/widgets/users/avatar';

import {imageURLForUser} from 'utils/utils';

import type {GlobalState} from 'types/store';

import './note_tags.scss';

// shortcut: like the task assignee picker, this lists the first 200 team members; switch to a user autocomplete for bigger teams.
const MEMBER_PAGE_SIZE = 200;

// Matches PersonalNoteMaxTaggedUsers on the server.
export const MAX_TAGGED_USERS = 20;

// canTag mirrors the server: active, non-bot team members, and guests only on notes the team can see.
export function canTag(user: UserProfile, visibility: PersonalNoteVisibility): boolean {
    return !user.delete_at && !user.is_bot && (visibility === 'team' || !isGuest(user.roles));
}

// NoteTagAvatars shows who a note tags, as small pictures, on the calendar and in the undated list.
export const NoteTagAvatars = ({userIds}: {userIds?: string[]}) => {
    const users = useSelector(getUsers);
    const nameDisplay = useSelector(getTeammateNameDisplaySetting);
    const tagged = (userIds ?? []).map((id) => users[id]).filter(Boolean);
    if (!tagged.length) {
        return null;
    }
    const names = tagged.map((u) => displayUsername(u, nameDisplay)).join(', ');
    return (
        <span
            className='PersonalNoteTags__avatars'
            title={names}
            aria-label={names}
            role='img'
        >
            {tagged.map((u) => (
                <Avatar
                    key={u.id}
                    size='xxs'
                    username={u.username}
                    url={imageURLForUser(u.id, u.last_picture_update)}
                    alt=''
                />
            ))}
        </span>
    );
};

type ListProps = {userIds: string[]; onRemove?: (userId: string) => void};

// NoteTagList names each tagged person with their picture, with a remove button when onRemove is given.
export const NoteTagList = ({userIds, onRemove}: ListProps) => {
    const {formatMessage} = useIntl();
    const users = useSelector(getUsers);
    const nameDisplay = useSelector(getTeammateNameDisplaySetting);
    if (!userIds.length) {
        return null;
    }
    return (
        <ul className='PersonalNoteTags__list'>
            {userIds.map((id) => {
                const user = users[id];
                const name = user ? displayUsername(user, nameDisplay) : id;
                return (
                    <li
                        key={id}
                        className='PersonalNoteTags__chip'
                    >
                        {user && (
                            <Avatar
                                size='xs'
                                username={user.username}
                                url={imageURLForUser(id, user.last_picture_update)}
                                alt=''
                            />
                        )}
                        <span>{name}</span>
                        {onRemove && (
                            <button
                                type='button'
                                className='btn btn-icon btn-xs'
                                aria-label={formatMessage({id: 'personal_notes.tags.remove', defaultMessage: 'Untag {name}'}, {name})}
                                onClick={() => onRemove(id)}
                            >
                                <CloseIcon size={14}/>
                            </button>
                        )}
                    </li>
                );
            })}
        </ul>
    );
};

type PickerProps = {
    teamId: string;
    ownerId: string;
    visibility: PersonalNoteVisibility;
    value: string[];
    disabled: boolean;
    onChange: (userIds: string[]) => void;
};

// NoteTagPicker tags team members on a note: a list of who is tagged and a member select to add one more.
export const NoteTagPicker = ({teamId, ownerId, visibility, value, disabled, onChange}: PickerProps) => {
    const {formatMessage} = useIntl();
    const dispatch = useDispatch();
    const members = useSelector((state: GlobalState) => getProfilesInTeam(state, teamId));
    const nameDisplay = useSelector(getTeammateNameDisplaySetting);

    useEffect(() => {
        dispatch(fetchProfilesInTeam(teamId, 0, MEMBER_PAGE_SIZE));
    }, [dispatch, teamId]);

    const options = members.
        filter((u) => u.id !== ownerId && !value.includes(u.id) && canTag(u, visibility)).
        map((u) => ({id: u.id, name: displayUsername(u, nameDisplay)})).
        sort((a, b) => a.name.localeCompare(b.name));

    return (
        <fieldset className='PersonalNoteTags'>
            <legend>
                <FormattedMessage
                    id='personal_notes.tags'
                    defaultMessage='Tagged people'
                />
            </legend>
            <NoteTagList
                userIds={value}
                onRemove={disabled ? undefined : (id) => onChange(value.filter((v) => v !== id))}
            />
            {value.length < MAX_TAGGED_USERS && (
                <select
                    className='form-control'
                    aria-label={formatMessage({id: 'personal_notes.tags.add', defaultMessage: 'Tag a person'})}
                    value=''
                    disabled={disabled}
                    onChange={(e) => e.target.value && onChange([...value, e.target.value])}
                >
                    <option value=''>{formatMessage({id: 'personal_notes.tags.addPlaceholder', defaultMessage: 'Tag a person…'})}</option>
                    {options.map((o) => (
                        <option
                            key={o.id}
                            value={o.id}
                        >
                            {o.name}
                        </option>
                    ))}
                </select>
            )}
        </fieldset>
    );
};
