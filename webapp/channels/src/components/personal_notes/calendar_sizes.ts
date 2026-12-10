// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Month-view cell sizes the user drags: column widths as relative weights per weekday (default 1),
// so hiding weekends keeps the weekday ratios, and row heights in px by week row index.

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = typeof WEEKDAYS[number];

export type CalendarSizes = {
    cols: Partial<Record<Weekday, number>>;
    rows: Partial<Record<number, number>>;
};

export const MIN_COL_WEIGHT = 0.3;
export const MAX_COL_WEIGHT = 5;
export const MIN_ROW_HEIGHT = 48;
export const MAX_ROW_HEIGHT = 1000;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export const colWeight = (sizes: CalendarSizes, day: Weekday) => sizes.cols[day] ?? 1;

// Moves `delta` weight from the column right of the line to the one left of it; the pair's total stays put,
// so every other column keeps its width.
export function resizeColumns(sizes: CalendarSizes, left: Weekday, right: Weekday, delta: number): CalendarSizes {
    const a = colWeight(sizes, left);
    const b = colWeight(sizes, right);
    const lo = Math.max(MIN_COL_WEIGHT, (a + b) - MAX_COL_WEIGHT);
    const hi = Math.min(MAX_COL_WEIGHT, (a + b) - MIN_COL_WEIGHT);
    const round = (value: number) => Math.round(value * 1000) / 1000;
    const next = round(clamp(a + delta, lo, Math.max(lo, hi)));
    return {...sizes, cols: {...sizes.cols, [left]: next, [right]: round((a + b) - next)}};
}

export function resetColumns(sizes: CalendarSizes, left: Weekday, right: Weekday): CalendarSizes {
    const cols = {...sizes.cols};
    delete cols[left];
    delete cols[right];
    return {...sizes, cols};
}

export function resizeRow(sizes: CalendarSizes, row: number, height: number): CalendarSizes {
    return {...sizes, rows: {...sizes.rows, [row]: Math.round(clamp(height, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT))}};
}

export function resetRow(sizes: CalendarSizes, row: number): CalendarSizes {
    const rows = {...sizes.rows};
    delete rows[row];
    return {...sizes, rows};
}

// CSS variables consumed by personal_notes.scss: --pn-col-<day> (percent of the grid) and --pn-row-<n> (1-based).
export function sizeVars(sizes: CalendarSizes, visible: readonly Weekday[]): Record<string, string> {
    const total = visible.reduce((sum, day) => sum + colWeight(sizes, day), 0);
    const vars: Record<string, string> = {};
    for (const day of visible) {
        vars[`--pn-col-${day}`] = `${(colWeight(sizes, day) / total) * 100}%`;
    }
    for (const [row, height] of Object.entries(sizes.rows)) {
        vars[`--pn-row-${Number(row) + 1}`] = `${height}px`;
    }
    return vars;
}

const sizesKey = (userId: string) => `personal_notes_sizes_${userId}`;

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function readSizes(userId: string): CalendarSizes {
    const sizes: CalendarSizes = {cols: {}, rows: {}};
    try {
        const stored = JSON.parse(localStorage.getItem(sizesKey(userId)) ?? '{}');
        for (const day of WEEKDAYS) {
            if (isNumber(stored?.cols?.[day])) {
                sizes.cols[day] = clamp(stored.cols[day], MIN_COL_WEIGHT, MAX_COL_WEIGHT);
            }
        }
        for (const [row, height] of Object.entries(stored?.rows ?? {})) {
            if ((/^[0-5]$/).test(row) && isNumber(height)) {
                sizes.rows[Number(row)] = clamp(height, MIN_ROW_HEIGHT, MAX_ROW_HEIGHT);
            }
        }
    } catch {
        // Unavailable storage or a corrupt value: start from the default sizes.
    }
    return sizes;
}

export function writeSizes(userId: string, sizes: CalendarSizes) {
    try {
        localStorage.setItem(sizesKey(userId), JSON.stringify(sizes));
    } catch {
        // Storage can be unavailable (private windows); the sizes just aren't remembered.
    }
}
