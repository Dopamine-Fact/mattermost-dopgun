// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';
import {useLocation} from 'react-router-dom';

import {Button} from '@mattermost/compass-ui/components/button';
import type {DropboxConnectionStatus} from '@mattermost/types/drive';

import {Client4} from 'mattermost-redux/client';

import type {SystemConsoleCustomSettingsComponentProps} from 'components/admin_console/schema_admin_settings';
import AdminTextSetting from 'components/admin_console/text_setting';
import ConfirmModal from 'components/confirm_modal';

import {getSiteURL} from 'utils/url';

const scopes = 'files.metadata.read files.content.read files.content.write account_info.read';

export function DropboxAppSecretSetting(props: SystemConsoleCustomSettingsComponentProps) {
    return (
        <AdminTextSetting
            id={props.id}
            label={props.label}
            value={typeof props.value === 'string' ? props.value : ''}
            type='password'
            onChange={props.onChange}
            disabled={props.disabled}
            setByEnv={props.setByEnv}
        />
    );
}

async function getTeamNames() {
    const pageSize = 200;
    const names = new Map<string, string>();
    for (let page = 0; ; page++) {
        // eslint-disable-next-line no-await-in-loop -- stop when the last page is reached
        const teams = await Client4.getTeams(page, pageSize);
        if (!Array.isArray(teams)) {
            return names;
        }
        for (const team of teams) {
            names.set(team.id, team.display_name);
        }
        if (teams.length < pageSize) {
            return names;
        }
    }
}

type Props = Pick<SystemConsoleCustomSettingsComponentProps, 'config' | 'disabled'>;

export default function DropboxSettings({config, disabled}: Props) {
    const intl = useIntl();
    const {search} = useLocation();
    const result = new URLSearchParams(search);
    const [connections, setConnections] = useState<DropboxConnectionStatus[]>();
    const [teamNames, setTeamNames] = useState(new Map<string, string>());
    const [error, setError] = useState('');
    const [disconnect, setDisconnect] = useState<DropboxConnectionStatus>();
    const [saving, setSaving] = useState<string[]>([]);
    const loadError = intl.formatMessage({id: 'admin.dropbox.loadError', defaultMessage: 'Could not load Dropbox connections.'});
    const saveError = intl.formatMessage({id: 'admin.dropbox.saveError', defaultMessage: 'Could not update the Dropbox connection.'});

    useEffect(() => {
        let active = true;
        Promise.all([Client4.getDropboxConnections(), getTeamNames()]).then(([statuses, names]) => {
            if (active) {
                setConnections(statuses);
                setTeamNames(names);
            }
        }, () => {
            if (active) {
                setError(loadError);
            }
        });
        return () => {
            active = false;
        };
    }, [loadError]);

    async function update(teamId: string, updateConnection: () => Promise<DropboxConnectionStatus>) {
        setSaving((teams) => [...teams, teamId]);
        setError('');
        try {
            const status = await updateConnection();
            setConnections((current) => current?.map((item) => (item.team_id === teamId ? status : item)));
        } catch {
            setError(saveError);
        } finally {
            setSaving((teams) => teams.filter((id) => id !== teamId));
        }
    }

    function confirmDisconnect() {
        if (!disconnect) {
            return;
        }
        const teamId = disconnect.team_id;
        setDisconnect(undefined);
        update(teamId, async () => {
            await Client4.deleteDropboxConnection(teamId);
            return {team_id: teamId, connected: false, root_path: '', account_name: '', account_email: '', connected_at: 0};
        });
    }

    const redirect = (config.ServiceSettings?.SiteURL || getSiteURL()).replace(/\/+$/, '') + '/api/v4/dropbox/oauth/complete';
    const canConnect = !disabled && config.DropboxSettings?.Enable && config.DropboxSettings.AppKey && config.DropboxSettings.AppSecret;
    const rootLabel = intl.formatMessage({id: 'admin.dropbox.rootPath', defaultMessage: 'Root folder'});
    const disconnectText = intl.formatMessage({id: 'admin.dropbox.disconnect', defaultMessage: 'Disconnect'});

    return (
        <>
            <p>
                <FormattedMessage
                    id='admin.dropbox.redirectUri'
                    defaultMessage='Register this OAuth redirect URI in the Dropbox App Console'
                />
                <br/>
                <code>{redirect}</code>
            </p>
            <p>
                <FormattedMessage
                    id='admin.dropbox.scopes'
                    defaultMessage='Enable these Dropbox scopes'
                />
                <br/>
                <code>{scopes}</code>
            </p>
            {result.has('connected') && (
                <div
                    className='alert alert-success'
                    role='status'
                >
                    <FormattedMessage
                        id='admin.dropbox.connected'
                        defaultMessage='Dropbox connected successfully.'
                    />
                </div>
            )}
            {result.has('error') && (
                <div
                    className='alert alert-danger'
                    role='alert'
                >
                    <FormattedMessage
                        id='admin.dropbox.connectError'
                        defaultMessage='Could not connect Dropbox. Check your app settings and try again.'
                    />
                </div>
            )}
            {error && (
                <div
                    className='alert alert-danger'
                    role='alert'
                >
                    {error}
                </div>
            )}
            {connections && (
                <div className='table-responsive'>
                    <table className='table'>
                        <thead>
                            <tr>
                                <th scope='col'>
                                    <FormattedMessage
                                        id='admin.dropbox.team'
                                        defaultMessage='Team'
                                    />
                                </th>
                                <th scope='col'>
                                    <FormattedMessage
                                        id='admin.dropbox.account'
                                        defaultMessage='Dropbox account'
                                    />
                                </th>
                                <th scope='col'>{rootLabel}</th>
                                <th scope='col'>
                                    <FormattedMessage
                                        id='admin.dropbox.actions'
                                        defaultMessage='Actions'
                                    />
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {connections.map((status) => {
                                const id = status.team_id;
                                const name = teamNames.get(id) || id;
                                const busy = disabled || saving.includes(id);
                                return (
                                    <tr key={id}>
                                        <th scope='row'>{name}</th>
                                        <td>
                                            {status.connected ? [status.account_name, status.account_email].filter(Boolean).join(' · ') : (
                                                <FormattedMessage
                                                    id='admin.dropbox.notConnected'
                                                    defaultMessage='Not connected'
                                                />
                                            )}
                                        </td>
                                        <td>
                                            <input
                                                key={status.root_path}
                                                type='text'
                                                className='form-control'
                                                aria-label={intl.formatMessage({id: 'admin.dropbox.teamRootPath', defaultMessage: 'Root folder for {team}'}, {team: name})}
                                                defaultValue={status.root_path}
                                                disabled={busy || !status.connected}
                                                onBlur={(event) => {
                                                    const root = event.currentTarget.value;
                                                    if (root !== status.root_path) {
                                                        update(id, () => Client4.setDropboxRootPath(id, root));
                                                    }
                                                }}
                                            />
                                        </td>
                                        <td>
                                            {canConnect && !busy && (
                                                <Button
                                                    asChild={true}
                                                    size='small'
                                                    emphasis='link'
                                                >
                                                    <a href={Client4.getDropboxConnectUrl(id)}>
                                                        {status.connected ? (
                                                            <FormattedMessage
                                                                id='admin.dropbox.reconnect'
                                                                defaultMessage='Reconnect'
                                                            />
                                                        ) : (
                                                            <FormattedMessage
                                                                id='admin.dropbox.connect'
                                                                defaultMessage='Connect'
                                                            />
                                                        )}
                                                    </a>
                                                </Button>
                                            )}
                                            {status.connected && (
                                                <Button
                                                    type='button'
                                                    size='small'
                                                    emphasis='link'
                                                    disabled={busy}
                                                    onClick={() => setDisconnect(status)}
                                                >
                                                    {disconnectText}
                                                </Button>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {disconnect && (
                <ConfirmModal
                    show={true}
                    destructive={true}
                    title={
                        <FormattedMessage
                            id='admin.dropbox.disconnectTitle'
                            defaultMessage='Disconnect Dropbox?'
                        />
                    }
                    message={
                        <FormattedMessage
                            id='admin.dropbox.disconnectMessage'
                            defaultMessage='Members of {team} will lose access to Dropbox from the Files page.'
                            values={{team: teamNames.get(disconnect.team_id) || disconnect.team_id}}
                        />
                    }
                    confirmButtonText={disconnectText}
                    onConfirm={confirmDisconnect}
                    onCancel={() => setDisconnect(undefined)}
                />
            )}
        </>
    );
}
