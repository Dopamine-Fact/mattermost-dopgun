// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Focusable separators with aria-valuenow are the WAI-ARIA window-splitter widget, which jsx-a11y counts as static.
/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */

import classNames from 'classnames';
import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {useIntl} from 'react-intl';

import type {CalendarSizes, Weekday} from './calendar_sizes';
import {MAX_ROW_HEIGHT, MIN_ROW_HEIGHT, WEEKDAYS, colWeight, resetColumns, resetRow, resizeColumns, resizeRow} from './calendar_sizes';

type ColLine = {left: Weekday; right: Weekday; label: string; x: number; top: number; height: number};
type RowLine = {row: number; y: number; left: number; width: number; height: number};
type Lines = {cols: ColLine[]; rows: RowLine[]; gridWidth: number};
type Drag = {start: number; sizes: CalendarSizes; latest: CalendarSizes};

const NO_LINES: Lines = {cols: [], rows: [], gridWidth: 0};
const COL_KEY_STEP = 0.1;
const ROW_KEY_STEP = 16;

const dayOf = (el: Element) => WEEKDAYS.find((day) => el.classList.contains(`fc-day-${day}`));

// Reads the grid lines of FullCalendar's month view, relative to `root`. Other views get no handles.
function measure(root: HTMLElement): Lines {
    const view = root.querySelector('.fc-dayGridMonth-view');
    const body = view?.querySelector('.fc-daygrid-body');
    if (!view || !body) {
        return NO_LINES;
    }
    const base = root.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    const heads = Array.from(view.querySelectorAll('.fc-col-header-cell'));
    const top = heads[0]?.getBoundingClientRect().top ?? bodyRect.top;
    const cols: ColLine[] = [];
    heads.slice(0, -1).forEach((th, i) => {
        const left = dayOf(th);
        const right = dayOf(heads[i + 1]);
        if (left && right) {
            const x = th.getBoundingClientRect().right - base.left;
            cols.push({left, right, label: th.textContent ?? left, x, top: top - base.top, height: bodyRect.bottom - top});
        }
    });
    const rows = Array.from(body.querySelectorAll('tbody > tr')).map((tr, row) => {
        const rect = tr.getBoundingClientRect();
        const frame = tr.querySelector('.fc-daygrid-day-frame')?.getBoundingClientRect();
        return {row, y: rect.bottom - base.top, left: rect.left - base.left, width: rect.width, height: frame?.height ?? rect.height};
    });
    return {cols, rows, gridWidth: bodyRect.width};
}

type Props = {
    sizes: CalendarSizes;
    visible: readonly Weekday[];

    // `commit` is true once a drag or key press ends, when the sizes should be saved.
    onChange: (sizes: CalendarSizes, commit: boolean) => void;
};

// Drag handles laid over the calendar's grid lines. They sit outside FullCalendar's element, so its own
// mousedown/touchstart listeners (date clicks, event drag-and-drop) never see a resize.
const ResizeHandles = ({sizes, visible, onChange}: Props) => {
    const {formatMessage} = useIntl();
    const ref = useRef<HTMLDivElement>(null);
    const drag = useRef<Drag | null>(null);
    const [lines, setLines] = useState(NO_LINES);
    const [active, setActive] = useState('');

    // Column widths change only through CSS variables, which no observer below sees.
    useLayoutEffect(() => {
        if (ref.current?.parentElement) {
            setLines(measure(ref.current.parentElement));
        }
    }, [sizes, visible]);

    useEffect(() => {
        const root = ref.current?.parentElement;
        if (!root) {
            return undefined;
        }
        let frame = 0;
        const schedule = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => setLines(measure(root)));
        };
        const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
        resize?.observe(root);
        const mutation = new MutationObserver(schedule);
        const calendar = root.querySelector('.fc');
        if (calendar) {
            mutation.observe(calendar, {childList: true, subtree: true});
        }
        return () => {
            cancelAnimationFrame(frame);
            resize?.disconnect();
            mutation.disconnect();
        };
    }, []);

    const total = visible.reduce((sum, day) => sum + colWeight(sizes, day), 0);
    const weightPerPx = lines.gridWidth ? total / lines.gridWidth : 0;

    const startDrag = (e: React.PointerEvent, key: string, start: number) => {
        if (e.button !== 0) {
            return;
        }
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = {start, sizes, latest: sizes};
        setActive(key);
    };

    const moveDrag = (resize: (d: Drag) => CalendarSizes) => {
        if (drag.current) {
            drag.current.latest = resize(drag.current);
            onChange(drag.current.latest, false);
        }
    };

    const endDrag = () => {
        if (drag.current) {
            onChange(drag.current.latest, true);
            drag.current = null;
            setActive('');
        }
    };

    return (
        <div
            ref={ref}
            className='PersonalNotes__resizers'
        >
            {lines.cols.map((line) => {
                const key = `col-${line.left}`;
                return (
                    <div
                        key={key}
                        role='separator'
                        aria-orientation='vertical'
                        aria-label={formatMessage({id: 'personal_notes.resize.column', defaultMessage: 'Resize {day} column'}, {day: line.label})}
                        aria-valuenow={Math.round((colWeight(sizes, line.left) / total) * 100)}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        tabIndex={0}
                        className={classNames('PersonalNotes__resizer PersonalNotes__resizer--col', {active: active === key})}
                        style={{left: line.x, top: line.top, height: line.height}}
                        onPointerDown={(e) => startDrag(e, key, e.clientX)}
                        onPointerMove={(e) => moveDrag((d) => resizeColumns(d.sizes, line.left, line.right, (e.clientX - d.start) * weightPerPx))}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        onDoubleClick={() => onChange(resetColumns(sizes, line.left, line.right), true)}
                        onKeyDown={(e) => {
                            const step = {ArrowLeft: -COL_KEY_STEP, ArrowRight: COL_KEY_STEP}[e.key];
                            if (step) {
                                e.preventDefault();
                                onChange(resizeColumns(sizes, line.left, line.right, step), true);
                            }
                        }}
                    />
                );
            })}
            {lines.rows.map((line) => {
                const key = `row-${line.row}`;
                const height = sizes.rows[line.row] ?? line.height;
                return (
                    <div
                        key={key}
                        role='separator'
                        aria-orientation='horizontal'
                        aria-label={formatMessage({id: 'personal_notes.resize.row', defaultMessage: 'Resize week {number}'}, {number: line.row + 1})}
                        aria-valuenow={Math.round(height)}
                        aria-valuemin={MIN_ROW_HEIGHT}
                        aria-valuemax={MAX_ROW_HEIGHT}
                        tabIndex={0}
                        className={classNames('PersonalNotes__resizer PersonalNotes__resizer--row', {active: active === key})}
                        style={{left: line.left, top: line.y, width: line.width}}
                        onPointerDown={(e) => startDrag(e, key, e.clientY - height)}
                        onPointerMove={(e) => moveDrag((d) => resizeRow(d.sizes, line.row, e.clientY - d.start))}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        onDoubleClick={() => onChange(resetRow(sizes, line.row), true)}
                        onKeyDown={(e) => {
                            const step = {ArrowUp: -ROW_KEY_STEP, ArrowDown: ROW_KEY_STEP}[e.key];
                            if (step) {
                                e.preventDefault();
                                onChange(resizeRow(sizes, line.row, height + step), true);
                            }
                        }}
                    />
                );
            })}
        </div>
    );
};

export default ResizeHandles;
