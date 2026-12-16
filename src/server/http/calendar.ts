import { calendarFormatSchema } from '../../shared/calendar-format.js';
import { listQuery } from './list-query.js';
import { fail } from '../../shared/errors.js';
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
  const tag = calendar.guideCacheTag(guide.version);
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
    fail('Account is unavailable.', 404);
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
    calendar.overviewCacheTag(month, revision, weekStart),
  );
  if (cached) {
    return cached;
  }
  const overview = await calendar.readOverview(month, weekStart);
  return json(overview, 200, {
    ETag: calendar.overviewCacheTag(month, overview.snapshot, weekStart),
  });
}

export async function listActivities(request: Request, calendar: Calendar) {
  const query = parseListActivitiesQuery(new URL(request.url));
  if (!query.cursor && query.snapshot === undefined) {
    const cached = await conditionalNotModified(request, calendar, (revision) =>
      calendar.eventsCacheTag({ from: query.from, to: query.to, limit: query.limit, revision }),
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
          ETag: calendar.eventsCacheTag({
            from: query.from,
            to: query.to,
            limit: query.limit,
            revision: page.snapshot,
          }),
        };
  return json(page, 200, headers);
}
