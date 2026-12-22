// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useCallback, useState} from 'react';
import type {CSSProperties} from 'react';
import {useIntl} from 'react-intl';

import type {FileInfo} from '@mattermost/types/files';

import {getFileMiniPreviewUrl, getFilePreviewUrl, getFileThumbnailUrl, getFileUrl} from 'mattermost-redux/utils/file_utils';

import {deferImagePreview, retryImageOnce} from 'utils/defer_image_preview';
import {isGIFImage} from 'utils/utils';

import TileUtilityButtons from './tile_utility_buttons';

import {tileSizeVars} from '../tile_size';

type Props = {
    fileInfo: FileInfo;
    index: number;
    total: number;
    enablePublicLink: boolean;
    isEmbedVisible: boolean;
    onClick: (index: number) => void;
};

const ImageTile = ({fileInfo, index, total, enablePublicLink, isEmbedVisible, onClick}: Props) => {
    const {formatMessage} = useIntl();
    const [started, setStarted] = useState(false);
    const observeTile = useCallback((tile: HTMLDivElement | null) => {
        if (!tile || !isEmbedVisible || started) {
            return undefined;
        }
        return deferImagePreview(tile, () => setStarted(true));
    }, [isEmbedVisible, started]);

    const handleActivate = useCallback(() => {
        onClick(index);
    }, [onClick, index]);

    // Only fire on the image itself so the transparent tile padding around
    // smaller-than-tile images falls through to the post (clicks there
    // should not open the preview modal).
    const handleImageClick = useCallback((e: React.MouseEvent) => {
        e.stopPropagation();
        handleActivate();
    }, [handleActivate]);

    const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleActivate();
        }
    }, [handleActivate]);

    const preview = isGIFImage(fileInfo.extension) ? getFileUrl(fileInfo.id) : getFilePreviewUrl(fileInfo.id) || getFileThumbnailUrl(fileInfo.id);

    const src = started ? preview : getFileMiniPreviewUrl(fileInfo);
    const handleImageError = useCallback((event: React.SyntheticEvent<HTMLImageElement>) => {
        if (event.currentTarget.getAttribute('src') === preview) {
            retryImageOnce(event.currentTarget);
        }
    }, [preview]);
    const label = formatMessage(
        {id: 'media_gallery.image_label', defaultMessage: 'Image {current} of {total}: {name}'},
        {current: index + 1, total, name: fileInfo.name || ''},
    );

    const imgStyle: CSSProperties = {};
    if (fileInfo.width && fileInfo.height) {
        imgStyle.maxWidth = `${fileInfo.width}px`;
        imgStyle.maxHeight = `${fileInfo.height}px`;
    }

    return (
        <div
            ref={observeTile}
            className='MediaGallery__tile'
            role='button'
            tabIndex={0}
            aria-label={label}
            data-testid='media-gallery-tile'
            data-file-name={fileInfo.name || ''}
            style={tileSizeVars(fileInfo)}
            onKeyDown={handleKeyDown}
        >
            {src && (
                <img
                    src={src}
                    alt={fileInfo.name || ''}
                    loading='lazy'
                    onError={handleImageError}
                    style={imgStyle}
                    onClick={handleImageClick}
                />
            )}
            <TileUtilityButtons
                fileInfo={fileInfo}
                enablePublicLink={enablePublicLink}
            />
        </div>
    );
};

export default ImageTile;
