// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';
import {FormattedMessage, useIntl} from 'react-intl';

import {CheckIcon} from '@mattermost/compass-icons/components';

import {BOARDS_COLOR_TOKEN_NAMES, COLOR_DESCRIPTOR} from 'utils/board_property_colors';

import {getNoteColorStyle} from './note_utils';

type Props = {
    color: string;
    disabled: boolean;
    onChange: (color: string) => void;
};

const NoteColorPalette = ({color, disabled, onChange}: Props) => {
    const {formatMessage} = useIntl();
    const selected = getNoteColorStyle(color) ? color.toLowerCase() : '';
    const options = BOARDS_COLOR_TOKEN_NAMES.map((token) => ({
        color: token === 'default' ? '' : COLOR_DESCRIPTOR[token].color,
        label: formatMessage(COLOR_DESCRIPTOR[token].label),
    }));
    if (!options.some((option) => option.color === selected)) {
        options.push({color: selected, label: selected});
    }

    return (
        <fieldset
            className='PersonalNoteColorPalette'
            disabled={disabled}
        >
            <legend>
                <FormattedMessage
                    id='personal_notes.dialog.color'
                    defaultMessage='Note color'
                    description='Label of the color palette in the calendar note editor.'
                />
            </legend>
            <div className='PersonalNoteColorPalette__choices'>
                {options.map((option) => (
                    <label
                        key={option.color}
                        className='PersonalNoteColorPalette__choice'
                    >
                        <input
                            type='radio'
                            className='sr-only'
                            name='personalNoteColor'
                            aria-label={option.label}
                            checked={option.color === selected}
                            onChange={() => onChange(option.color)}
                        />
                        <span
                            className='PersonalNoteColorPalette__swatch'
                            style={getNoteColorStyle(option.color)}
                            aria-hidden='true'
                        >
                            <CheckIcon size={14}/>
                        </span>
                        {!option.color && option.label}
                    </label>
                ))}
            </div>
        </fieldset>
    );
};

export default NoteColorPalette;
