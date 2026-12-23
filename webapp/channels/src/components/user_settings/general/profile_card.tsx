// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useRef} from 'react';
import type {ReactNode} from 'react';
import {FormattedMessage} from 'react-intl';
import {useSelector} from 'react-redux';

import {Button} from '@mattermost/compass-ui/components/button';
import type {UserProfile} from '@mattermost/types/users';

import {getCurrentTeamId} from 'mattermost-redux/selectors/entities/teams';
import {getFullName} from 'mattermost-redux/utils/user_utils';

import useDidUpdate from 'components/common/hooks/useDidUpdate';
import {useTeamDepartments} from 'components/profile_popover/use_custom_roles';
import Avatar from 'components/widgets/users/avatar';

import {a11yFocus, imageURLForUser} from 'utils/utils';

import {ManagedLabel} from '../settings_panel';

type Props = {
    user: UserProfile;
    pictureLocked: boolean;

    /** The picture editor, while it is open. */
    pictureEditor: ReactNode;
    areAllSectionsInactive: boolean;
    updateSection: (section: string) => void;
};

const ProfileCard = ({user, pictureLocked, pictureEditor, areAllSectionsInactive, updateSection}: Props) => {
    const changePictureRef = useRef<HTMLButtonElement>(null);
    const departments = useTeamDepartments(useSelector(getCurrentTeamId));
    const ranks = departments.flatMap((department) => department.ranks.
        filter((rank) => rank.member_ids.includes(user.id)).
        map((rank) => `${department.name} · ${rank.display_name}`));

    const editing = Boolean(pictureEditor);
    useDidUpdate(() => {
        if (!editing && areAllSectionsInactive) {
            a11yFocus(changePictureRef.current);
        }
    }, [editing]);

    return (
        <div className='SettingsPanel__card'>
            <div className='SettingsPanel__identity'>
                <Avatar
                    size='inherit'
                    url={imageURLForUser(user.id, user.last_picture_update)}
                    alt=''
                />
                <div className='SettingsPanel__name'>
                    <strong>{getFullName(user) || user.username}</strong>
                    <span>{`@${user.username}`}</span>
                </div>
                {!editing && (
                    <Button
                        ref={changePictureRef}
                        id='pictureEdit'
                        className='section-min__edit'
                        emphasis='tertiary'
                        size='small'
                        onClick={() => updateSection('picture')}
                    >
                        {pictureLocked ? <ManagedLabel/> : (
                            <FormattedMessage
                                id='user.settings.panel.changePicture'
                                defaultMessage='Change picture'
                            />
                        )}
                    </Button>
                )}
            </div>
            {(user.position || ranks.length > 0) && (
                <p className='SettingsPanel__roles'>
                    {user.position && <strong>{user.position}</strong>}
                    {ranks.map((rank) => <span key={rank}>{rank}</span>)}
                </p>
            )}
            {pictureEditor}
        </div>
    );
};

export default ProfileCard;
