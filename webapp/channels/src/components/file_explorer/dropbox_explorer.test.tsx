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
        let resolveLink: (value: {link: string}) => void;
        const getLink = jest.spyOn(Client4, 'getDropboxLink').mockImplementation(() => new Promise((resolve) => {
            resolveLink = resolve;
        }));
        const tab = {opener: window, location: {href: ''}, close: jest.fn()};
        const open = jest.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
        renderDropbox();
        expect(Client4.listDropbox).toHaveBeenCalledWith('team1', 'Project');

        fireEvent.doubleClick(await screen.findByRole('gridcell', {name: 'Shots'}));
        expect((global as unknown as {historyMock: {push: jest.Mock}}).historyMock.push).toHaveBeenCalledWith('/team/files/~dropbox/Project/Shots');

        fireEvent.doubleClick(screen.getByRole('gridcell', {name: 'movie.mov'}));
        expect(getLink).toHaveBeenCalledWith('team1', 'Project/movie.mov');
        expect(open).toHaveBeenCalledWith('about:blank', '_blank');
        expect(tab.opener).toBeNull();
        expect(tab.location.href).toBe('');
        resolveLink!({link: 'https://dropbox.example/movie'});
        await waitFor(() => expect(tab.location.href).toBe('https://dropbox.example/movie'));
    });

    it('closes the opened tab if the temporary link lookup fails', async () => {
        jest.spyOn(Client4, 'getDropboxLink').mockRejectedValue(new Error('Link expired'));
        const close = jest.fn();
        jest.spyOn(window, 'open').mockReturnValue({opener: window, close} as unknown as Window);
        renderDropbox();
        fireEvent.doubleClick(await screen.findByRole('gridcell', {name: 'movie.mov'}));
        expect(await screen.findByRole('alert')).toHaveTextContent('Link expired');
        expect(close).toHaveBeenCalledTimes(1);
    });

    it('offers a link when the browser blocks the new tab', async () => {
        jest.spyOn(Client4, 'getDropboxLink').mockResolvedValue({link: 'https://dropbox.example/movie'});
        jest.spyOn(window, 'open').mockReturnValue(null);
        renderDropbox();
        fireEvent.doubleClick(await screen.findByRole('gridcell', {name: 'movie.mov'}));
        const open = await screen.findByRole('link', {name: 'Open'});
        expect(open).toHaveAttribute('href', 'https://dropbox.example/movie');
        expect(open).toHaveAttribute('rel', 'noopener noreferrer');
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
