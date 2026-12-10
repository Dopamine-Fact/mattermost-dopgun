// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createMemoryHistory} from 'history';
import React from 'react';
import {Route} from 'react-router-dom';

import type {PersonalNote} from '@mattermost/types/personal_notes';

import {Client4} from 'mattermost-redux/client';

import {fireEvent, renderWithContext, screen, waitFor} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import PersonalNotesPage from './personal_notes_page';

const mockRevert = jest.fn();

// FullCalendar renders through browser layout APIs jsdom lacks; the stub shows events and fires the callbacks.
jest.mock('@fullcalendar/react', () => {
    const ReactLib = jest.requireActual('react');
    return {
        __esModule: true,
        default: ReactLib.forwardRef((props: any, ref: any) => {
            ReactLib.useImperativeHandle(ref, () => ({getApi: () => ({gotoDate: jest.fn()})}));
            return (
                <div data-testid='calendar'>
                    <span data-testid='weekends'>{String(props.weekends)}</span>
                    <div className='fc-dayGridMonth-view'>
                        <table>
                            <thead>
                                <tr>
                                    {['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].slice(0, props.weekends ? 7 : 5).map((day) => (
                                        <th
                                            key={day}
                                            className={`fc-col-header-cell fc-day-${day}`}
                                        >
                                            {day}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                        </table>
                        <div className='fc-daygrid-body'>
                            <table>
                                <tbody>
                                    <tr><td><div className='fc-daygrid-day-frame'/></td></tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                    {props.events.map((e: any) => (
                        <button
                            key={e.id}
                            onClick={() => props.eventClick({event: {extendedProps: e.extendedProps}})}
                        >
                            {e.title}
                        </button>
                    ))}
                    <button onClick={() => props.datesSet({start: new Date(2026, 9, 26), end: new Date(2026, 11, 7), view: {type: 'dayGridMonth'}})}>
                        {'fire-datesSet'}
                    </button>
                    <button
                        onClick={() => props.eventDrop({
                            event: {start: new Date(2026, 10, 27), allDay: false, extendedProps: props.events[0].extendedProps},
                            view: {type: 'dayGridMonth'},
                            revert: mockRevert,
                        })}
                    >
                        {'fire-drop'}
                    </button>
                </div>
            );
        }),
    };
});
jest.mock('@fullcalendar/daygrid', () => ({}));
jest.mock('@fullcalendar/timegrid', () => ({}));
jest.mock('@fullcalendar/interaction', () => ({}));
jest.mock('@fullcalendar/core/locales-all', () => []);
jest.mock('mattermost-redux/actions/users', () => ({
    ...jest.requireActual('mattermost-redux/actions/users'),
    getMissingProfilesByIds: jest.fn(() => () => Promise.resolve({data: []})),
    getProfilesInTeam: jest.fn(() => () => Promise.resolve({data: []})),
}));

function note(over: Partial<PersonalNote>): PersonalNote {
    return {
        id: 'n1',
        team_id: 'team1',
        user_id: 'me',
        title: 'Mine',
        message: '',
        visibility: 'private',
        date: '2026-11-25',
        time: '',
        remind_minutes: -1,
        remind_at: 0,
        done_at: 0,
        create_at: 1,
        update_at: 1,
        ...over,
    };
}

function renderPage() {
    const team = TestHelper.getTeamMock({id: 'team1', name: 'team', notes_enabled: true});
    const me = TestHelper.getUserMock({id: 'me', username: 'me'});
    const ayse = TestHelper.getUserMock({id: 'ayse', username: 'ayse'});
    const misafir = TestHelper.getUserMock({id: 'misafir', username: 'misafir', roles: 'system_guest'});
    const state = {
        entities: {
            teams: {currentTeamId: team.id, teams: {[team.id]: team}},
            users: {
                currentUserId: me.id,
                profiles: {[me.id]: me, [ayse.id]: ayse, [misafir.id]: misafir},
                profilesInTeam: {[team.id]: new Set([me.id, ayse.id, misafir.id])},
            },
        },
    };
    return renderWithContext(
        <Route path='/:team/calendar'>
            <PersonalNotesPage/>
        </Route>,
        state,
        {history: createMemoryHistory({initialEntries: ['/team/calendar']})},
    );
}

describe('PersonalNotesPage', () => {
    let getNotes: jest.SpyInstance;

    beforeEach(() => {
        mockRevert.mockReset();
        localStorage.clear();
        getNotes = jest.spyOn(Client4, 'getPersonalNotes').mockImplementation(async (_teamId, query) => {
            if (query.undated) {
                return [note({id: 'u1', title: 'Book list', date: ''})];
            }
            return [note({}), note({id: 'n2', user_id: 'ayse', title: 'Theirs', visibility: 'team'})];
        });
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('loads the visible range and the undated list', async () => {
        renderPage();
        fireEvent.click(screen.getByText('fire-datesSet'));
        expect(getNotes).toHaveBeenCalledWith('team1', {from: '2026-10-26', to: '2026-12-06', only_mine: false});
        expect(getNotes).toHaveBeenCalledWith('team1', {undated: true, only_mine: false});
        expect(await screen.findByText('Theirs')).toBeInTheDocument();
        expect(screen.getByText('Book list')).toBeInTheDocument();
    });

    test('"Only mine" refetches with only_mine', async () => {
        renderPage();
        fireEvent.click(screen.getByText('fire-datesSet'));
        fireEvent.click(screen.getByRole('button', {name: 'Only mine'}));
        expect(getNotes).toHaveBeenCalledWith('team1', {from: '2026-10-26', to: '2026-12-06', only_mine: true});
    });

    test('weekends are shown by default and the hide choice persists', () => {
        const weekends = () => screen.getByTestId('weekends').textContent;
        const {unmount} = renderPage();
        expect(weekends()).toBe('true');
        expect(screen.getByRole('button', {name: 'Hide weekends'})).toHaveAttribute('aria-pressed', 'false');

        fireEvent.click(screen.getByRole('button', {name: 'Hide weekends'}));
        expect(weekends()).toBe('false');
        expect(screen.getByRole('button', {name: 'Show weekends'})).toHaveAttribute('aria-pressed', 'true');
        unmount();

        renderPage();
        expect(weekends()).toBe('false');
        fireEvent.click(screen.getByRole('button', {name: 'Show weekends'}));
        expect(weekends()).toBe('true');
    });

    test('grid lines resize columns and rows from the keyboard, persist, and reset on double-click', () => {
        const wrapper = () => screen.getByTestId('calendar').parentElement!;
        const {unmount} = renderPage();
        const monTue = screen.getByRole('separator', {name: 'Resize mon column'});
        expect(monTue).toHaveAttribute('aria-orientation', 'vertical');
        expect(monTue).toHaveAttribute('tabindex', '0');
        expect(screen.getAllByRole('separator', {name: /column/})).toHaveLength(6);

        fireEvent.keyDown(monTue, {key: 'ArrowRight'});
        expect(JSON.parse(localStorage.getItem('personal_notes_sizes_me')!).cols).toEqual({mon: 1.1, tue: 0.9});
        expect(parseFloat(wrapper().style.getPropertyValue('--pn-col-mon'))).toBeCloseTo(110 / 7);

        const week = screen.getByRole('separator', {name: 'Resize week 1'});
        expect(week).toHaveAttribute('aria-orientation', 'horizontal');
        fireEvent.keyDown(week, {key: 'ArrowDown'});
        expect(wrapper().style.getPropertyValue('--pn-row-1')).toBe('48px');
        unmount();

        renderPage();
        expect(wrapper().style.getPropertyValue('--pn-row-1')).toBe('48px');
        fireEvent.doubleClick(screen.getByRole('separator', {name: 'Resize mon column'}));
        fireEvent.doubleClick(screen.getByRole('separator', {name: 'Resize week 1'}));
        expect(JSON.parse(localStorage.getItem('personal_notes_sizes_me')!)).toEqual({cols: {}, rows: {}});
        expect(wrapper().style.getPropertyValue('--pn-row-1')).toBe('');
    });

    test('hiding weekends drops their columns from the widths', () => {
        renderPage();
        fireEvent.click(screen.getByRole('button', {name: 'Hide weekends'}));
        expect(screen.getAllByRole('separator', {name: /column/})).toHaveLength(4);
        expect(screen.getByTestId('calendar').parentElement!.style.getPropertyValue('--pn-col-mon')).toBe('20%');
    });

    test("a teammate's note opens read-only", async () => {
        renderPage();
        fireEvent.click(screen.getByText('fire-datesSet'));
        fireEvent.click(await screen.findByText('Theirs'));
        expect(await screen.findByRole('dialog')).toBeInTheDocument();
        expect(screen.queryByRole('button', {name: 'Save'})).not.toBeInTheDocument();
        expect(screen.queryByRole('button', {name: 'Delete'})).not.toBeInTheDocument();
    });

    test('my note opens for editing', async () => {
        renderPage();
        fireEvent.click(screen.getByText('fire-datesSet'));
        fireEvent.click(await screen.findByText('Mine'));
        expect(await screen.findByRole('button', {name: 'Save'})).toBeInTheDocument();
        expect(screen.getByDisplayValue('Mine')).toBeInTheDocument();
    });

    test('saves the selected color when creating a note', async () => {
        const create = jest.spyOn(Client4, 'createPersonalNote').mockResolvedValue(note({color: '#aec9f5'}));
        renderPage();
        fireEvent.click(screen.getByRole('button', {name: 'Note'}));
        fireEvent.change(await screen.findByRole('textbox', {name: 'Title'}), {target: {value: 'Blue note'}});
        expect(screen.getByRole('radio', {name: 'Default'})).toBeChecked();
        fireEvent.click(screen.getByRole('radio', {name: 'Blue'}));
        expect(screen.getByRole('radio', {name: 'Blue'})).toBeChecked();
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await waitFor(() => expect(create).toHaveBeenCalledWith('team1', expect.objectContaining({title: 'Blue note', color: '#aec9f5'})));
    });

    test('resets the saved color of an existing note', async () => {
        getNotes.mockImplementation(async (_teamId, query) => (query.undated ? [] : [note({color: '#aec9f5'})]));
        const patch = jest.spyOn(Client4, 'patchPersonalNote').mockResolvedValue(note({color: ''}));
        renderPage();
        fireEvent.click(screen.getByText('fire-datesSet'));
        fireEvent.click(await screen.findByText('Mine'));
        expect(await screen.findByRole('radio', {name: 'Blue'})).toBeChecked();
        fireEvent.click(screen.getByRole('radio', {name: 'Default'}));
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await waitFor(() => expect(patch).toHaveBeenCalledWith('team1', 'n1', expect.objectContaining({color: ''})));
    });

    test('tags a teammate on a new note', async () => {
        const create = jest.spyOn(Client4, 'createPersonalNote').mockResolvedValue(note({tagged_user_ids: ['ayse']}));
        renderPage();
        fireEvent.click(screen.getByRole('button', {name: 'Note'}));
        fireEvent.change(await screen.findByRole('textbox', {name: 'Title'}), {target: {value: 'Shoot plan'}});
        const picker = screen.getByRole('combobox', {name: 'Tag a person'});
        expect(screen.queryByRole('option', {name: 'me'})).not.toBeInTheDocument();
        fireEvent.change(picker, {target: {value: 'ayse'}});
        expect(screen.getByRole('button', {name: 'Untag ayse'})).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', {name: 'Save'}));
        await waitFor(() => expect(create).toHaveBeenCalledWith('team1', expect.objectContaining({title: 'Shoot plan', tagged_user_ids: ['ayse']})));
    });

    test('guests can be tagged only on team notes, and making the note private untags them', async () => {
        renderPage();
        fireEvent.click(screen.getByRole('button', {name: 'Note'}));
        const picker = await screen.findByRole('combobox', {name: 'Tag a person'});
        expect(screen.queryByRole('option', {name: 'misafir'})).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('radio', {name: 'Team'}));
        fireEvent.change(picker, {target: {value: 'misafir'}});
        expect(screen.getByRole('button', {name: 'Untag misafir'})).toBeInTheDocument();
        fireEvent.click(screen.getByRole('radio', {name: 'Only me'}));
        expect(screen.queryByRole('button', {name: 'Untag misafir'})).not.toBeInTheDocument();
    });

    test('a note tagging me opens read-only and lists who it tags', async () => {
        getNotes.mockImplementation(async (_teamId, query) => (query.undated ? [] : [note({id: 'n2', user_id: 'ayse', title: 'About me', tagged_user_ids: ['me']})]));
        renderPage();
        fireEvent.click(screen.getByText('fire-datesSet'));
        fireEvent.click(await screen.findByText('About me'));
        expect(await screen.findByRole('dialog')).toBeInTheDocument();
        expect(screen.getByRole('listitem')).toHaveTextContent('me');
        expect(screen.queryByRole('button', {name: 'Save'})).not.toBeInTheDocument();
    });

    test('a rejected drop is reverted', async () => {
        jest.spyOn(Client4, 'patchPersonalNote').mockRejectedValue(new Error('nope'));
        renderPage();
        fireEvent.click(screen.getByText('fire-datesSet'));
        await screen.findByText('Mine');
        fireEvent.click(screen.getByText('fire-drop'));
        await waitFor(() => expect(mockRevert).toHaveBeenCalled());
        expect(Client4.patchPersonalNote).toHaveBeenCalledWith('team1', 'n1', {date: '2026-11-27'});
        expect(screen.getByText('nope')).toBeInTheDocument();
    });
});
