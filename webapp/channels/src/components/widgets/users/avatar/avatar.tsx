// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {useMergeRefs} from '@floating-ui/react';
import classNames from 'classnames';
import React, {memo, forwardRef, useEffect, useRef, useState} from 'react';
import type {HTMLAttributes, RefObject, SyntheticEvent} from 'react';
import {useIntl} from 'react-intl';

import {Client4} from 'mattermost-redux/client';

import BotDefaultIcon from 'images/bot_default_icon.png';
import {deferImagePreview, retryImageOnce} from 'utils/defer_image_preview';

import './avatar.scss';

export type TAvatarSizeToken = 'xxs' | 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xl-custom-GM' | 'xl-custom-DM' | 'xxl' | 'inherit';

export const getAvatarWidth = (size: TAvatarSizeToken) => {
    switch (size) {
    case 'xxs':
        return '16px';
    case 'xs':
        return '20px';
    case 'sm':
        return '24px';
    case 'md':
        return '32px';
    case 'lg':
        return '36px';
    case 'xl':
        return '50px';
    case 'xl-custom-GM':
        return '72px';
    case 'xl-custom-DM':
        return '96px';
    case 'xxl':
        return '128px';
    }
    return 'inherit';
};

type Props = {
    url?: string;
    username?: string;
    size?: TAvatarSizeToken;
    text?: string;

    /**
     * Override the default alt text for the image.
     *
     * If this Avatar is accompanied in the DOM by the user's name, this should be set to the empty string to prevent
     * screen readers from repeating the user's name multiple times.
     */
    alt?: string;
};

type Attrs = HTMLAttributes<HTMLElement>;

const isURLForUser = (url: string) => url.startsWith(Client4.getUsersRoute() + '/') && (/\/image(?:\?.*)?$/).test(url);

// Remember only URLs, leaving the pictures and their expiration to the browser.
const recentAvatars = new Set<string>();
const MAX_RECENT_AVATARS = 128;

const Avatar = forwardRef<HTMLElement, Props & Attrs>(({
    url,
    username,
    size = 'md',
    text,
    alt,
    ...attrs
}, ref) => {
    const {formatMessage} = useIntl();

    const classes = classNames(`Avatar Avatar-${size}`, attrs.className);
    const imageRef = useRef<HTMLImageElement>(null);
    const mergedRef = useMergeRefs<HTMLElement>([ref, imageRef]);
    const [startedUrl, setStartedUrl] = useState(() => (url && recentAvatars.has(url) ? url : undefined));
    const userImage = url && isURLForUser(url);
    const deferred = !text && userImage && url !== startedUrl && typeof IntersectionObserver !== 'undefined';

    useEffect(() => {
        if (!deferred || !imageRef.current) {
            return undefined;
        }
        if (url && recentAvatars.has(url)) {
            setStartedUrl(url);
            return undefined;
        }
        return deferImagePreview(imageRef.current, () => setStartedUrl(url), url);
    }, [deferred, url]);

    if (text) {
        return (
            <div
                {...attrs}
                ref={ref as RefObject<HTMLDivElement | null>}
                className={classNames(classes, 'Avatar-plain')}
                data-content={text}
            />
        );
    }

    function handleLoad(e: SyntheticEvent<HTMLImageElement>) {
        if (userImage && url && e.currentTarget.getAttribute('src') === url) {
            recentAvatars.add(url);
            if (recentAvatars.size > MAX_RECENT_AVATARS) {
                recentAvatars.delete(recentAvatars.values().next().value!);
            }
        }
        attrs.onLoad?.(e);
    }

    function handleOnError(e: SyntheticEvent<HTMLImageElement, Event>) {
        const image = e.currentTarget;

        // Compare the literal attribute because image.src resolves relative URLs.
        if (image.getAttribute('src') !== url || url === BotDefaultIcon || url?.endsWith('/image/default')) {
            return;
        }

        if (userImage && url) {
            recentAvatars.delete(url);
            if (!retryImageOnce(image)) {
                image.src = url.replace(/\?.*$/, '') + '/default';
            }
        } else {
            image.src = BotDefaultIcon;
        }
    }

    return (
        <img
            {...attrs}
            ref={mergedRef}
            className={classes}
            alt={alt ?? formatMessage({id: 'avatar.alt', defaultMessage: '{username} profile image'}, {
                username: username || 'user',
            })}

            // Callers use an empty url to mean "no picture available", but an empty src makes the
            // browser re-request the current page, so go straight to the fallback image instead
            src={deferred ? undefined : url || BotDefaultIcon}
            loading='lazy'
            onLoad={handleLoad}
            onError={handleOnError}
        />
    );
});

Avatar.displayName = 'Avatar';

export default memo(Avatar);
