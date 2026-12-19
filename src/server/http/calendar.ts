import { calendarFormatSchema, type WeekStart } from '../../shared/calendar-format.js';
import { listQuery } from './list-query.js';
import { failCode } from '../../shared/errors.js';
import { parse } from '../../shared/schemas.js';
import { json, notModified, readBody } from './responses.js';
import { Calendar } from '../use-cases/calendar.js';
import {
  activityId,
  activityCreateSchema,
  activityListSchema,
  activityUpdateSchema,
  activityVersionSchema,
  calendarMonth,
  guideUpdateSchema,
  type ActivityListQuery,
} from '../core/calendar-input.js';

function guideCacheTag(calendar: Calendar, version: number): string {
  return JSON.stringify(`rubric-${calendar.userId}-${version}`);
}

function overviewCacheTag(
  calendar: Calendar,
  month: string,
  revision: number,
  weekStart: WeekStart = 'monday',
): string {
  return JSON.stringify(`calendar-${calendar.userId}-${month}-${weekStart}-${revision}`);
}

function eventsCacheTag(
  calendar: Calendar,
  params: {
    from?: string | undefined;
    to?: string | undefined;
    limit: number;
    revision: number;
  },
): string {
  return JSON.stringify(
    `events-${calendar.userId}-${params.from ?? ''}-${params.to ?? ''}-${params.limit}-${params.revision}`,
  );
}

export async function saveGuide(request: Request, calendar: Calendar) {
  const input = await readBody(request);
  return json(await calendar.saveGuide(parse(guideUpdateSchema, input)));
}

export async function createActivity(request: Request, calendar: Calendar) {
  const input = await readBody(request);
  const event = await calendar.createActivity(parse(activityCreateSchema, input));
  return json({ event }, 201);
}

export async function readActivity(id: string, calendar: Calendar) {
  const event = await calendar.getActivity(activityId(id));
  return json({ event });
}

export async function updateActivity(request: Request, id: string, calendar: Calendar) {
  const input = await readBody(request);
  const { version, ...changes } = parse(activityUpdateSchema, input);
  const event = await calendar.updateActivity({ id: activityId(id), version, changes });
  return json({ event });
}

export async function deleteActivity(id: string, version: string | undefined, calendar: Calendar) {
  const parsedVersion = version && /^\d+$/.test(version) ? Number(version) : NaN;
  const input = parse(activityVersionSchema, { id: activityId(id), version: parsedVersion });
  await calendar.deleteActivity(input);
  return json({ ok: true });
}

export async function readGuide(request: Request, calendar: Calendar) {
  const guide = await calendar.getGuide();
  const tag = guideCacheTag(calendar, guide.version);
  if (request.headers.get('If-None-Match') === tag) {
    return notModified(tag);
  }
  return json(guide, 200, { ETag: tag });
}

function parseListActivitiesQuery(url: URL): ActivityListQuery {
  return parse(activityListSchema, listQuery(url));
}

async function conditionalNotModified(
  request: Request,
  calendar: Calendar,
  tagForRevision: (revision: number) => string,
): Promise<Response | null> {
  const requested = request.headers.get('If-None-Match');
  if (!requested) {
    return null;
  }
  const revision = await calendar.readRevision();
  if (revision === undefined) {
    failCode('ACCOUNT_UNAVAILABLE', 404, undefined, 'Account is unavailable.');
  }
  const tag = tagForRevision(revision);
  return requested === tag ? notModified(tag) : null;
}

export async function readCalendarOverview(request: Request, calendar: Calendar) {
  const url = new URL(request.url);
  const month = calendarMonth(url.searchParams.get('month'));
  // Old and background tabs can still render Monday weeks after a preference change.
  const weekStart = parse(
    calendarFormatSchema.shape.weekStart,
    url.searchParams.get('weekStart') ?? 'monday',
  );
  const cached = await conditionalNotModified(request, calendar, (revision) =>
    overviewCacheTag(calendar, month, revision, weekStart),
  );
  if (cached) {
    return cached;
  }
  const overview = await calendar.readOverview(month, weekStart);
  return json(overview, 200, {
    ETag: overviewCacheTag(calendar, month, overview.snapshot, weekStart),
  });
}

export async function listActivities(request: Request, calendar: Calendar) {
  const query = parseListActivitiesQuery(new URL(request.url));
  if (!query.cursor && query.snapshot === undefined) {
    const cached = await conditionalNotModified(request, calendar, (revision) =>
      eventsCacheTag(calendar, { from: query.from, to: query.to, limit: query.limit, revision }),
    );
    if (cached) {
      return cached;
    }
  }
  const page = await calendar.listActivities(query);
  const headers =
    query.cursor || query.snapshot !== undefined
      ? undefined
      : {
          ETag: eventsCacheTag(calendar, {
            from: query.from,
            to: query.to,
            limit: query.limit,
            revision: page.snapshot,
          }),
        };
  return json(page, 200, headers);
}
