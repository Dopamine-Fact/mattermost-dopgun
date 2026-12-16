// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {Locator} from '@playwright/test';
import {expect} from '@playwright/test';

export default class EmojiGifPicker {
    readonly container: Locator;

    readonly emojiSearchInput: Locator;

    constructor(container: Locator) {
        this.container = container;

        this.emojiSearchInput = container.getByPlaceholder('Search emojis');
    }

    async toBeVisible() {
        await expect(this.container).toBeVisible();
    }

    /**
     * Types into the emoji picker search field to filter emojis.
     */
    async searchEmoji(text: string) {
        await expect(this.emojiSearchInput).toBeVisible();
        await this.emojiSearchInput.fill(text);
    }

    /**
     * Returns the picker button for an emoji by its name, e.g. "taxi".
     */
    getEmoji(emojiName: string) {
        return this.container.getByRole('button', {name: `${emojiName} emoji`, exact: true});
    }

    async notToBeVisible() {
        await expect(this.container).not.toBeVisible();
    }

    async clickEmoji(emojiName: string) {
        await this.getEmoji(emojiName).click();
    }}
