// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {createMemoryHistory} from 'history';
import React from 'react';
import {Route, useLocation} from 'react-router-dom';

import type {DriveItem} from '@mattermost/types/drive';
import type {FileInfo} from '@mattermost/types/files';

import {Client4} from 'mattermost-redux/client';

import {uploadFile} from 'actions/file_actions';
import {selectLhsItem} from 'actions/views/lhs';
import {openModal} from 'actions/views/modals';

import WebSocketClient from 'client/web_websocket_client';
import {act, createEvent, fireEvent, renderWithContext, screen, waitFor, within} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import {clearClipboard} from './explorer_actions';
import FileExplorer, {FileExplorerView} from './file_explorer';

jest.mock('client/web_websocket_client', () => ({
    addMessageListener: jest.fn(),
    removeMessageListener: jest.fn(),
}));
jest.mock('actions/file_actions', () => ({
    ...jest.requireActual('actions/file_actions'),
    uploadFile: jest.fn(),
}));
jest.mock('actions/views/lhs', () => ({
    ...jest.requireActual('actions/views/lhs'),
    selectLhsItem: jest.fn(() => ({type: 'MOCK_SELECT_LHS_ITEM'})),
}));
jest.mock('actions/views/modals', () => ({
    openModal: jest.fn(() => ({type: 'MOCK_OPEN_MODAL'})),
}));

const team = TestHelper.getTeamMock({id: 'team1', name: 'team', files_enabled: true});
const channel = (id: string, name: string, displayName: string, type: string, extra = {}) =>
    TestHelper.getChannelMock({id, team_id: type === 'D' ? '' : 'team1', name, display_name: displayName, type: type as 'O', ...extra});
const town = channel('c1', 'town', 'Town', 'O');
const secret = channel('c2', 'secret', 'Alpha secret', 'P');
const archived = channel('c3', 'old', 'Old', 'O', {delete_at: 5});
const dm = channel('c4', 'me__u2', 'u2', 'D');
const notMine = channel('c5', 'other', 'Other', 'O');

const fileInfo = (id: string, name: string, size: number, extra: Partial<FileInfo> = {}) =>
    TestHelper.getFileInfoMock({id, name, size, extension: name.split('.').pop(), channel_id: 'c1', user_id: 'me', ...extra});
const fileItem = (id: string, info: FileInfo): DriveItem => ({
    id,
    channel_id: 'c1',
    parent_id: '',
    type: 'file',
    name: info.name,
    file_id: info.id,
    creator_id: 'me',
    create_at: 1,
    update_at: 1,
    delete_at: 0,
    deleted_by: '',
    file_info: info,
});
const folder = (id: string, name: string): DriveItem => ({
    id,
    channel_id: 'c1',
    parent_id: '',
    type: 'folder',
    name,
    file_id: '',
    creator_id: 'me',
    create_at: 1,
    update_at: 1,
    delete_at: 0,
    deleted_by: '',
});

const storeState = {
    entities: {
        general: {config: {}},
        teams: {currentTeamId: 'team1', teams: {team1: team}},
        users: {currentUserId: 'me', profiles: {me: TestHelper.getUserMock({id: 'me', username: 'me'})}},
        channels: {
            currentChannelId: 'c1',
            channels: {c1: town, c2: secret, c3: archived, c4: dm, c5: notMine},
            channelsInTeam: {team1: new Set(['c1', 'c2', 'c3', 'c5']), '': new Set(['c4'])},
            myMembers: Object.fromEntries(['c1', 'c2', 'c3', 'c4'].map((id) => [id, TestHelper.getChannelMembershipMock({channel_id: id, user_id: 'me'})])),
        },
    },
};
const renderAt = (path: string) => renderWithContext(
    <Route
        path='/:team/files/:channelName?/:folderId?'
        component={FileExplorer}
    />,
    storeState,
    {history: createMemoryHistory({initialEntries: [path]})},
);

// A channel tab hosting the explorer: the folder lives in ?folder=, the way ChannelTabs keeps it.
const EmbeddedExplorer = () => {
    const location = useLocation();
    return (
        <FileExplorerView
            channelName='town'
            folderId={new URLSearchParams(location.search).get('folder') ?? ''}
            urlFor={(name, folderId) => `/team/channels/${name}?folder=${folderId ?? ''}`}
            embedded={true}
        />
    );
};
const renderEmbedded = (path = '/team/channels/town') => {
    const history = createMemoryHistory({initialEntries: [path]});
    renderWithContext(<EmbeddedExplorer/>, storeState, {history});
    return history;
};

const cellNames = () => within(screen.getByRole('grid')).getAllByRole('gridcell').filter((c) => c.hasAttribute('tabindex')).map((c) => c.getAttribute('aria-label'));

describe('FileExplorer', () => {
    beforeEach(() => {
        jest.restoreAllMocks();
        (openModal as jest.Mock).mockClear();
        (WebSocketClient.addMessageListener as jest.Mock).mockClear();
        clearClipboard();
    });

    test('root lists only open and private channels I belong to', async () => {
        renderAt('/team/files');
        await screen.findByRole('grid');
        expect(cellNames()).toEqual(['Alpha secret', 'Town']);
    });

    test('a channel lists Chat attachments first, then folders, then files', async () => {
        jest.spyOn(Client4, 'getDriveFolder').mockResolvedValue({
            items: [fileItem('i1', fileInfo('f1', 'b.txt', 10)), folder('d2', 'Zeta'), folder('d1', 'Alpha')],
            path: [],
            access: '',
            task_files: [],
        });
        renderAt('/team/files/town');
        await waitFor(() => expect(cellNames()).toEqual(['Chat attachments', 'Alpha', 'Zeta', 'b.txt']));
    });

    test('Details header click sorts by size, folders first', async () => {
        jest.spyOn(Client4, 'getDriveFolder').mockResolvedValue({
            items: [fileItem('i1', fileInfo('f1', 'big.txt', 900)), fileItem('i2', fileInfo('f2', 'small.txt', 5)), folder('d1', 'Docs')],
            path: [],
            access: '',
            task_files: [],
        });
        renderAt('/team/files/town');
        await screen.findByRole('gridcell', {name: 'big.txt'});

        fireEvent.click(screen.getByRole('button', {name: 'Details'}));
        fireEvent.click(screen.getByRole('button', {name: 'Size'}));

        await waitFor(() => expect(cellNames()).toEqual(['Chat attachments', 'Docs', 'small.txt', 'big.txt']));
    });

    test('double-clicking a file opens the preview with the folder files', async () => {
        const a = fileInfo('f1', 'a.png', 10);
        const b = fileInfo('f2', 'b.txt', 20);
        jest.spyOn(Client4, 'getDriveFolder').mockResolvedValue({items: [folder('d1', 'Docs'), fileItem('i1', a), fileItem('i2', b)], path: [], access: '', task_files: []});
        renderAt('/team/files/town');

        fireEvent.doubleClick(await screen.findByRole('gridcell', {name: 'b.txt'}));

        expect(openModal).toHaveBeenCalledWith(expect.objectContaining({
            dialogProps: expect.objectContaining({fileInfos: [a, b], startIndex: 1}),
        }));
    });

    test('drive_changed for the open folder reloads it', async () => {
        const list = jest.spyOn(Client4, 'getDriveFolder').mockResolvedValue({items: [], path: [], access: '', task_files: []});
        renderAt('/team/files/town');
        await screen.findByRole('gridcell', {name: 'Chat attachments'});
        const before = list.mock.calls.length;

        await act(async () => {
            (WebSocketClient.addMessageListener as jest.Mock).mock.calls.forEach(([listener]) => listener({
                event: 'drive_changed',
                data: {parent_ids: '[""]'},
                broadcast: {channel_id: 'c1'},
            }));
        });

        await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(before));
    });

    describe('embedded in a channel', () => {
        beforeEach(() => {
            jest.spyOn(Client4, 'getDriveFolder').mockResolvedValue({items: [folder('d1', 'Docs')], path: [], access: '', task_files: []});
        });

        test('embedded, opening a folder goes through the host URL', async () => {
            // useHistory is the global historyMock in tests (tests/react-router-dom_mock.ts).
            const push = (global as unknown as {historyMock: {push: jest.Mock}}).historyMock.push;
            push.mockClear();
            renderEmbedded();
            fireEvent.doubleClick(await screen.findByRole('gridcell', {name: 'Docs'}));
            expect(push).toHaveBeenCalledWith('/team/channels/town?folder=d1');
        });

        // With the tree hidden, only the open folder's listing calls getDriveFolder.
        const sendDriveChanged = (data: Record<string, unknown>) => act(async () => {
            (WebSocketClient.addMessageListener as jest.Mock).mock.calls.forEach(([listener]) => listener({event: 'drive_changed', data, broadcast: {channel_id: 'c1'}}));
        });

        test('embedded, a drive_changed for another folder does not reload the open one', async () => {
            renderEmbedded();
            await screen.findByRole('gridcell', {name: 'Docs'});
            const before = jest.mocked(Client4.getDriveFolder).mock.calls.length;

            await sendDriveChanged({parent_ids: '["other"]'});

            expect(Client4.getDriveFolder).toHaveBeenCalledTimes(before);
        });

        test('embedded, a restricted drive_changed reloads the open folder although it names no folder', async () => {
            renderEmbedded();
            await screen.findByRole('gridcell', {name: 'Docs'});
            const before = jest.mocked(Client4.getDriveFolder).mock.calls.length;

            await sendDriveChanged({parent_ids: '[]', restricted: true});

            await waitFor(() => expect(Client4.getDriveFolder).toHaveBeenCalledTimes(before + 1));
        });

        test('embedded, the channel tree is hidden', async () => {
            renderEmbedded();
            await screen.findByRole('gridcell', {name: 'Docs'});
            expect(screen.queryByRole('navigation', {name: 'Folders'})).toBeNull();
        });

        test('embedded, the address bar starts at the channel and Up stops there', async () => {
            renderEmbedded();
            await screen.findByRole('gridcell', {name: 'Docs'});
            const crumbs = screen.getByRole('navigation', {name: 'Location'});
            expect(crumbs).toHaveTextContent(/^Town$/);
            expect(screen.getByRole('button', {name: 'Up'})).toBeDisabled();
        });

        test('embedded, a folder link renders while its path loads, then Up leads to the channel root', async () => {
            jest.spyOn(Client4, 'getDriveFolder').mockResolvedValue({items: [], path: [folder('d1', 'Docs')], access: '', task_files: []});
            renderEmbedded('/team/channels/town?folder=d1');
            expect(await screen.findByText('Docs', {selector: '[aria-current=location]'})).toBeInTheDocument();
            expect(screen.getByRole('button', {name: 'Up'})).toBeEnabled();
        });

        test('embedded, the recycle bin opens from the channel root', async () => {
            const push = (global as unknown as {historyMock: {push: jest.Mock}}).historyMock.push;
            push.mockClear();
            renderEmbedded();
            await screen.findByRole('gridcell', {name: 'Docs'});
            expect(cellNames()).toEqual(['Chat attachments', 'Docs', 'Recycle Bin']);
            fireEvent.doubleClick(screen.getByRole('gridcell', {name: 'Recycle Bin'}));
            expect(push).toHaveBeenCalledWith('/team/channels/town?folder=trash');
        });

        test('Alt+Up in a subfolder goes up without reaching the sidebar channel shortcut', async () => {
            jest.spyOn(Client4, 'getDriveFolder').mockResolvedValue({items: [], path: [folder('d1', 'Docs')], access: '', task_files: []});
            const push = (global as unknown as {historyMock: {push: jest.Mock}}).historyMock.push;
            push.mockClear();
            const documentKeyDown = jest.fn();
            document.addEventListener('keydown', documentKeyDown);
            renderEmbedded('/team/channels/town?folder=d1');
            await screen.findByText('Docs', {selector: '[aria-current=location]'});

            fireEvent.keyDown(screen.getByRole('main'), {key: 'ArrowUp', altKey: true});

            document.removeEventListener('keydown', documentKeyDown);
            expect(push).toHaveBeenCalledWith('/team/channels/town?folder=');
            expect(documentKeyDown).not.toHaveBeenCalled();
        });

        test('embedded, the explorer is not a page content area, whose mobile padding would add a gap under the tab bar', async () => {
            renderEmbedded();
            await screen.findByRole('gridcell', {name: 'Docs'});
            expect(screen.getByRole('main').closest('.FileExplorer')).not.toHaveClass('app__content');
        });

        test('embedded, the sidebar keeps its current item', async () => {
            (selectLhsItem as jest.Mock).mockClear();
            renderEmbedded();
            await screen.findByRole('gridcell', {name: 'Docs'});
            expect(selectLhsItem).not.toHaveBeenCalled();
        });
    });

    describe('folder rules', () => {
        const mine = fileItem('i1', fileInfo('f1', 'a.txt', 10));
        const theirs = {...fileItem('i2', fileInfo('f2', 'b.txt', 10)), creator_id: 'u2'};
        const list = (items: DriveItem[], access: '' | 'write' | 'read', extra = {}) => jest.spyOn(Client4, 'getDriveFolder').mockResolvedValue({items, path: [], access, task_files: [], ...extra});
        const button = (name: string) => screen.getByRole('button', {name});

        test('a read-only folder disables New folder and Delete, even for my own file', async () => {
            list([mine], 'read');
            renderAt('/team/files/town');
            fireEvent.click(await screen.findByRole('gridcell', {name: 'a.txt'}));
            expect(button('New folder')).toBeDisabled();
            expect(button('Delete')).toBeDisabled();
            expect(button('Upload')).toBeDisabled();
        });

        test('a write folder lets me delete a colleague file', async () => {
            list([theirs], 'write');
            renderAt('/team/files/town');
            fireEvent.click(await screen.findByRole('gridcell', {name: 'b.txt'}));
            expect(button('Delete')).toBeEnabled();
            expect(button('New folder')).toBeEnabled();
        });

        test('without a rule I can still only change my own files', async () => {
            list([mine, theirs], '');
            renderAt('/team/files/town');
            fireEvent.click(await screen.findByRole('gridcell', {name: 'b.txt'}));
            expect(button('Delete')).toBeDisabled();
            fireEvent.click(screen.getByRole('gridcell', {name: 'a.txt'}));
            expect(button('Delete')).toBeEnabled();
        });

        test('a folder that carries rules cannot be deleted by a non-manager', async () => {
            list([{...folder('d1', 'BG'), write_departments: ['bg']}], 'write');
            renderAt('/team/files/town');
            fireEvent.click(await screen.findByRole('gridcell', {name: 'BG'}));
            expect(button('Delete')).toBeDisabled();
        });

        test('a task file is deleted from its message after a confirmation, never moved to the Recycle Bin', async () => {
            const board = {...fileInfo('f9', 'board.png', 10), task_id: 't1'};
            list([], '', {task_files: [board]});
            const taskDelete = jest.spyOn(Client4, 'deleteDriveTaskFile').mockResolvedValue({status: 'OK'});
            const driveDelete = jest.spyOn(Client4, 'deleteDriveItems').mockResolvedValue({status: 'OK'});
            renderAt('/team/files/town/d1');
            fireEvent.click(await screen.findByRole('gridcell', {name: 'board.png'}));
            expect(button('Cut')).toBeDisabled();
            expect(button('Copy')).toBeEnabled();
            fireEvent.click(button('Delete'));
            expect(taskDelete).not.toHaveBeenCalled();
            const props = (openModal as jest.Mock).mock.calls[0][0].dialogProps;
            expect(props.message).toContain('removed from the task message');
            expect(props.message).toContain('Recycle Bin');
            await act(async () => {
                await props.onConfirm();
            });
            expect(taskDelete).toHaveBeenCalledWith('c1', 'f9');
            expect(driveDelete).not.toHaveBeenCalled();
        });

        test('an empty mirror whose source is gone says so', async () => {
            list([], 'read', {path: [{...folder('m1', 'Mirror'), mirror_of: 'gone'}], source_missing: true});
            renderAt('/team/files/town/m1');
            await screen.findByText('The folder this one shows was deleted.');
        });

        test('a channel manager browsing a mirror still cannot create or delete', async () => {
            list([mine], 'read', {path: [{...folder('m1', 'Mirror'), mirror_of: 's1'}]});
            const admin = TestHelper.getUserMock({id: 'me', username: 'me', roles: 'system_user system_admin'});
            renderWithContext(
                <Route
                    path='/:team/files/:channelName?/:folderId?'
                    component={FileExplorer}
                />,
                {
                    entities: {
                        ...storeState.entities,
                        users: {currentUserId: 'me', profiles: {me: admin}},
                        roles: {roles: {system_admin: TestHelper.getRoleMock({name: 'system_admin', permissions: ['manage_channel_roles']})}},
                    },
                },
                {history: createMemoryHistory({initialEntries: ['/team/files/town/m1']})},
            );
            fireEvent.click(await screen.findByRole('gridcell', {name: 'a.txt'}));
            expect(button('New folder')).toBeDisabled();
            expect(button('Delete')).toBeDisabled();
        });
    });

    describe('tree drag and drop with folder rules', () => {
        const mine = fileItem('i1', fileInfo('f1', 'a.txt', 10));
        const docs = folder('d1', 'Docs');
        const mirror = {...folder('m1', 'Mirror'), mirror_of: 's1'};
        const locked = {...folder('r1', 'Locked'), read_only: true};
        const dataTransfer = (types: string[], files: File[] = []) => ({types, files, items: [], effectAllowed: '', dropEffect: '', setData: jest.fn()});

        // jsdom's DragEvent drops ctrlKey from the init, so set it on the event itself.
        const ctrlDrop = (el: HTMLElement, dt: unknown) => {
            const event = createEvent.drop(el, {dataTransfer: dt});
            Object.defineProperty(event, 'ctrlKey', {value: true});
            fireEvent(el, event);
        };
        const row = (name: string) => screen.getByRole('link', {name}).closest('.ExplorerTree__row') as HTMLElement;

        // Tree lists the root's folders; the open folder is a mirror holding one file.
        const open = async () => {
            jest.spyOn(Client4, 'getDriveFolder').mockImplementation(async (_c, parentId = '') => (
                parentId ? {items: [mine], path: [mirror], access: 'read', task_files: []} : {items: [docs, mirror, locked], path: [], access: '', task_files: []}
            ));
            renderAt('/team/files/town/m1');
            await screen.findByRole('gridcell', {name: 'a.txt'});
            await screen.findByRole('link', {name: 'Locked'});
        };

        test('OS files dropped on a mirror or read-only tree folder are not uploaded', async () => {
            await open();
            for (const name of ['Mirror', 'Locked']) {
                fireEvent.drop(row(name), {dataTransfer: dataTransfer(['Files'], [new File(['x'], 'x.txt')])});
            }
            await act(async () => {
                await Promise.resolve();
            });
            expect(uploadFile).not.toHaveBeenCalled();
        });

        test('items dragged out of a mirror are not moved, but can be copied', async () => {
            const move = jest.spyOn(Client4, 'moveDriveItems').mockResolvedValue({status: 'OK'});
            const copy = jest.spyOn(Client4, 'copyDriveItems').mockResolvedValue({status: 'OK'});
            await open();
            const cell = screen.getByRole('gridcell', {name: 'a.txt'});
            const drag = () => {
                const dt = dataTransfer(['application/x-mattermost-drive']);
                fireEvent.dragStart(cell, {dataTransfer: dt});
                return dt;
            };
            fireEvent.drop(row('Docs'), {dataTransfer: drag()});
            expect(move).not.toHaveBeenCalled();

            ctrlDrop(row('Docs'), drag());
            await waitFor(() => expect(copy).toHaveBeenCalledWith('c1', ['i1'], [], 'c1', 'd1'));
            expect(move).not.toHaveBeenCalled();
        });

        test('items cannot be dropped on a mirror or read-only tree folder', async () => {
            jest.spyOn(Client4, 'getDriveFolder').mockImplementation(async (_c, parentId = '') => (
                parentId ? {items: [], path: [docs], access: '', task_files: []} : {items: [docs, mirror, locked, mine], path: [], access: '', task_files: []}
            ));
            const move = jest.spyOn(Client4, 'moveDriveItems').mockResolvedValue({status: 'OK'});
            const copy = jest.spyOn(Client4, 'copyDriveItems').mockResolvedValue({status: 'OK'});
            renderAt('/team/files/town');
            const cell = await screen.findByRole('gridcell', {name: 'a.txt'});
            await screen.findByRole('link', {name: 'Locked'});
            for (const name of ['Mirror', 'Locked']) {
                const dt = dataTransfer(['application/x-mattermost-drive']);
                fireEvent.dragStart(cell, {dataTransfer: dt});
                fireEvent.drop(row(name), {dataTransfer: dt});
                ctrlDrop(row(name), dt);
            }
            expect(move).not.toHaveBeenCalled();
            expect(copy).not.toHaveBeenCalled();
        });
    });

    describe('file operations', () => {
        const mine = fileItem('i1', fileInfo('f1', 'a.txt', 10));
        const theirs = {...fileItem('i2', fileInfo('f2', 'b.txt', 10)), creator_id: 'u2'};
        const lastModal = () => (openModal as jest.Mock).mock.calls.at(-1)[0];

        beforeEach(() => {
            jest.spyOn(Client4, 'getDriveFolder').mockImplementation(async (_c, parentId = '') => (
                parentId ? {items: [], path: [folder('d1', 'Docs')], access: '', task_files: []} : {items: [folder('d1', 'Docs'), mine, theirs], path: [], access: '', task_files: []}
            ));
        });

        test('Ctrl+X then Ctrl+V in another folder moves the item', async () => {
            const move = jest.spyOn(Client4, 'moveDriveItems').mockResolvedValue({status: 'OK'});
            const first = renderAt('/team/files/town');
            const cell = await screen.findByRole('gridcell', {name: 'a.txt'});
            fireEvent.click(cell);
            fireEvent.keyDown(cell, {key: 'x', ctrlKey: true});
            first.unmount();

            // useHistory is mocked in unit tests, so open the other folder directly.
            renderAt('/team/files/town/d1');
            await screen.findByText('This folder is empty. Drop files here or use Upload.');
            fireEvent.keyDown(screen.getByRole('main'), {key: 'v', ctrlKey: true});

            await waitFor(() => expect(move).toHaveBeenCalledWith('c1', ['i1'], 'c1', 'd1'));
        });

        test('opening a folder moves keyboard focus to its first item, or to the empty list', async () => {
            const first = renderAt('/team/files/town');
            await waitFor(() => expect(screen.getByRole('gridcell', {name: 'Chat attachments'})).toHaveFocus());
            first.unmount();

            // useHistory is mocked in unit tests, so open the folder directly.
            renderAt('/team/files/town/d1');
            await screen.findByText('This folder is empty. Drop files here or use Upload.');
            await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
        });

        test('a chat attachment copied with Ctrl+C is pasted as a file id', async () => {
            jest.spyOn(Client4, 'getDriveChatFiles').mockResolvedValue([fileInfo('f9', 'chat.png', 10)]);
            const copy = jest.spyOn(Client4, 'copyDriveItems').mockResolvedValue({status: 'OK'});
            const first = renderAt('/team/files/town/chat');
            const cell = await screen.findByRole('gridcell', {name: 'chat.png'});
            fireEvent.click(cell);
            fireEvent.keyDown(cell, {key: 'c', ctrlKey: true});
            first.unmount();

            renderAt('/team/files/town');
            const docs = await screen.findByRole('gridcell', {name: 'Docs'});
            fireEvent.keyDown(docs, {key: 'v', ctrlKey: true});

            await waitFor(() => expect(copy).toHaveBeenCalledWith('c1', [], ['f9'], 'c1', ''));
        });

        test('Delete moves to the Recycle Bin and the toast can undo it', async () => {
            const del = jest.spyOn(Client4, 'deleteDriveItems').mockResolvedValue({status: 'OK'});
            const restore = jest.spyOn(Client4, 'restoreDriveItems').mockResolvedValue({status: 'OK'});
            renderAt('/team/files/town');
            const cell = await screen.findByRole('gridcell', {name: 'a.txt'});
            fireEvent.click(cell);
            fireEvent.keyDown(cell, {key: 'Delete'});

            await waitFor(() => expect(del).toHaveBeenCalledWith('c1', ['i1'], false));
            await waitFor(() => expect(lastModal().dialogProps.content.message).toBe('Moved 1 item to the Recycle Bin'));

            // InfoToast lays its first column out for an icon; without one the message wraps word by word.
            expect(React.isValidElement(lastModal().dialogProps.content.icon)).toBe(true);
            await act(async () => lastModal().dialogProps.content.undo());
            expect(restore).toHaveBeenCalledWith('c1', ['i1']);
        });

        test('Shift+Delete deletes permanently only after confirming', async () => {
            const del = jest.spyOn(Client4, 'deleteDriveItems').mockResolvedValue({status: 'OK'});
            renderAt('/team/files/town');
            const cell = await screen.findByRole('gridcell', {name: 'a.txt'});
            fireEvent.click(cell);
            fireEvent.keyDown(cell, {key: 'Delete', shiftKey: true});

            expect(del).not.toHaveBeenCalled();
            await act(async () => lastModal().dialogProps.onConfirm());
            expect(del).toHaveBeenCalledWith('c1', ['i1'], true);
        });

        test('a server error is shown as a toast', async () => {
            jest.spyOn(Client4, 'deleteDriveItems').mockRejectedValue(new Error('nope from server'));
            renderAt('/team/files/town');
            const cell = await screen.findByRole('gridcell', {name: 'a.txt'});
            fireEvent.click(cell);
            fireEvent.keyDown(cell, {key: 'Delete'});
            await waitFor(() => expect(lastModal().dialogProps.content.message).toBe('nope from server'));
            expect(React.isValidElement(lastModal().dialogProps.content.icon)).toBe(true);
        });

        test('context menu Rename is only enabled for items I may change', async () => {
            renderAt('/team/files/town');
            fireEvent.contextMenu(await screen.findByRole('gridcell', {name: 'b.txt'}));
            expect(screen.getByRole('menuitem', {name: 'Rename'})).toBeDisabled();

            fireEvent.keyDown(screen.getByRole('menu'), {key: 'Escape'});
            fireEvent.contextMenu(screen.getByRole('gridcell', {name: 'a.txt'}));
            expect(screen.getByRole('menuitem', {name: 'Rename'})).toBeEnabled();
        });

        test('context menu Rename is disabled for a chat attachment', async () => {
            jest.spyOn(Client4, 'getDriveChatFiles').mockResolvedValue([fileInfo('f9', 'chat.png', 10)]);
            renderAt('/team/files/town/chat');
            fireEvent.contextMenu(await screen.findByRole('gridcell', {name: 'chat.png'}));
            expect(screen.getByRole('menuitem', {name: 'Rename'})).toBeDisabled();
            expect(screen.getByRole('menuitem', {name: 'Copy'})).toBeEnabled();
        });

        test('F2 then Enter renames the item', async () => {
            const rename = jest.spyOn(Client4, 'renameDriveItem').mockResolvedValue(mine);
            renderAt('/team/files/town');
            const cell = await screen.findByRole('gridcell', {name: 'a.txt'});
            fireEvent.click(cell);
            fireEvent.keyDown(cell, {key: 'F2'});

            const input = screen.getByRole('textbox', {name: 'Name'});
            fireEvent.change(input, {target: {value: 'new.txt'}});
            fireEvent.keyDown(input, {key: 'Enter'});

            await waitFor(() => expect(rename).toHaveBeenCalledWith('c1', 'i1', 'new.txt'));

            // Keyboard focus returns to the item, so the next shortcut still works.
            expect(input).not.toBeInTheDocument();
            expect(cell).toHaveFocus();
        });

        const dataTransfer = (files: File[] = []) => {
            const data: Record<string, string> = {};
            return {
                get types() {
                    return [...Object.keys(data), ...(files.length ? ['Files'] : [])];
                },
                files,
                items: files.map((f) => ({kind: 'file', getAsFile: () => f})),
                setData: (k: string, v: string) => {
                    data[k] = v;
                },
                getData: (k: string) => data[k],
                dropEffect: 'none',
                effectAllowed: 'all',
            };
        };

        test('dragging an item onto a folder moves it there', async () => {
            const move = jest.spyOn(Client4, 'moveDriveItems').mockResolvedValue({status: 'OK'});
            renderAt('/team/files/town');
            const cell = await screen.findByRole('gridcell', {name: 'a.txt'});
            const docs = screen.getByRole('gridcell', {name: 'Docs'});
            const dt = dataTransfer();

            fireEvent.dragStart(cell, {dataTransfer: dt});
            fireEvent.dragOver(docs, {dataTransfer: dt});
            fireEvent.drop(docs, {dataTransfer: dt});

            await waitFor(() => expect(move).toHaveBeenCalledWith('c1', ['i1'], 'c1', 'd1'));
        });

        test('dropping files from the computer on a folder uploads them there', async () => {
            (uploadFile as jest.Mock).mockImplementation(({file, onSuccess}) => () => {
                Promise.resolve().then(() => onSuccess({file_infos: [{id: `f-${file.name}`}]}));
                return {abort: jest.fn()};
            });
            const add = jest.spyOn(Client4, 'addDriveFile').mockResolvedValue({} as DriveItem);
            renderAt('/team/files/town');
            const docs = await screen.findByRole('gridcell', {name: 'Docs'});
            const dt = dataTransfer([new File(['x'], 'new.png')]);

            fireEvent.dragOver(docs, {dataTransfer: dt});
            expect(screen.getByText('Drop to upload to Town › Docs')).toBeInTheDocument();
            fireEvent.drop(docs, {dataTransfer: dt});

            await waitFor(() => expect(add).toHaveBeenCalledWith('c1', 'd1', 'f-new.png'));
            expect(await screen.findByRole('region', {name: 'Uploads'})).toHaveTextContent('new.png');
        });

        test('Ctrl+A selects everything and Escape clears it', async () => {
            renderAt('/team/files/town');
            const cell = await screen.findByRole('gridcell', {name: 'a.txt'});
            fireEvent.keyDown(cell, {key: 'a', ctrlKey: true});
            await waitFor(() => expect(screen.getAllByRole('gridcell', {selected: true})).toHaveLength(4));
            fireEvent.keyDown(cell, {key: 'Escape'});
            await waitFor(() => expect(screen.queryAllByRole('gridcell', {selected: true})).toHaveLength(0));
        });
    });
});

describe('FileExplorer with a team template', () => {
    const files = channel('c9', 'dosyalar-x', 'Dosyalar', 'P');
    const state = {
        entities: {
            ...storeState.entities,
            teams: {currentTeamId: 'team1', teams: {team1: {...team, files_channel_id: 'c9'}}},
            channels: {
                ...storeState.entities.channels,
                channels: {...storeState.entities.channels.channels, c9: files},
                channelsInTeam: {...storeState.entities.channels.channelsInTeam, team1: new Set(['c1', 'c2', 'c3', 'c5', 'c9'])},
                myMembers: {...storeState.entities.channels.myMembers, c9: TestHelper.getChannelMembershipMock({channel_id: 'c9', user_id: 'me'})},
            },
        },
    };
    const layout = {
        channel_id: 'c9',
        production_channel_ids: ['c1'],
        is_admin: false,
        folders: [
            {id: 'f1', name: '01_DOCTRINE', description: 'Herkes okur, yalnızca adminler yazar.', access: 'read' as const},
            {name: '02_PRODUCTION', kind: 'production' as const},
            {name: '07_CHANNELS', kind: 'channels' as const},
        ],
    };
    const render = (path: string) => renderWithContext(
        <Route
            path='/:team/files/:channelName?/:folderId?'
            component={FileExplorer}
        />,
        state,
        {history: createMemoryHistory({initialEntries: [path]})},
    );

    beforeEach(() => {
        jest.restoreAllMocks();
        jest.spyOn(Client4, 'getTeamFilesLayout').mockResolvedValue(layout);
    });

    test('the root lists the template folders instead of the channels', async () => {
        render('/team/files');
        await waitFor(() => expect(cellNames()).toEqual(['01_DOCTRINE', '02_PRODUCTION', '07_CHANNELS']));
    });

    test('a Dropbox template folder appears at the root and opens the Dropbox page', async () => {
        jest.mocked(Client4.getTeamFilesLayout).mockResolvedValue({
            ...layout,
            folders: [...layout.folders, {name: 'DROPBOX', kind: 'dropbox'}],
        });
        render('/team/files');
        fireEvent.doubleClick(await screen.findByRole('gridcell', {name: 'DROPBOX'}));
        expect((global as unknown as {historyMock: {push: jest.Mock}}).historyMock.push).toHaveBeenCalledWith('/team/files/~dropbox');
    });

    test('the Dropbox route passes a nested Unicode folder path to the listing', async () => {
        jest.mocked(Client4.getTeamFilesLayout).mockResolvedValue({
            ...layout,
            folders: [...layout.folders, {name: 'DROPBOX', kind: 'dropbox'}],
        });
        const list = jest.spyOn(Client4, 'listDropbox').mockResolvedValue({entries: [], path: 'Şirket/Çekim %2F'});
        render('/team/files/~dropbox/%C5%9Eirket%2F%C3%87ekim%20~p2F');
        await waitFor(() => expect(list).toHaveBeenCalledWith('team1', 'Şirket/Çekim %2F'));
    });

    test('the production page lists the episode channels', async () => {
        render('/team/files/~production');
        await waitFor(() => expect(cellNames()).toEqual(['Town']));
    });

    test('the channels page lists every channel but the files channel', async () => {
        render('/team/files/~channels');
        await waitFor(() => expect(cellNames()).toEqual(['Alpha secret', 'Town']));
    });

    test('a template folder shows its description and sits right under Files', async () => {
        jest.spyOn(Client4, 'getDriveFolder').mockResolvedValue({items: [], path: [{...folder('f1', '01_DOCTRINE'), channel_id: 'c9'}], access: 'read', task_files: []});
        render('/team/files/dosyalar-x/f1');
        expect(await screen.findByText('Herkes okur, yalnızca adminler yazar.')).toBeInTheDocument();
        expect(screen.queryByText('Dosyalar', {selector: '.ExplorerAddressBar *'})).not.toBeInTheDocument();
    });
});
