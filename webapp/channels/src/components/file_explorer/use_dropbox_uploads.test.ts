// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {Client4} from 'mattermost-redux/client';

import {act, renderHookWithContext} from 'tests/react_testing_utils';

import {useDropboxUploads} from './use_dropbox_uploads';

describe('useDropboxUploads', () => {
    const file = (size: number) => new File([new Uint8Array(size)], 'movie.mov');
    const fixture = {name: 'movie.mov', path: 'Project/movie.mov', is_folder: false, size: 20 << 20, modified_at: 0};

    beforeEach(() => {
        jest.spyOn(Client4, 'startDropboxUpload').mockResolvedValue({upload_id: 'upload'});
        jest.spyOn(Client4, 'appendDropboxUpload').mockResolvedValue({status: 'OK'});
        jest.spyOn(Client4, 'finishDropboxUpload').mockResolvedValue(fixture);
    });

    afterEach(() => jest.restoreAllMocks());

    it('sends a 20 MB file in three sequential chunks', async () => {
        const onComplete = jest.fn();
        const {result} = renderHookWithContext(() => useDropboxUploads('team1', onComplete));
        await act(async () => {
            await result.current.enqueue([{file: file(20 << 20), relPath: 'movie.mov'}], 'Project');
        });

        expect(Client4.startDropboxUpload).toHaveBeenCalledWith('team1', 'Project', 'movie.mov', 20 << 20);
        expect(jest.mocked(Client4.appendDropboxUpload).mock.calls.map(([teamId, id, offset, chunk]) => [teamId, id, offset, chunk.size])).toEqual([
            ['team1', 'upload', 0, 8388608],
            ['team1', 'upload', 8388608, 8388608],
            ['team1', 'upload', 16777216, 4194304],
        ]);
        expect(Client4.finishDropboxUpload).toHaveBeenCalledWith('team1', 'upload');
        expect(result.current.uploads[0]).toMatchObject({status: 'done', percent: 100});
        expect(onComplete).toHaveBeenCalledTimes(1);
    });

    it('retries a failed chunk at the same offset', async () => {
        jest.mocked(Client4.appendDropboxUpload).mockRejectedValueOnce(new Error('Upload failed'));
        const {result} = renderHookWithContext(() => useDropboxUploads('team1'));
        await act(async () => {
            await result.current.enqueue([{file: file(1), relPath: 'movie.mov'}], '');
        });

        expect(jest.mocked(Client4.appendDropboxUpload).mock.calls.map(([, , offset]) => offset)).toEqual([0, 0]);
        expect(Client4.finishDropboxUpload).toHaveBeenCalledTimes(1);
        expect(result.current.uploads[0].status).toBe('done');
    });

    it('marks the file failed after four attempts and does not finish it', async () => {
        jest.mocked(Client4.appendDropboxUpload).mockRejectedValue(new Error('Upload failed'));
        const {result} = renderHookWithContext(() => useDropboxUploads('team1'));
        await act(async () => {
            await result.current.enqueue([{file: file(1), relPath: 'movie.mov'}], '');
        });

        expect(Client4.appendDropboxUpload).toHaveBeenCalledTimes(4);
        expect(Client4.finishDropboxUpload).not.toHaveBeenCalled();
        expect(result.current.uploads[0]).toMatchObject({status: 'error', error: 'Upload failed'});
    });

    it('creates each uploaded folder once and uses its returned Dropbox path', async () => {
        const create = jest.spyOn(Client4, 'createDropboxFolder').
            mockResolvedValueOnce({name: 'A (1)', path: 'Project/A (1)', is_folder: true, size: 0, modified_at: 0}).
            mockResolvedValueOnce({name: 'B', path: 'Project/A (1)/B', is_folder: true, size: 0, modified_at: 0});
        const {result} = renderHookWithContext(() => useDropboxUploads('team1'));
        await act(async () => {
            await result.current.enqueue([
                {file: file(1), relPath: 'A/B/movie.mov'},
                {file: file(2), relPath: 'A/B/movie2.mov'},
            ], 'Project');
        });

        expect(create.mock.calls).toEqual([['team1', 'Project', 'A'], ['team1', 'Project/A (1)', 'B']]);
        expect(jest.mocked(Client4.startDropboxUpload).mock.calls.map(([, path]) => path)).toEqual(['Project/A (1)/B', 'Project/A (1)/B']);
    });

    it('does not finish a cancelled file', async () => {
        let completeChunk = () => {};
        jest.mocked(Client4.appendDropboxUpload).mockImplementation(() => new Promise((resolve) => {
            completeChunk = () => resolve({status: 'OK'});
        }));
        const {result} = renderHookWithContext(() => useDropboxUploads('team1'));
        let upload: Promise<void>;
        await act(async () => {
            upload = result.current.enqueue([{file: file(1), relPath: 'movie.mov'}], '');
        });
        expect(Client4.appendDropboxUpload).toHaveBeenCalledTimes(1);
        act(() => result.current.cancel(result.current.uploads[0].id));
        await act(async () => {
            completeChunk();
            await upload;
        });

        expect(result.current.uploads[0].status).toBe('cancelled');
        expect(Client4.finishDropboxUpload).not.toHaveBeenCalled();
    });
});
