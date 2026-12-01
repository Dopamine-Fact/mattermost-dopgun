// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import {NoteTagAvatars} from './note_tags';

describe('NoteTagAvatars', () => {
    const state = {
        entities: {
            users: {
                profiles: {
                    ayse: TestHelper.getUserMock({id: 'ayse', username: 'ayse'}),
                    mehmet: TestHelper.getUserMock({id: 'mehmet', username: 'mehmet'}),
                },
            },
        },
    };

    test('names everyone tagged whose profile is loaded', () => {
        renderWithContext(<NoteTagAvatars userIds={['ayse', 'unknown', 'mehmet']}/>, state);
        expect(screen.getByRole('img', {name: 'ayse, mehmet'})).toBeInTheDocument();
    });

    test('renders nothing without tags', () => {
        const {container} = renderWithContext(<NoteTagAvatars userIds={[]}/>, state);
        expect(container).toBeEmptyDOMElement();
    });
});
