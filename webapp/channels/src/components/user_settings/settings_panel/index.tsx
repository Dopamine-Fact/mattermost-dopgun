// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {createContext, useContext, useEffect, useState} from 'react';
import type {ReactNode} from 'react';
import {FormattedMessage} from 'react-intl';

import {Switch} from '@mattermost/compass-ui/components/switch';

import type {ActionResult} from 'mattermost-redux/types/actions';

import './settings_panel.scss';

type TabHeaderProps = {
    id?: string;
    title: ReactNode;
    description?: ReactNode;
    action?: ReactNode;
};

export const TabHeader = ({id, title, description, action}: TabHeaderProps) => (
    <div className='SettingsPanel__tabHeader'>
        <div>
            <h2 id={id}>{title}</h2>
            {description && <p>{description}</p>}
        </div>
        {action}
    </div>
);

type SettingsGroupProps = {
    id: string;
    icon?: string;
    title?: ReactNode;
    description?: ReactNode;

    /** The setting rows. The whole group is hidden when none of them render. */
    children: ReactNode;
    footer?: ReactNode;
};

export const SettingsGroup = ({id, icon, title, description, children, footer}: SettingsGroupProps) => (
    <section
        id={id}
        className='SettingsPanel__group'
        aria-labelledby={title ? `${id}Title` : undefined}
    >
        {title && (
            <div className='SettingsPanel__groupHeader'>
                <i
                    className={`icon ${icon}`}
                    aria-hidden='true'
                />
                <div>
                    <h3 id={`${id}Title`}>{title}</h3>
                    <p>{description}</p>
                </div>
            </div>
        )}
        <div className='SettingsPanel__rows'>{children}</div>
        {footer}
    </section>
);

type SettingToggleProps = {
    section: string;
    title: ReactNode;
    description: ReactNode;
    checked: boolean;
    onChange: (checked: boolean) => Promise<ActionResult> | void;
};

/** An on/off setting that is saved as soon as it is switched. */
export const SettingToggle = ({section, title, description, checked, onChange}: SettingToggleProps) => {
    const [pending, setPending] = useState<boolean>();
    const [error, setError] = useState('');

    const handleChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        // One save at a time, so that a slow earlier save cannot overwrite a later one.
        if (pending !== undefined) {
            return;
        }

        const next = e.target.checked;
        setError('');
        setPending(next);
        const result = await onChange(next);
        setPending(undefined);
        if (result && result.error) {
            setError(result.error.message);
        }
    };

    return (
        <div className='section-toggle'>
            <Switch
                id={`${section}Edit`}
                semiBold={true}
                checked={pending ?? checked}
                onChange={handleChange}
                secondaryLabel={<span id={`${section}Desc`}>{description}</span>}
                aria-labelledby={`${section}Title`}
                aria-describedby={`${section}Desc`}
            >
                <span id={`${section}Title`}>{title}</span>
            </Switch>
            <div role='alert'>
                {error && <span className='has-error'>{error}</span>}
            </div>
        </div>
    );
};

/** Replaces "Edit" on a row that only explains who manages the field. */
export const ManagedLabel = () => (
    <span className='SettingsPanel__managed'>
        <i
            className='icon icon-lock-outline'
            aria-hidden='true'
        />
        <FormattedMessage
            id='user.settings.panel.managed'
            defaultMessage='Managed by your organization'
        />
    </span>
);

/** Lets an open editor tell the settings modal to ask before its draft is lost. */
export const SetRequireConfirmContext = createContext<(requireConfirm: boolean) => void>(() => {});

/** Rendered by an open editor while it holds a draft that differs from the saved value. */
export const UnsavedChanges = ({when}: {when?: boolean}) => {
    const setRequireConfirm = useContext(SetRequireConfirmContext);

    useEffect(() => {
        if (!when) {
            return undefined;
        }
        setRequireConfirm(true);
        return () => setRequireConfirm(false);
    }, [when, setRequireConfirm]);

    if (!when) {
        return null;
    }

    return (
        <span className='SettingsPanel__unsaved'>
            <FormattedMessage
                id='user.settings.panel.unsaved'
                defaultMessage='Unsaved changes'
            />
        </span>
    );
};
