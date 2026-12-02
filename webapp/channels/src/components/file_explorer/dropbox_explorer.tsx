// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';
import {useDispatch, useSelector} from 'react-redux';
import {Link, useHistory} from 'react-router-dom';

import {DownloadOutlineIcon, FolderPlusOutlineIcon, PencilOutlineIcon, TrashCanOutlineIcon, UploadOutlineIcon} from '@mattermost/compass-icons/components';
import {Button} from '@mattermost/compass-ui/components/button';
import {Icon} from '@mattermost/compass-ui/components/icon';
import type {DropboxEntry, DropboxImport, TeamFilesFolder} from '@mattermost/types/drive';
import type {ServerError} from '@mattermost/types/errors';
import type {FileInfo} from '@mattermost/types/files';
import type {Post} from '@mattermost/types/posts';

import {Client4} from 'mattermost-redux/client';
import {isCurrentUserSystemAdmin} from 'mattermost-redux/selectors/entities/users';
import {getFileDownloadUrl} from 'mattermost-redux/utils/file_utils';

import {openModal} from 'actions/views/modals';

import ConfirmModal from 'components/confirm_modal';
import FilePreviewModal from 'components/file_preview_modal';

import {ModalIdentifiers} from 'utils/constants';
import {fileSizeToString, getFileType} from 'utils/utils';

import {uniqueName} from './explorer_actions';
import ExplorerAddressBar from './explorer_address_bar';
import ExplorerContextMenu from './explorer_context_menu';
import type {ContextMenuItem} from './explorer_context_menu';
import ExplorerItems, {entryType, formatDate} from './explorer_items';
import type {ExplorerSort, ExplorerView} from './explorer_items';
import ExplorerPreviewPane, {useWideEnough} from './explorer_preview_pane';
import ExplorerStatusBar from './explorer_status_bar';
import ExplorerToolbar from './explorer_toolbar';
import ExplorerUploadPanel from './explorer_upload_panel';
import {useDropboxUploads} from './use_dropbox_uploads';
import type {ExplorerEntry} from './use_explorer_data';
import {useExplorerSelection} from './use_explorer_selection';
import {DROPBOX_PAGE} from './use_team_files';

type Props = {
    teamId: string;
    path: string;
    urlFor: (page: string, path?: string) => string;
    top: TeamFilesFolder;
};

type Listing = {key: string; entries: DropboxEntry[]} | {key: string; error: 'connection' | 'general'};
type Menu = {x: number; y: number; onItem: boolean};
type Copying = {name: string; copied: number; size: number};

const IMPORT_POLL_MS = 700;

function toEntry(item: DropboxEntry, teamId: string, urlFor: Props['urlFor']): ExplorerEntry {
    const common = {key: item.path, name: item.name, readOnly: false, canModify: true};
    if (item.is_folder) {
        return {...common, kind: 'virtual', to: urlFor(DROPBOX_PAGE, item.path)};
    }
    const dot = item.name.lastIndexOf('.');
    const fileInfo = {
        name: item.name,
        extension: dot > 0 ? item.name.slice(dot + 1).toLowerCase() : '',
        size: item.size,
        update_at: item.modified_at,
    } as FileInfo;
    const type = getFileType(fileInfo.extension);
    if (type !== 'image' && type !== 'video') {
        return {...common, kind: 'file', fileInfo};
    }
    return {
        ...common,
        kind: 'file',
        fileInfo,
        thumbnailUrl: Client4.getDropboxThumbnailUrl(teamId, item.path),
        previewUrl: Client4.getDropboxThumbnailUrl(teamId, item.path, 'w1024h768'),
    };
}

export default function DropboxExplorer({teamId, path, urlFor, top}: Props) {
    const intl = useIntl();
    const history = useHistory();
    const dispatch = useDispatch();
    const wide = useWideEnough();
    const isAdmin = useSelector(isCurrentUserSystemAdmin);
    const key = teamId + '/' + path;
    const [listing, setListing] = useState<Listing>();
    const [revision, setRevision] = useState(0);
    const [view, setView] = useState<ExplorerView>('icons');
    const [sort, setSort] = useState<ExplorerSort>({by: 'name', desc: false});
    const [renamingKey, setRenamingKey] = useState<string>();
    const [menu, setMenu] = useState<Menu>();
    const [deletePaths, setDeletePaths] = useState<string[]>();
    const [actionError, setActionError] = useState<string>();
    const [previewOpen, setPreviewOpen] = useState(true);
    const [copying, setCopying] = useState<Copying>();
    const [savedTo, setSavedTo] = useState<string>();
    const [stale, setStale] = useState(false);
    const mounted = useRef(true);
    const filesInput = useRef<HTMLInputElement>(null);
    const folderInput = useRef<HTMLInputElement>(null);
    const reload = useCallback(() => setRevision((value) => value + 1), []);
    const closeMenu = useCallback(() => setMenu(undefined), []);
    const uploads = useDropboxUploads(teamId, reload);

    useEffect(() => () => {
        mounted.current = false;
    }, []);

    useEffect(() => {
        let active = true;
        Client4.listDropbox(teamId, path).then(({entries}) => {
            if (active) {
                setListing({key, entries});
            }
        }, (error: ServerError) => {
            if (active) {
                const disconnected = error?.server_error_id === 'app.dropbox.not_connected.app_error' ||
                    error?.server_error_id === 'app.dropbox.disabled.app_error';
                setListing({key, error: disconnected ? 'connection' : 'general'});
            }
        });
        return () => {
            active = false;
        };
    }, [key, path, revision, teamId]);

    const current = listing?.key === key ? listing : undefined;
    const ready = current && 'entries' in current;
    const entries = useMemo(() => {
        if (!current || !('entries' in current)) {
            return [];
        }
        return current.entries.map((entry) => toEntry(entry, teamId, urlFor)).sort((a, b) => {
            if (a.kind !== b.kind) {
                return a.kind === 'virtual' ? -1 : 1;
            }
            const byName = a.name.localeCompare(b.name, intl.locale);
            let comparison = byName;
            if (sort.by === 'size') {
                comparison = (a.fileInfo?.size ?? 0) - (b.fileInfo?.size ?? 0);
            } else if (sort.by === 'modified') {
                comparison = (a.fileInfo?.update_at ?? 0) - (b.fileInfo?.update_at ?? 0);
            } else if (sort.by === 'type') {
                comparison = entryType(a, intl).localeCompare(entryType(b, intl), intl.locale);
            }
            return (comparison || byName) * (sort.desc ? -1 : 1);
        });
    }, [current, intl, sort, teamId, urlFor]);
    const keys = useMemo(() => entries.map((entry) => entry.key), [entries]);
    const selection = useExplorerSelection(keys);
    const {clear} = selection;
    const selected = entries.filter((entry) => selection.selected.has(entry.key));

    useEffect(() => {
        clear();
        setMenu(undefined);
        setRenamingKey(undefined);
        setDeletePaths(undefined);
        setActionError(undefined);
        setSavedTo(undefined);
    }, [clear, key]);

    const labels = {
        open: intl.formatMessage({id: 'file_explorer.open', defaultMessage: 'Open'}),
        download: intl.formatMessage({id: 'file_explorer.download', defaultMessage: 'Download'}),
        newFolder: intl.formatMessage({id: 'file_explorer.newFolder', defaultMessage: 'New folder'}),
        rename: intl.formatMessage({id: 'file_explorer.rename', defaultMessage: 'Rename'}),
        remove: intl.formatMessage({id: 'file_explorer.delete', defaultMessage: 'Delete'}),
        files: intl.formatMessage({id: 'file_explorer.dropbox.uploadFiles', defaultMessage: 'Upload files'}),
        folder: intl.formatMessage({id: 'file_explorer.dropbox.uploadFolder', defaultMessage: 'Upload folder'}),
    };

    async function run(action: () => Promise<unknown>, refresh = true) {
        setActionError(undefined);
        try {
            await action();
        } catch (error) {
            setActionError((error as Error)?.message || intl.formatMessage({id: 'file_explorer.dropbox.actionError', defaultMessage: 'Could not complete the Dropbox action.'}));
        } finally {
            if (refresh) {
                reload();
            }
        }
    }

    // Our server copies the file into the team's Files (same path), so it opens and downloads like our own files.
    async function copyToFiles(entry: ExplorerEntry): Promise<FileInfo> {
        setSavedTo(undefined);
        setStale(false);
        setCopying({name: entry.name, copied: 0, size: entry.fileInfo?.size ?? 0});
        try {
            let job: DropboxImport = await Client4.importDropboxFile(teamId, entry.key);
            while (!job.done) {
                if (!mounted.current) {
                    throw new Error('cancelled');
                }
                setCopying({name: entry.name, copied: job.copied, size: job.size});
                // eslint-disable-next-line no-await-in-loop -- polling one copy
                await new Promise((resolve) => setTimeout(resolve, IMPORT_POLL_MS));
                // eslint-disable-next-line no-await-in-loop
                job = await Client4.getDropboxImport(teamId, job.id);
            }
            setSavedTo(job.drive_path);
            setStale(Boolean(job.stale));
            return job.file_info!;
        } finally {
            setCopying(undefined);
        }
    }

    function openEntry(entry: ExplorerEntry) {
        if (entry.to) {
            history.push(entry.to);
            return;
        }
        run(async () => {
            const info = await copyToFiles(entry);
            dispatch(openModal({
                modalId: ModalIdentifiers.FILE_PREVIEW_MODAL,
                dialogType: FilePreviewModal,
                dialogProps: {post: {channel_id: info.channel_id} as Post, fileInfos: [info], startIndex: 0},
            }));
        }, false);
    }

    function downloadEntry(entry: ExplorerEntry) {
        run(async () => {
            const info = await copyToFiles(entry);
            const link = document.createElement('a');
            link.href = getFileDownloadUrl(info.id);
            link.download = info.name;
            document.body.appendChild(link);
            link.click();
            link.remove();
        }, false);
    }

    function createFolder() {
        run(async () => {
            const name = uniqueName(intl.formatMessage({id: 'file_explorer.newFolder.name', defaultMessage: 'New folder'}), entries.map((entry) => entry.name));
            const created = await Client4.createDropboxFolder(teamId, path, name);
            selection.click(created.path);
            setRenamingKey(created.path);
        });
    }

    function pickFiles(event: React.ChangeEvent<HTMLInputElement>) {
        const files = [...(event.target.files || [])].map((file) => ({file, relPath: file.webkitRelativePath || file.name}));
        event.target.value = '';
        if (files.length) {
            uploads.enqueue(files, path);
        }
    }

    const crumbs = [
        {label: intl.formatMessage({id: 'file_explorer.title', defaultMessage: 'Files'}), to: urlFor('')},
        {label: top.name, to: urlFor(DROPBOX_PAGE)},
    ];
    const parts = path.split('/').filter(Boolean);
    parts.forEach((label, index) => crumbs.push({label, to: urlFor(DROPBOX_PAGE, parts.slice(0, index + 1).join('/'))}));

    const actions = {
        open: () => openEntry(selected[0]),
        download: () => downloadEntry(selected[0]),
        files: () => filesInput.current?.click(),
        folder: () => folderInput.current?.click(),
        newFolder: createFolder,
        rename: () => setRenamingKey(selected[0].key),
        remove: () => setDeletePaths(selected.map((entry) => entry.key)),
    };

    const menuItems: ContextMenuItem[] = menu?.onItem ? [
        {key: 'open', label: labels.open, onClick: actions.open, disabled: selected.length !== 1},
        {key: 'download', label: labels.download, onClick: actions.download, disabled: selected.length !== 1 || selected[0].kind !== 'file'},
        {key: 'rename', label: labels.rename, onClick: actions.rename, disabled: selected.length !== 1},
        {key: 'delete', label: labels.remove, onClick: actions.remove, disabled: !selected.length, destructive: true},
    ] : [
        {key: 'files', label: labels.files, onClick: actions.files},
        {key: 'folder', label: labels.folder, onClick: actions.folder},
        {key: 'newFolder', label: labels.newFolder, onClick: actions.newFolder},
        {key: 'refresh', label: intl.formatMessage({id: 'file_explorer.refresh', defaultMessage: 'Refresh'}), onClick: reload},
    ];

    function actionButton(key: 'files' | 'folder' | 'newFolder' | 'download' | 'rename' | 'remove', icon: React.ReactNode, enabled = true) {
        return (
            <Button
                size='x-small'
                emphasis='tertiary'
                leadingIcon={<Icon glyph={icon}/>}
                disabled={!enabled}
                destructive={key === 'remove'}
                onClick={actions[key]}
            >
                {labels[key]}
            </Button>
        );
    }

    let body;
    if (!current) {
        body = (
            <FormattedMessage
                id='file_explorer.loading'
                defaultMessage='Loading…'
            />
        );
    } else if ('error' in current) {
        body = current.error === 'connection' ? (
            <>
                <FormattedMessage
                    id='file_explorer.dropbox.notConnected'
                    defaultMessage='Dropbox is not connected'
                />
                {isAdmin && (
                    <div>
                        <Link to='/admin_console/integrations/dropbox'>
                            <FormattedMessage
                                id='file_explorer.dropbox.settings'
                                defaultMessage='Open Dropbox settings'
                            />
                        </Link>
                    </div>
                )}
            </>
        ) : (
            <>
                <FormattedMessage
                    id='file_explorer.dropbox.loadError'
                    defaultMessage='Could not load Dropbox files.'
                />
                <div>
                    <Button
                        size='small'
                        emphasis='link'
                        onClick={reload}
                    >
                        <FormattedMessage
                            id='file_explorer.dropbox.retry'
                            defaultMessage='Retry'
                        />
                    </Button>
                </div>
            </>
        );
    } else if (!entries.length) {
        body = (
            <FormattedMessage
                id='file_explorer.empty.shared'
                defaultMessage='This folder is empty.'
            />
        );
    }

    return (
        <div className='FileExplorer app__content'>
            <ExplorerToolbar
                view={view}
                onViewChange={setView}
                previewOpen={previewOpen}
                onTogglePreview={() => setPreviewOpen(!previewOpen)}
                onRefresh={reload}
            >
                {ready && (
                    <div className='ExplorerToolbar__actions'>
                        {actionButton('files', <UploadOutlineIcon/>)}
                        {actionButton('folder', <UploadOutlineIcon/>)}
                        {actionButton('newFolder', <FolderPlusOutlineIcon/>)}
                        {actionButton('download', <DownloadOutlineIcon/>, selected.length === 1 && selected[0].kind === 'file')}
                        {actionButton('rename', <PencilOutlineIcon/>, selected.length === 1)}
                        {actionButton('remove', <TrashCanOutlineIcon/>, selected.length > 0)}
                    </div>
                )}
            </ExplorerToolbar>
            <ExplorerAddressBar
                crumbs={crumbs}
                upTo={crumbs[crumbs.length - 2].to}
            />
            {!path && top.description && <div className='FileExplorer__description'>{top.description}</div>}
            {actionError && (
                <div
                    className='FileExplorer__message'
                    role='alert'
                >
                    {actionError}
                </div>
            )}
            {copying && (
                <div
                    className='FileExplorer__message'
                    role='status'
                >
                    <FormattedMessage
                        id='file_explorer.dropbox.copying'
                        description="Status in the Dropbox folder of the Files page while a Dropbox file is copied into the team's Files before it opens or downloads; name is the file name, percent how much is copied."
                        defaultMessage='Preparing {name}… {percent}%'
                        values={{name: copying.name, percent: copying.size ? Math.floor((copying.copied * 100) / copying.size) : 0}}
                    />
                </div>
            )}
            {savedTo && !copying && (
                <div
                    className='FileExplorer__message'
                    role='status'
                >
                    <FormattedMessage
                        id='file_explorer.dropbox.savedTo'
                        description='Status in the Dropbox folder of the Files page after a Dropbox file was opened or downloaded; path is the team Files folder (e.g. 05_PROJECTS/Film) now holding its copy.'
                        defaultMessage='A copy is in Files: {path}'
                        values={{path: savedTo}}
                    />
                </div>
            )}
            {stale && !copying && (
                <div
                    className='FileExplorer__message'
                    role='status'
                >
                    <FormattedMessage
                        id='file_explorer.dropbox.stale'
                        description="Notice in the Dropbox folder of the Files page when Dropbox could not be reached and the team's last saved copy of the file was opened or downloaded instead; it may be older than the file in Dropbox."
                        defaultMessage="Couldn't reach Dropbox; the last saved copy of this file was opened and may be out of date."
                    />
                </div>
            )}
            <div className='FileExplorer__body'>
                {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Keyboard shortcuts come from the focusable grid cells. */}
                <main
                    className='FileExplorer__main'
                    onContextMenu={(event) => {
                        if (ready && !(event.target as HTMLElement).closest('[data-entry-key]')) {
                            event.preventDefault();
                            clear();
                            setMenu({x: event.clientX, y: event.clientY, onItem: false});
                        }
                    }}
                    onKeyDown={(event) => {
                        if (event.key === 'F2' && selected.length === 1) {
                            event.preventDefault();
                            actions.rename();
                        } else if (event.key === 'Delete' && selected.length) {
                            event.preventDefault();
                            actions.remove();
                        }
                    }}
                >
                    {body ? <div className='FileExplorer__message'>{body}</div> : (
                        <ExplorerItems
                            entries={entries}
                            view={view}
                            selected={selection.selected}
                            sort={sort}
                            columns={[
                                {key: 'modified', label: intl.formatMessage({id: 'file_explorer.column.modified', defaultMessage: 'Date modified'}), render: (entry) => formatDate(intl, entry.fileInfo?.update_at ?? 0)},
                                {key: 'type', label: intl.formatMessage({id: 'file_explorer.column.type', defaultMessage: 'Type'}), render: (entry) => entryType(entry, intl)},
                                {key: 'size', label: intl.formatMessage({id: 'file_explorer.column.size', defaultMessage: 'Size'}), render: (entry) => (entry.fileInfo ? fileSizeToString(entry.fileInfo.size) : '')},
                            ]}
                            onSort={(by) => setSort((value) => ({by, desc: by === value.by ? !value.desc : false}))}
                            onSelect={(entry, event) => selection.click(entry.key, {ctrl: 'button' in event && (event.ctrlKey || event.metaKey), shift: event.shiftKey})}
                            onOpen={openEntry}
                            onContextMenu={(entry, event) => {
                                if (!selection.selected.has(entry.key)) {
                                    selection.click(entry.key);
                                }
                                setMenu({x: event.clientX, y: event.clientY, onItem: true});
                            }}
                            getUserName={() => ''}
                            renamingKey={renamingKey}
                            onRenameDone={(entry, name) => {
                                setRenamingKey(undefined);
                                if (name && name !== entry.name) {
                                    run(() => Client4.renameDropboxItem(teamId, entry.key, name));
                                }
                            }}
                        />
                    )}
                </main>
                {previewOpen && wide && (
                    <ExplorerPreviewPane
                        entries={selected}
                        onOpen={openEntry}
                        onDownload={downloadEntry}
                        getUserName={() => ''}
                    />
                )}
            </div>
            <ExplorerStatusBar
                count={entries.length}
                selected={selected}
            />
            <ExplorerUploadPanel
                uploads={uploads.uploads}
                onCancel={uploads.cancel}
                onClose={uploads.clearFinished}
            />
            <input
                ref={filesInput}
                type='file'
                multiple={true}
                hidden={true}
                onChange={pickFiles}
            />
            <input
                ref={folderInput}
                type='file'
                hidden={true}
                onChange={pickFiles}
                {...{webkitdirectory: ''}}
            />
            {ready && menu && (
                <ExplorerContextMenu
                    x={menu.x}
                    y={menu.y}
                    label={intl.formatMessage({id: 'file_explorer.menu', defaultMessage: 'Item actions'})}
                    items={menuItems}
                    onClose={closeMenu}
                />
            )}
            {deletePaths && (
                <ConfirmModal
                    show={true}
                    destructive={true}
                    title={intl.formatMessage({id: 'file_explorer.dropbox.deleteTitle', defaultMessage: 'Delete from Dropbox?'})}
                    message={intl.formatMessage({id: 'file_explorer.dropbox.deleteMessage', defaultMessage: '{count, plural, one {This item} other {These # items}} will be deleted from Dropbox.'}, {count: deletePaths.length})}
                    confirmButtonText={labels.remove}
                    onConfirm={() => {
                        setDeletePaths(undefined);
                        run(() => Client4.deleteDropboxItems(teamId, deletePaths));
                    }}
                    onCancel={() => setDeletePaths(undefined)}
                />
            )}
        </div>
    );
}
