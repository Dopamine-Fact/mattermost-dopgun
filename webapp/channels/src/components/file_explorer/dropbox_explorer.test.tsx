// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {DropboxListing} from '@mattermost/types/drive';
import type {FileInfo} from '@mattermost/types/files';

import {Client4} from 'mattermost-redux/client';

import {openModal} from 'actions/views/modals';

import {fireEvent, renderWithContext, screen, waitFor, within} from 'tests/react_testing_utils';
import {ModalIdentifiers} from 'utils/constants';

import DropboxExplorer from './dropbox_explorer';

jest.mock('actions/views/modals', () => ({
    openModal: jest.fn(() => ({type: 'MOCK_OPEN_MODAL'})),
}));

const listing: DropboxListing = {
    path: 'Project',
    entries: [
        {name: 'Shots', path: 'Project/Shots', is_folder: true, size: 0, modified_at: 0},
        {name: 'movie.mov', path: 'Project/movie.mov', is_folder: false, size: 2048, modified_at: 1767225600000},
    ],
};
const urlFor = (page: string, path?: string) => ['/team/files', page, path].filter(Boolean).join('/');
const renderDropbox = () => renderWithContext(
    <DropboxExplorer
        teamId='team1'
        path='Project'
        urlFor={urlFor}
        top={{name: 'DROPBOX', kind: 'dropbox'}}
    />,
);

describe('DropboxExplorer', () => {
    beforeEach(() => {
        jest.spyOn(Client4, 'listDropbox').mockResolvedValue(listing);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.mocked(openModal).mockClear();
    });

    it('opens folders by path and files in the in-app preview, never in a new tab', async () => {
        const info = {id: 'file1', name: 'movie.mov', extension: 'mov', channel_id: 'files1'} as FileInfo;
        const copy = jest.spyOn(Client4, 'importDropboxFile').mockResolvedValue({id: '', path: 'Project/movie.mov', size: 2048, copied: 2048, done: true, drive_path: '05_PROJECTS/Project', file_info: info});
        const open = jest.spyOn(window, 'open');
        renderDropbox();
        expect(Client4.listDropbox).toHaveBeenCalledWith('team1', 'Project');

        fireEvent.doubleClick(await screen.findByRole('gridcell', {name: 'Shots'}));
        expect((global as unknown as {historyMock: {push: jest.Mock}}).historyMock.push).toHaveBeenCalledWith('/team/files/~dropbox/Project/Shots');

        fireEvent.doubleClick(screen.getByRole('gridcell', {name: 'movie.mov'}));
        expect(copy).toHaveBeenCalledWith('team1', 'Project/movie.mov');
        await waitFor(() => expect(openModal).toHaveBeenCalledWith(expect.objectContaining({
            modalId: ModalIdentifiers.FILE_PREVIEW_MODAL,
            dialogProps: expect.objectContaining({fileInfos: [info], startIndex: 0}),
        })));
        expect(open).not.toHaveBeenCalled();
        expect(screen.getByText('A copy is in Files: 05_PROJECTS/Project')).toBeInTheDocument();
        expect(screen.queryByText(/Couldn't reach Dropbox/)).not.toBeInTheDocument();
    });

    it('opens the last saved copy with a notice when Dropbox cannot be reached', async () => {
        const info = {id: 'file1', name: 'movie.mov', extension: 'mov', channel_id: 'files1'} as FileInfo;
        jest.spyOn(Client4, 'importDropboxFile').mockResolvedValue({id: '', path: 'Project/movie.mov', size: 2048, copied: 2048, done: true, drive_path: '05_PROJECTS/Project', file_info: info, stale: true});
        renderDropbox();

        fireEvent.doubleClick(await screen.findByRole('gridcell', {name: 'movie.mov'}));
        await waitFor(() => expect(openModal).toHaveBeenCalledWith(expect.objectContaining({
            dialogProps: expect.objectContaining({fileInfos: [info]}),
        })));
        expect(screen.getByText("Couldn't reach Dropbox; the last saved copy of this file was opened and may be out of date.")).toBeInTheDocument();
    });

    it('downloads after the copy finishes, showing its progress', async () => {
        const info = {id: 'file1', name: 'movie.mov', extension: 'mov', channel_id: 'files1'} as FileInfo;
        jest.spyOn(Client4, 'importDropboxFile').mockResolvedValue({id: 'copy1', path: 'Project/movie.mov', size: 2048, copied: 1024, done: false, drive_path: '05_PROJECTS/Project'});
        const poll = jest.spyOn(Client4, 'getDropboxImport').mockResolvedValue({id: 'copy1', path: 'Project/movie.mov', size: 2048, copied: 2048, done: true, drive_path: '05_PROJECTS/Project', file_info: info});
        const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
            expect(this.download).toBe('movie.mov');
            expect(this.href).toContain('/api/v4/files/file1?download=1');
        });
        const open = jest.spyOn(window, 'open');
        renderDropbox();

        fireEvent.contextMenu(await screen.findByRole('gridcell', {name: 'movie.mov'}));
        fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', {name: 'Download'}));
        expect(await screen.findByText('Preparing movie.mov… 50%')).toBeInTheDocument();
        await waitFor(() => expect(click).toHaveBeenCalledTimes(1), {timeout: 3000});
        expect(poll).toHaveBeenCalledWith('team1', 'copy1');
        expect(open).not.toHaveBeenCalled();
        expect(openModal).not.toHaveBeenCalled();
    });

    it('shows why a file could not be copied', async () => {
        jest.spyOn(Client4, 'importDropboxFile').mockRejectedValue(new Error('No room in Files'));
        renderDropbox();
        fireEvent.doubleClick(await screen.findByRole('gridcell', {name: 'movie.mov'}));
        expect(await screen.findByRole('alert')).toHaveTextContent('No room in Files');
        expect(openModal).not.toHaveBeenCalled();
    });

    it('shows Dropbox thumbnails for images and videos only', async () => {
        jest.mocked(Client4.listDropbox).mockResolvedValue({path: 'Project',
            entries: [
                ...listing.entries,
                {name: 'still.png', path: 'Project/still.png', is_folder: false, size: 10, modified_at: 0},
                {name: 'notes.txt', path: 'Project/notes.txt', is_folder: false, size: 10, modified_at: 0},
            ]});
        const {container} = renderDropbox();
        await screen.findByRole('gridcell', {name: 'still.png'});
        const thumbs = [...container.querySelectorAll<HTMLImageElement>('img.ExplorerItems__thumb')].map((img) => img.getAttribute('src'));
        expect(thumbs).toEqual([
            Client4.getDropboxThumbnailUrl('team1', 'Project/movie.mov'),
            Client4.getDropboxThumbnailUrl('team1', 'Project/still.png'),
        ]);
        expect(thumbs[0]).toContain('/teams/team1/dropbox/thumbnail?path=Project%2Fmovie.mov&size=w256h256');

        fireEvent.error(container.querySelector('img.ExplorerItems__thumb')!);
        expect(container.querySelectorAll('img.ExplorerItems__thumb')).toHaveLength(1);
    });

    it('shows a disconnected folder without write actions', async () => {
        jest.mocked(Client4.listDropbox).mockRejectedValue({server_error_id: 'app.dropbox.not_connected.app_error'});
        renderDropbox();
        expect(await screen.findByText('Dropbox is not connected')).toBeInTheDocument();
        expect(screen.queryByRole('button', {name: 'Upload files'})).not.toBeInTheDocument();
    });

    it('renames and deletes a selected file through the Dropbox context menu', async () => {
        const rename = jest.spyOn(Client4, 'renameDropboxItem').mockResolvedValue({...listing.entries[1], path: 'Project/edited.mov', name: 'edited.mov'});
        const remove = jest.spyOn(Client4, 'deleteDropboxItems').mockResolvedValue({status: 'OK'});
        renderDropbox();

        fireEvent.contextMenu(await screen.findByRole('gridcell', {name: 'movie.mov'}));
        const menu = within(screen.getByRole('menu'));
        expect(menu.queryByRole('menuitem', {name: /cut|copy|share/i})).not.toBeInTheDocument();
        fireEvent.click(menu.getByRole('menuitem', {name: 'Rename'}));
        const name = screen.getByRole('textbox', {name: 'Name'});
        fireEvent.change(name, {target: {value: 'edited.mov'}});
        fireEvent.keyDown(name, {key: 'Enter'});
        await waitFor(() => expect(rename).toHaveBeenCalledWith('team1', 'Project/movie.mov', 'edited.mov'));

        fireEvent.contextMenu(screen.getByRole('gridcell', {name: 'movie.mov'}));
        fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', {name: 'Delete'}));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', {name: 'Delete'}));
        await waitFor(() => expect(remove).toHaveBeenCalledWith('team1', ['Project/movie.mov']));
    });
});
