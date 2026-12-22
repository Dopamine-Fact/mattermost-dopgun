// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {act, fireEvent, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';

import type {FileInfo} from '@mattermost/types/files';

import {renderWithContext} from 'tests/react_testing_utils';

import {ArchiveFileError, ArchiveTooLargeError, buildFileArchive} from './file_archive';
import MediaGallery from './media_gallery';

jest.mock('./file_archive', () => ({
    ...jest.requireActual('./file_archive'),
    buildFileArchive: jest.fn(),
}));

const mockBuildFileArchive = buildFileArchive as jest.MockedFunction<typeof buildFileArchive>;

function fileInfo(overrides: Partial<FileInfo>): FileInfo {
    return {
        id: 'file1',
        user_id: 'u1',
        channel_id: 'c1',
        create_at: 0,
        update_at: 0,
        delete_at: 0,
        name: 'image.png',
        extension: 'png',
        size: 1024,
        mime_type: 'image/png',
        width: 800,
        height: 600,
        has_preview_image: true,
        clientId: '',
        ...overrides,
    };
}

describe('MediaGallery', () => {
    const baseState = {
        entities: {
            general: {
                config: {EnablePublicLink: 'true'},
            },
        },
    };

    it('renders nothing when there are no image or video files', () => {
        const onClick = jest.fn();
        const {container} = renderWithContext(
            <MediaGallery
                fileInfos={[fileInfo({extension: 'pdf', mime_type: 'application/pdf'})]}
                postId='p1'
                onItemClick={onClick}
            />,
            baseState,
        );
        expect(container.firstChild).toBeNull();
    });

    it('renders an image tile and forwards the original fileInfos index on click', async () => {
        const onClick = jest.fn();
        const files = [
            fileInfo({id: 'a', extension: 'pdf', mime_type: 'application/pdf'}),
            fileInfo({id: 'b', name: 'pic.png'}),
        ];

        renderWithContext(
            <MediaGallery
                fileInfos={files}
                postId='p1'
                onItemClick={onClick}
            />,
            baseState,
        );

        const tile = await screen.findByTestId('media-gallery-tile');
        const image = tile.querySelector('img');
        await userEvent.click(image!);

        expect(onClick).toHaveBeenCalledWith(1);
    });

    it('spaces out visible previews across posts and skips tiles scrolled away or unmounted', () => {
        jest.useFakeTimers();
        const originalObserver = window.IntersectionObserver;
        const visibility = new Map<Element, (visible: boolean) => void>();
        window.IntersectionObserver = jest.fn((callback) => ({
            observe: (tile: Element) => visibility.set(tile, (isIntersecting) => callback([{isIntersecting}])),
            disconnect: jest.fn(),
        })) as unknown as typeof IntersectionObserver;

        try {
            const gallery = (id: string) => (
                <MediaGallery
                    fileInfos={['a', 'b'].map((name) => fileInfo({id: id + name, name: id + name + '.png'}))}
                    postId={id}
                    onItemClick={jest.fn()}
                />
            );
            const first = renderWithContext(gallery('first'), baseState);
            const second = renderWithContext(gallery('second'), baseState);
            const [a, b, c, d] = screen.getAllByTestId('media-gallery-tile');
            expect(screen.queryAllByRole('img')).toHaveLength(0);

            act(() => {
                visibility.get(a)!(true);
                visibility.get(b)!(true);
                visibility.get(c)!(true);
                visibility.get(d)!(true);
            });
            expect(screen.getByRole('img')).toHaveAttribute('src', expect.stringContaining('/firsta/preview'));

            first.unmount();
            act(() => {
                visibility.get(c)!(false);
                jest.advanceTimersByTime(150);
            });
            expect(screen.getByRole('img')).toHaveAttribute('src', expect.stringContaining('/secondb/preview'));

            act(() => {
                visibility.get(c)!(true);
                jest.advanceTimersByTime(150);
            });
            expect(screen.getAllByRole('img')).toHaveLength(2);
            second.unmount();
        } finally {
            window.IntersectionObserver = originalObserver;
            jest.runOnlyPendingTimers();
            jest.useRealTimers();
        }
    });

    it('staggers failed gallery previews and stops after one retry per image', () => {
        jest.useFakeTimers();
        try {
            renderWithContext(
                <MediaGallery
                    fileInfos={[fileInfo({id: 'a'}), fileInfo({id: 'b'})]}
                    postId='p1'
                    onItemClick={jest.fn()}
                />,
                baseState,
            );

            const [a, b] = screen.getAllByRole('img') as HTMLImageElement[];
            const retryA = jest.spyOn(a, 'src', 'set');
            const retryB = jest.spyOn(b, 'src', 'set');
            fireEvent.error(a);
            fireEvent.error(b);
            jest.advanceTimersByTime(1000);
            expect(retryA).toHaveBeenCalledWith(expect.stringContaining('/a/preview'));
            expect(retryB).not.toHaveBeenCalled();
            jest.advanceTimersByTime(150);
            expect(retryB).toHaveBeenCalledWith(expect.stringContaining('/b/preview'));

            fireEvent.error(a);
            fireEvent.error(b);
            jest.runAllTimers();
            expect(retryA).toHaveBeenCalledTimes(1);
            expect(retryB).toHaveBeenCalledTimes(1);
        } finally {
            jest.restoreAllMocks();
            jest.useRealTimers();
        }
    });

    it('renders a video tile for mp4 files', () => {
        const onClick = jest.fn();
        renderWithContext(
            <MediaGallery
                fileInfos={[fileInfo({id: 'v', name: 'clip.mp4', extension: 'mp4', mime_type: 'video/mp4'})]}
                postId='p1'
                onItemClick={onClick}
            />,
            baseState,
        );
        expect(screen.getByTestId('media-gallery-tile')).toHaveTextContent('clip.mp4');
    });

    it('does not preview mov files', () => {
        const {container} = renderWithContext(
            <MediaGallery
                fileInfos={[fileInfo({id: 'v', name: 'clip.MOV', extension: 'MOV', mime_type: 'video/quicktime'})]}
                postId='p1'
                onItemClick={jest.fn()}
            />,
            baseState,
        );
        expect(container.firstChild).toBeNull();
    });

    it('plays a video inline instead of opening the preview modal', async () => {
        const onClick = jest.fn();
        renderWithContext(
            <MediaGallery
                fileInfos={[fileInfo({id: 'v', name: 'clip.mp4', extension: 'mp4', mime_type: 'video/mp4'})]}
                postId='p1'
                onItemClick={onClick}
            />,
            baseState,
        );
        await userEvent.click(screen.getByTestId('media-gallery-tile'));

        const player = screen.getByTestId('media-gallery-video-player');
        expect(player).toHaveAttribute('src', expect.stringContaining('/files/v'));
        expect(player).toHaveAttribute('controls');
        expect(onClick).not.toHaveBeenCalled();
    });

    it('shows the file name while playing, hides it when the mouse is idle and shows it again on movement', async () => {
        renderWithContext(
            <MediaGallery
                fileInfos={[fileInfo({id: 'v', name: 'clip.mp4', extension: 'mp4', mime_type: 'video/mp4'})]}
                postId='p1'
                onItemClick={jest.fn()}
            />,
            baseState,
        );
        await userEvent.click(screen.getByTestId('media-gallery-tile'));

        jest.useFakeTimers();
        try {
            const tile = screen.getByTestId('media-gallery-tile');
            const name = within(tile).getByText('clip.mp4');
            fireEvent.mouseMove(tile);
            expect(name).not.toHaveClass('MediaGallery__tile__name--hidden');

            act(() => {
                jest.advanceTimersByTime(1500);
            });
            expect(name).toHaveClass('MediaGallery__tile__name--hidden');

            fireEvent.mouseMove(tile);
            expect(name).not.toHaveClass('MediaGallery__tile__name--hidden');
        } finally {
            jest.useRealTimers();
        }
    });

    it('renders a collapse toggle header for multi-image galleries when a toggle handler is provided', async () => {
        const onClick = jest.fn();
        const onToggle = jest.fn();
        renderWithContext(
            <MediaGallery
                fileInfos={[
                    fileInfo({id: 'a', name: 'a.png'}),
                    fileInfo({id: 'b', name: 'b.png'}),
                ]}
                postId='p1'
                onItemClick={onClick}
                onToggleCollapse={onToggle}
            />,
            baseState,
        );

        const toggle = screen.getByRole('button', {name: /toggle media gallery/i});
        await userEvent.click(toggle);
        expect(onToggle).toHaveBeenCalledWith('p1');
    });

    it('leaves tile sizing to CSS so a narrow container does not need to be measured', () => {
        renderWithContext(
            <MediaGallery
                fileInfos={[
                    fileInfo({id: 'a', name: 'a.png', width: 800, height: 600}),
                    fileInfo({id: 'v', name: 'clip.mp4', extension: 'mp4', mime_type: 'video/mp4', width: 0, height: 0}),
                ]}
                postId='p1'
                onItemClick={jest.fn()}
            />,
            baseState,
        );

        const [image, video] = screen.getAllByTestId('media-gallery-tile');
        expect(image.style.getPropertyValue('--tile-ratio')).toBe(String(800 / 600));
        expect(image.style.getPropertyValue('--tile-native-width')).toBe('800px');
        expect(video.style.getPropertyValue('--tile-ratio')).toBe('1.5');
        expect(video.style.getPropertyValue('--tile-native-width')).toBe('');

        for (const tile of [image, video]) {
            expect(tile.style.width).toBe('');
            expect(tile.style.height).toBe('');
        }
    });

    describe('layout', () => {
        const mixedFiles = [
            fileInfo({id: 'landscape', name: 'landscape.png', width: 1600, height: 900}),
            fileInfo({id: 'portrait', name: 'portrait.png', width: 600, height: 1200}),
            fileInfo({id: 'small', name: 'small.png', width: 40, height: 40}),
            fileInfo({id: 'panorama', name: 'panorama.png', width: 6000, height: 1000}),
            fileInfo({id: 'clip', name: 'clip.mp4', extension: 'mp4', mime_type: 'video/mp4', width: 0, height: 0}),
        ];

        // Everything that decides the gallery's height: its row-height classes,
        // how tiles are grouped into wrapper elements, and each tile's sizing styles.
        function layoutOf(root: Element) {
            const gallery = root.querySelector('.MediaGallery')!;
            const tiles = Array.from(root.querySelectorAll<HTMLElement>('.MediaGallery__tile'));
            const groupSizes = new Map<Element, number>();
            for (const tile of tiles) {
                groupSizes.set(tile.parentElement!, (groupSizes.get(tile.parentElement!) ?? 0) + 1);
            }
            return {
                galleryClassName: gallery.className,
                tileGroups: Array.from(groupSizes.values()),
                tiles: tiles.map((tile) => ({
                    ratio: tile.style.getPropertyValue('--tile-ratio'),
                    nativeWidth: tile.style.getPropertyValue('--tile-native-width'),
                    width: tile.style.width,
                    height: tile.style.height,
                    flex: tile.style.flex,
                })),
            };
        }

        function mockContainerWidth(width: number) {
            return jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({width, height: 0} as DOMRect);
        }

        it('renders its final layout on the first commit so the post list measures the right height', () => {
            const rectSpy = mockContainerWidth(1000);

            // The post list measures each post from a layout effect on mount,
            // before any re-render the gallery might schedule.
            let firstCommitLayout: ReturnType<typeof layoutOf> | undefined;
            const MeasuringParent = ({children}: {children: React.ReactNode}) => {
                const ref = React.useRef<HTMLDivElement>(null);
                React.useLayoutEffect(() => {
                    firstCommitLayout = layoutOf(ref.current!);
                }, []);
                return <div ref={ref}>{children}</div>;
            };

            // Five landscape images pack into different rows at a 700px guess
            // than at 1000px, which is what used to shift the post.
            const landscapeFiles = ['a', 'b', 'c', 'd', 'e'].map((id) => fileInfo({id, name: `${id}.png`}));

            try {
                const {container} = renderWithContext(
                    <MeasuringParent>
                        <MediaGallery
                            fileInfos={landscapeFiles}
                            postId='p1'
                            onItemClick={jest.fn()}
                        />
                    </MeasuringParent>,
                    baseState,
                );

                expect(firstCommitLayout!.tiles).toHaveLength(landscapeFiles.length);
                expect(layoutOf(container)).toEqual(firstCommitLayout);
            } finally {
                rectSpy.mockRestore();
            }
        });

        it('does not depend on the measured container width', () => {
            const layoutAtWidth = (width: number) => {
                const rectSpy = mockContainerWidth(width);
                try {
                    const {container, unmount} = renderWithContext(
                        <MediaGallery
                            fileInfos={mixedFiles}
                            postId='p1'
                            onItemClick={jest.fn()}
                        />,
                        baseState,
                    );
                    const layout = layoutOf(container);
                    unmount();
                    return layout;
                } finally {
                    rectSpy.mockRestore();
                }
            };

            // Narrow RHS, typical center channel and a very wide window.
            const narrow = layoutAtWidth(320);
            expect(layoutAtWidth(1000)).toEqual(narrow);
            expect(layoutAtWidth(2400)).toEqual(narrow);
        });

        it('switches row height for compact display with a class rather than a measurement', () => {
            const {container} = renderWithContext(
                <MediaGallery
                    fileInfos={mixedFiles}
                    postId='p1'
                    compactDisplay={true}
                    onItemClick={jest.fn()}
                />,
                baseState,
            );

            const layout = layoutOf(container);
            expect(layout.galleryClassName).toContain('MediaGallery--compact');
            for (const tile of layout.tiles) {
                expect(tile.height).toBe('');
            }
        });
    });

    it('marks the tile container as hidden when isEmbedVisible is false', () => {
        const {container} = renderWithContext(
            <MediaGallery
                fileInfos={[
                    fileInfo({id: 'a', name: 'a.png'}),
                    fileInfo({id: 'b', name: 'b.png'}),
                ]}
                postId='p1'
                isEmbedVisible={false}
                onItemClick={jest.fn()}
                onToggleCollapse={jest.fn()}
            />,
            baseState,
        );

        const rows = container.querySelector('.MediaGallery__rows');
        expect(rows).not.toBeNull();
        expect(rows).toHaveClass('MediaGallery__rows--collapsed');
        expect(rows).toHaveAttribute('aria-hidden', 'true');
        expect(container.querySelector('img[src]')).not.toBeInTheDocument();
    });

    it('renders a collapse toggle for a collapsed single video', async () => {
        const onToggle = jest.fn();
        renderWithContext(
            <MediaGallery
                fileInfos={[fileInfo({id: 'v', name: 'clip.mp4', extension: 'mp4', mime_type: 'video/mp4'})]}
                postId='p1'
                isEmbedVisible={false}
                onItemClick={jest.fn()}
                onToggleCollapse={onToggle}
            />,
            baseState,
        );

        const toggle = screen.getByRole('button', {name: /toggle media gallery/i});
        await userEvent.click(toggle);
        expect(onToggle).toHaveBeenCalledWith('p1');
    });

    describe('download all', () => {
        const originalCreateObjectURL = URL.createObjectURL;
        const originalRevokeObjectURL = URL.revokeObjectURL;
        let anchorClick: jest.SpyInstance;
        let downloadedAs: string[];

        // jsdom does not implement the object URL APIs.
        beforeEach(() => {
            URL.createObjectURL = jest.fn().mockReturnValue('blob:archive');
            URL.revokeObjectURL = jest.fn();
            downloadedAs = [];
            anchorClick = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
                downloadedAs.push(this.download);
            });
        });

        afterEach(() => {
            anchorClick.mockRestore();
            URL.createObjectURL = originalCreateObjectURL;
            URL.revokeObjectURL = originalRevokeObjectURL;
            mockBuildFileArchive.mockReset();
        });

        const state = {
            entities: {
                ...baseState.entities,
                channels: {channels: {c1: {id: 'c1', display_name: 'Town Square'}}},
                posts: {posts: {p1: {id: 'p1', create_at: new Date(2026, 8, 29, 12).getTime()}}},
            },
        };

        const renderGallery = () => renderWithContext(
            <MediaGallery
                fileInfos={[
                    fileInfo({id: 'a', name: 'a.png'}),
                    fileInfo({id: 'b', name: 'b.png'}),
                ]}
                postId='p1'
                onItemClick={jest.fn()}
                onToggleCollapse={jest.fn()}
            />,
            state,
        );

        it('downloads one archive named after the channel and post date, showing progress while it is prepared', async () => {
            const blob = new Blob(['zip']);
            let finish: (value: Blob) => void = () => {};
            let reportProgress: (done: number) => void = () => {};
            mockBuildFileArchive.mockImplementation((_files, options) => {
                reportProgress = options?.onProgress ?? reportProgress;
                return new Promise((resolve) => {
                    finish = resolve;
                });
            });

            renderGallery();
            const button = screen.getByRole('button', {name: /download all/i});
            const click = userEvent.click(button);

            await waitFor(() => expect(button).toBeDisabled());
            expect(button).toHaveAttribute('aria-busy', 'true');
            expect(button).toHaveTextContent('Preparing 0 of 2...');
            expect(within(button).getByTestId('loadingSpinner')).toBeInTheDocument();
            expect(mockBuildFileArchive.mock.calls[0][0].map((f) => f.id)).toEqual(['a', 'b']);

            act(() => reportProgress(1));
            expect(button).toHaveTextContent('Preparing 1 of 2...');

            finish(blob);
            await click;

            await waitFor(() => expect(button).toBeEnabled());
            expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
            expect(downloadedAs).toEqual(['Town-Square-2026-09-29.zip']);

            // Still needed: the desktop app fetches it after its save dialog closes
            expect(URL.revokeObjectURL).not.toHaveBeenCalled();
        });

        it('shows the server error inline, then clears it on a successful retry', async () => {
            mockBuildFileArchive.mockRejectedValueOnce(new ArchiveFileError('You do not have the appropriate permissions.'));

            renderGallery();
            const button = screen.getByRole('button', {name: /download all/i});
            await userEvent.click(button);

            await waitFor(() => expect(button).toBeEnabled());
            expect(screen.getByRole('alert')).toHaveTextContent('You do not have the appropriate permissions.');
            expect(anchorClick).not.toHaveBeenCalled();

            mockBuildFileArchive.mockResolvedValueOnce(new Blob());
            await userEvent.click(button);

            await waitFor(() => expect(anchorClick).toHaveBeenCalled());
            expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        });

        it('explains when the files are too large to download together', async () => {
            mockBuildFileArchive.mockRejectedValueOnce(new ArchiveTooLargeError());

            renderGallery();
            await userEvent.click(screen.getByRole('button', {name: /download all/i}));

            expect(await screen.findByRole('alert')).toHaveTextContent('These files are too large to download together.');
        });
    });
});

