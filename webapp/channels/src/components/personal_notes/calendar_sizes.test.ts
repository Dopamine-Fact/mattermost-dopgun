// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import type {CalendarSizes} from './calendar_sizes';
import {MAX_COL_WEIGHT, MIN_COL_WEIGHT, MIN_ROW_HEIGHT, WEEKDAYS, readSizes, resetColumns, resetRow, resizeColumns, resizeRow, sizeVars, writeSizes} from './calendar_sizes';

const empty: CalendarSizes = {cols: {}, rows: {}};

describe('resizeColumns', () => {
    test('the right neighbour absorbs the change, so the pair keeps its total', () => {
        const sizes = resizeColumns(empty, 'mon', 'tue', 0.5);
        expect(sizes.cols).toEqual({mon: 1.5, tue: 0.5});
    });

    test('neither column goes below the minimum', () => {
        expect(resizeColumns(empty, 'mon', 'tue', 5).cols).toEqual({mon: 2 - MIN_COL_WEIGHT, tue: MIN_COL_WEIGHT});
        expect(resizeColumns(empty, 'mon', 'tue', -5).cols).toEqual({mon: MIN_COL_WEIGHT, tue: 2 - MIN_COL_WEIGHT});
    });

    test('neither column goes above the maximum', () => {
        const wide = {cols: {mon: MAX_COL_WEIGHT, tue: 3}, rows: {}};
        expect(resizeColumns(wide, 'mon', 'tue', 1).cols).toEqual({mon: MAX_COL_WEIGHT, tue: 3});
    });

    test('a reset puts both columns back to the default', () => {
        const sizes = resetColumns({cols: {mon: 2, tue: 0.5, wed: 1.2}, rows: {}}, 'mon', 'tue');
        expect(sizes.cols).toEqual({wed: 1.2});
    });
});

describe('resizeRow', () => {
    test('rounds and clamps to the minimum height', () => {
        expect(resizeRow(empty, 2, 150.6).rows).toEqual({2: 151});
        expect(resizeRow(empty, 2, 10).rows).toEqual({2: MIN_ROW_HEIGHT});
    });

    test('a reset removes the row height', () => {
        expect(resetRow({cols: {}, rows: {1: 120, 2: 200}}, 1).rows).toEqual({2: 200});
    });
});

describe('sizeVars', () => {
    test('widths are shares of the visible weekdays only', () => {
        const vars = sizeVars({cols: {mon: 2, sat: 3}, rows: {0: 120}}, WEEKDAYS.slice(0, 5));
        expect(parseFloat(vars['--pn-col-mon'])).toBeCloseTo(100 / 3);
        expect(parseFloat(vars['--pn-col-tue'])).toBeCloseTo(100 / 6);
        expect(vars['--pn-col-sat']).toBeUndefined();
        expect(vars['--pn-row-1']).toBe('120px');
    });

    test('default weights give equal columns', () => {
        const vars = sizeVars(empty, WEEKDAYS);
        expect(new Set(WEEKDAYS.map((day) => vars[`--pn-col-${day}`])).size).toBe(1);
    });
});

describe('readSizes / writeSizes', () => {
    beforeEach(() => localStorage.clear());

    test('round-trips per user', () => {
        writeSizes('me', {cols: {fri: 1.5}, rows: {3: 200}});
        expect(readSizes('me')).toEqual({cols: {fri: 1.5}, rows: {3: 200}});
        expect(readSizes('other')).toEqual(empty);
    });

    test('drops invalid entries and clamps out-of-range ones', () => {
        localStorage.setItem('personal_notes_sizes_me', JSON.stringify({cols: {mon: 'wide', tue: 99, xyz: 2}, rows: {9: 100, 1: 5}}));
        expect(readSizes('me')).toEqual({cols: {tue: MAX_COL_WEIGHT}, rows: {1: MIN_ROW_HEIGHT}});
    });

    test('a corrupt value falls back to defaults', () => {
        localStorage.setItem('personal_notes_sizes_me', '{not json');
        expect(readSizes('me')).toEqual(empty);
    });
});
