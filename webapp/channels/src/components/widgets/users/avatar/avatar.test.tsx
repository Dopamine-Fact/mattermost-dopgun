// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React from 'react';

import {Client4} from 'mattermost-redux/client';

import BotDefaultIcon from 'images/bot_default_icon.png';
import {withIntl} from 'tests/helpers/intl-test-helper';
import {act, fireEvent, render, screen} from 'tests/react_testing_utils';

import Avatar, {getAvatarWidth} from './avatar';

describe('components/widgets/users/Avatar', () => {
    test('should render avatar image with url, username, and size', () => {
        render(withIntl(
            <Avatar
                url='test-url'
                username='test-username'
                size='xl'
            />,
        ));

        const avatar = screen.getByRole('img', {name: /test-username profile image/i});
        expect(avatar).toBeInTheDocument();
        expect(avatar).toHaveClass('Avatar', 'Avatar-xl');
        expect(avatar).toHaveAttribute('src', 'test-url');
        expect(avatar).toHaveAttribute('loading', 'lazy');
    });

    test('should render avatar image with only url', () => {
        render(withIntl(
            <Avatar url='test-url'/>,
        ));

        const avatar = screen.getByRole('img');
        expect(avatar).toBeInTheDocument();
        expect(avatar).toHaveClass('Avatar', 'Avatar-md');
        expect(avatar).toHaveAttribute('src', 'test-url');
    });

    test('should render plain text avatar without image', () => {
        const {container} = render(withIntl(
            <Avatar text='SA'/>,
        ));

        expect(screen.queryByRole('img')).not.toBeInTheDocument();
        const avatarDiv = container.querySelector('.Avatar');
        expect(avatarDiv).toBeInTheDocument();
        expect(avatarDiv).toHaveClass('Avatar', 'Avatar-md', 'Avatar-plain');
        expect(avatarDiv).toHaveAttribute('data-content', 'SA');
    });

    test('should render avatar with custom alt text', () => {
        render(withIntl(
            <Avatar
                url='test-url'
                username='john'
                alt='Custom alt text'
            />,
        ));

        const avatar = screen.getByRole('img', {name: 'Custom alt text'});
        expect(avatar).toBeInTheDocument();
        expect(avatar).toHaveAttribute('alt', 'Custom alt text');
    });

    test('should render avatar with default username when username not provided', () => {
        render(withIntl(
            <Avatar url='test-url'/>,
        ));

        const avatar = screen.getByRole('img', {name: /user profile image/i});
        expect(avatar).toBeInTheDocument();
    });

    describe('user profile requests', () => {
        const originalObserver = window.IntersectionObserver;

        beforeEach(() => {
            jest.useFakeTimers();
        });

        afterEach(() => {
            window.IntersectionObserver = originalObserver;
            jest.runAllTimers();
            jest.useRealTimers();
            jest.restoreAllMocks();
        });

        test('queues visible avatars by URL and skips avatars outside the viewport', () => {
            const visibility = new Map<Element, (visible: boolean) => void>();
            window.IntersectionObserver = jest.fn((callback) => ({
                observe: (image: Element) => visibility.set(image, (isIntersecting) => callback([{isIntersecting}])),
                disconnect: jest.fn(),
            })) as unknown as typeof IntersectionObserver;

            const first = Client4.getProfilePictureUrl('first', 123);
            const second = Client4.getProfilePictureUrl('second', 123);
            const third = Client4.getProfilePictureUrl('third', 123);
            render(withIntl(
                <>
                    <Avatar url={first}/>
                    <Avatar url={second}/>
                    <Avatar url={second}/>
                    <Avatar url={third}/>
                </>,
            ));

            const [a, b, c, d] = screen.getAllByRole('img');
            expect(a).not.toHaveAttribute('src');
            act(() => {
                visibility.forEach((notify) => notify(true));
                visibility.get(d)!(false);
            });
            expect(a).toHaveAttribute('src', first);
            expect(b).not.toHaveAttribute('src');
            act(() => jest.advanceTimersByTime(150));
            expect(b).toHaveAttribute('src', second);
            expect(c).toHaveAttribute('src', second);
            act(() => jest.runAllTimers());
            expect(d).not.toHaveAttribute('src');

            fireEvent.load(b);
            const cached = render(withIntl(<Avatar url={second}/>));
            expect(cached.container.querySelector('img')).toHaveAttribute('src', second);
        });

        test.each([0, 123456])('retries the original profile once before falling back (update %i)', (update) => {
            const url = Client4.getProfilePictureUrl('userid123', update);
            render(withIntl(<Avatar url={url}/>));
            const avatar = screen.getByRole('img') as HTMLImageElement;
            const setSrc = jest.spyOn(avatar, 'src', 'set');

            fireEvent.error(avatar);
            fireEvent.error(avatar);
            expect(setSrc).not.toHaveBeenCalled();
            jest.advanceTimersByTime(1000);
            expect(setSrc).toHaveBeenCalledTimes(1);
            expect(setSrc).toHaveBeenCalledWith(url);

            fireEvent.error(avatar);
            expect(avatar).toHaveAttribute('src', Client4.getDefaultProfilePictureUrl('userid123'));
            fireEvent.error(avatar);
            jest.runAllTimers();
            expect(setSrc).toHaveBeenCalledTimes(2);
        });

        test('does not retry an obsolete image after a user change or unmount', () => {
            const first = Client4.getProfilePictureUrl('first', 123);
            const second = Client4.getProfilePictureUrl('second', 123);
            const {rerender, unmount} = render(withIntl(<Avatar url={first}/>));
            const avatar = screen.getByRole('img') as HTMLImageElement;
            fireEvent.error(avatar);
            rerender(withIntl(<Avatar url={second}/>));
            jest.runAllTimers();
            expect(avatar).toHaveAttribute('src', second);

            const setSrc = jest.spyOn(avatar, 'src', 'set');
            fireEvent.error(avatar);
            unmount();
            jest.runAllTimers();
            expect(setSrc).not.toHaveBeenCalled();
        });
    });

    test('should handle image load error with bot icon fallback', () => {
        const botAvatarUrl = 'https://example.com/bot-avatar.png';

        render(withIntl(
            <Avatar url={botAvatarUrl}/>,
        ));

        const avatar = screen.getByRole('img') as HTMLImageElement;
        const initialSrc = avatar.src;

        fireEvent.error(avatar);

        expect(avatar.src).not.toBe(initialSrc);
        expect(avatar.src).toBe(new URL(BotDefaultIcon, window.location.href).href);
    });

    test('should not change src if already using fallback image', () => {
        const userAvatarUrl = `${Client4.getUsersRoute()}/userid123/image/default`;

        render(withIntl(
            <Avatar url={userAvatarUrl}/>,
        ));

        const avatar = screen.getByRole('img') as HTMLImageElement;
        const initialSrc = avatar.src;

        fireEvent.error(avatar);

        // Should not change src if it's already the fallback
        expect(avatar.src).toBe(initialSrc);
    });

    test('should still render an img element after image load error', () => {
        render(withIntl(
            <Avatar url='test-url'/>,
        ));

        const avatar = screen.getByRole('img') as HTMLImageElement;

        fireEvent.error(avatar);

        expect(screen.getByRole('img')).toBeInTheDocument();
    });

    describe('getAvatarWidth', () => {
        test('should return correct width for xxs size', () => {
            expect(getAvatarWidth('xxs')).toBe('16px');
        });

        test('should return correct width for xs size', () => {
            expect(getAvatarWidth('xs')).toBe('20px');
        });

        test('should return correct width for sm size', () => {
            expect(getAvatarWidth('sm')).toBe('24px');
        });

        test('should return correct width for md size', () => {
            expect(getAvatarWidth('md')).toBe('32px');
        });

        test('should return correct width for lg size', () => {
            expect(getAvatarWidth('lg')).toBe('36px');
        });

        test('should return correct width for xl size', () => {
            expect(getAvatarWidth('xl')).toBe('50px');
        });

        test('should return correct width for xl-custom-GM size', () => {
            expect(getAvatarWidth('xl-custom-GM')).toBe('72px');
        });

        test('should return correct width for xl-custom-DM size', () => {
            expect(getAvatarWidth('xl-custom-DM')).toBe('96px');
        });

        test('should return correct width for xxl size', () => {
            expect(getAvatarWidth('xxl')).toBe('128px');
        });

        test('should return inherit for inherit size', () => {
            expect(getAvatarWidth('inherit')).toBe('inherit');
        });
    });
});
