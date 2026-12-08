import { t } from '../i18n/register.js';
import type { Activity } from '../api.js';
import { createElement as element } from '../ui/dom.js';
import {
  oneDay,
  dayTarget,
  scoreLabels,
  today,
  iso,
  shift,
  weekStart,
  calendarDate,
  shortDate,
  signed,
  rangeTitle,
  panelKind,
  weekdayNames,
  type Route,
} from './model.js';
export function createCalendarViews({
  events,
  totals,
  routeHref,
}: {
  events: Activity[];
  totals: Map<string, number>;
  routeHref: (route: Route) => string;
}) {
  function destination(route: Route, changes: Partial<Route>, className: string, text = '') {
    const link = element('a', className, text);
    link.href = routeHref({ ...route, ...changes });
    link.dataset.route = '';
    return link;
  }

  function dateLink(date: Date, route: Route) {
    const key = iso(date);
    const total = totals.get(key);
    const selected = key === iso(route.anchor);
    const link = destination(route, { anchor: date, screen: 'journal' }, 'date');
    link.dataset.date = key;
    link.setAttribute(
      'aria-label',
      shortDate(date) +
        (total === undefined ? ', ' + t('no entries') : ', ' + t('points') + ' ' + signed(total)),
    );
    if (key === iso(today)) link.setAttribute('aria-current', 'date');
    if (selected) link.classList.add('selected');
    link.append(element('span', 'date-num', String(date.getUTCDate())));
    if (total !== undefined) {
      link.append(element('span', 'date-points' + (total < 0 ? ' negative' : ''), signed(total)));
    }
    return link;
  }

  function weekNumber(monday: Date) {
    const thursday = shift(monday, 3);
    const firstDay = calendarDate(thursday.getUTCFullYear(), 0, 1);
    return Math.floor((+thursday - +firstDay) / (7 * oneDay)) + 1;
  }

  function weekdayHeadings() {
    const headings = element('div', 'date-grid weekdays');
    for (const name of weekdayNames()) headings.append(element('span', 'weekday', name));
    return headings;
  }

  function renderMonth(route: Route, start: Date, end: Date) {
    const grid = element('div', 'month-grid');
    grid.append(weekdayHeadings());
    for (let monday = weekStart(start); monday <= end; monday = shift(monday, 7)) {
      const row = element('div', 'week-row');
      const anchor =
        monday <= route.anchor && route.anchor <= shift(monday, 6)
          ? route.anchor
          : monday < start
            ? start
            : monday;
      const label = t('Week') + ' ' + rangeTitle('week', monday, shift(monday, 6));
      const bookmark = destination(
        route,
        { view: 'week', anchor, monthAnchor: start, screen: 'period' },
        'week-bookmark',
        String(weekNumber(monday)),
      );
      bookmark.dataset.week = iso(monday);
      bookmark.setAttribute('aria-label', label);
      bookmark.title = label;
      if (route.view === 'week' && +monday === +weekStart(route.anchor))
        bookmark.setAttribute('aria-current', 'true');
      const days = element('div', 'date-grid week-days');
      for (let offset = 0; offset < 7; offset++) {
        const date = shift(monday, offset);
        days.append(
          date < start || date > end ? element('span', 'empty-date') : dateLink(date, route),
        );
      }
      row.append(bookmark, days);
      grid.append(row);
    }
    return grid;
  }

  function appendEvents(route: Route, content: HTMLElement, list: Activity[]) {
    if (!list.length) {
      content.append(element('p', 'panel-note', t('No entries yet.')));
      return;
    }
    let date: string | undefined;
    let rows: HTMLUListElement | undefined;
    for (const event of list) {
      if (event.date !== date) {
        date = event.date;
        if (panelKind(route) !== 'journal')
          content.append(element('h4', 'event-date', shortDate(new Date(date))));
        rows = element('ul', 'event-list');
        content.append(rows);
      }
      const row = element('li', '');
      const link = destination(
        route,
        { anchor: new Date(event.date), screen: 'event', event },
        'event-row',
      );
      link.dataset.event = event.id;
      link.append(
        element('time', 'event-time', event.time),
        element('span', 'event-title', event.title),
        element(
          'span',
          'event-points' + (event.points < 0 ? ' negative' : ''),
          signed(event.points),
        ),
      );
      row.append(link);
      rows?.append(row);
    }
  }

  function renderJournal(route: Route, content: HTMLElement) {
    const date = iso(route.anchor);
    content.append(element('p', 'panel-eyebrow', shortDate(route.anchor)));
    content.append(element('h2', 'panel-title', t('Activity log')));
    appendEvents(
      route,
      content,
      events.filter((event) => event.date === date),
    );
  }

  function renderWeekChart(route: Route, start: Date) {
    const weekdays = weekdayNames();
    const dates = weekdays.map((_, offset) => shift(start, offset));
    const values = dates.map((date: Date) => totals.get(iso(date)));
    const minimum = Math.min(0, ...values.map((value) => value ?? 0));
    const maximum = Math.max(dayTarget * 1.15, ...values.map((value) => value ?? 0));
    const position = (value: number) => ((value - minimum) / (maximum - minimum)) * 100;
    const zero = position(0);
    const chart = element('div', 'week-chart');
    chart.setAttribute('role', 'group');
    chart.setAttribute('aria-label', t('Daily points, daily target 20'));
    chart.style.setProperty('--target-line', position(dayTarget) + '%');
    chart.style.setProperty('--zero-line', zero + '%');
    for (const [offset, date] of dates.entries()) {
      const value = values[offset];
      const link = destination(route, { anchor: date, screen: 'journal' }, 'chart-day');
      link.setAttribute(
        'aria-label',
        shortDate(date) +
          (value === undefined ? ', ' + t('no entries') : ', ' + t('points') + ' ' + signed(value)),
      );
      const plot = element('span', 'chart-plot');
      if (value !== undefined) {
        const bar = element('span', 'chart-bar' + (value < 0 ? ' negative' : ''));
        bar.style.bottom = Math.min(zero, position(value)) + '%';
        bar.style.height = Math.abs(position(value) - zero) + '%';
        plot.append(bar);
      }
      link.append(
        plot,
        element('span', 'chart-weekday', weekdays[offset]),
        element('span', 'chart-value', value === undefined ? '—' : signed(value)),
      );
      chart.append(link);
    }
    const figure = element('figure', 'week-figure');
    figure.append(chart, element('figcaption', 'chart-caption', t('Daily target · 20')));
    return figure;
  }

  function renderPeriod(route: Route, content: HTMLElement, start: Date, end: Date) {
    renderStats(route, content, start, end, route.view === 'week' ? 'Week' : 'Month');
    if (route.view === 'week') content.append(renderWeekChart(route, start));
    content.append(element('h3', 'period-events-title', t('Activities')));
    const lower = iso(start);
    const upper = iso(end);
    appendEvents(
      route,
      content,
      events.filter(({ date }) => date >= lower && date <= upper),
    );
  }

  function renderEvent(route: Route, content: HTMLElement) {
    const { event } = route;
    if (!event) return;
    content.append(
      element('p', 'panel-eyebrow', shortDate(route.anchor) + ' · ' + event.time),
      element('h2', 'panel-title', event.title),
      element(
        'span',
        'event-points detail-points' + (event.points < 0 ? ' negative' : ''),
        signed(event.points),
      ),
    );
    for (const [label, value] of [
      ['Context', event.context],
      ['Description', event.description],
    ] as const) {
      if (!value) continue;
      const field = element('section', 'event-field');
      field.append(element('h3', '', t(label)), element('p', '', value));
      content.append(field);
    }
  }

  function renderStats(
    route: Route,
    content: HTMLElement,
    start: Date,
    end: Date,
    title = 'Statistics',
  ) {
    const lower = iso(start);
    const upper = iso(end);
    let total = 0;
    for (const [date, points] of totals) {
      if (date >= lower && date <= upper) total += points;
    }
    const target = ((+end - +start) / oneDay + 1) * dayTarget;
    const score = element('p', 'score', String(total).replace('-', '−'));
    score.append(element('span', '', ' / ' + target));
    content.append(
      element(
        'p',
        'panel-eyebrow',
        rangeTitle(route.view, start, end) +
          (route.view === 'month' ? ' ' + start.getUTCFullYear() : ''),
      ),
      element('h2', 'panel-title', t(title)),
      score,
      element('p', 'panel-note', t(scoreLabels[route.view])),
    );
  }

  return { renderMonth, renderJournal, renderPeriod, renderEvent, renderStats };
}
