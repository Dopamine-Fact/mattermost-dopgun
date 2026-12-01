// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import type {DropboxListing} from '@mattermost/types/drive';

import {Client4} from 'mattermost-redux/client';

import {fireEvent, renderWithContext, screen, waitFor, within} from 'tests/react_testing_utils';

import DropboxExplorer from './dropbox_explorer';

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

    afterEach(() => jest.restoreAllMocks());

    it('opens folders and files with their relative paths', async () => {
        const getLink = jest.spyOn(Client4, 'getDropboxLink').mockResolvedValue({link: 'https://dropbox.example/movie'});
        const open = jest.spyOn(window, 'open').mockReturnValue(null);
        renderDropbox();
        expect(Client4.listDropbox).toHaveBeenCalledWith('team1', 'Project');

        fireEvent.doubleClick(await screen.findByRole('gridcell', {name: 'Shots'}));
        expect((global as unknown as {historyMock: {push: jest.Mock}}).historyMock.push).toHaveBeenCalledWith('/team/files/~dropbox/Project/Shots');

        fireEvent.doubleClick(screen.getByRole('gridcell', {name: 'movie.mov'}));
        expect(getLink).toHaveBeenCalledWith('team1', 'Project/movie.mov');
        await waitFor(() => expect(open).toHaveBeenCalledWith('https://dropbox.example/movie', '_blank', 'noopener'));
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
