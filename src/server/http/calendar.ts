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

function parseOptionalIntParam(raw: string | null, label: string): number | undefined {
  if (raw === null) {
    return undefined;
  }
  if (!/^\d+$/.test(raw)) {
    fail(`Invalid ${label}.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    fail(`Invalid ${label}.`);
  }
  return value;
}

function parseListActivitiesQuery(url: URL): ActivityListQuery {
  if (url.searchParams.has('offset')) {
    fail('Invalid query parameter: offset is not supported.');
  }
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const cursor = url.searchParams.get('cursor');
  const snapshot = parseOptionalIntParam(url.searchParams.get('snapshot'), 'snapshot');
  const limit = parseOptionalIntParam(url.searchParams.get('limit'), 'limit');
  return parse(activityListSchema, {
    ...(from !== null ? { from } : {}),
    ...(to !== null ? { to } : {}),
    ...(cursor !== null ? { cursor } : {}),
    ...(snapshot !== undefined ? { snapshot } : {}),
    ...(limit !== undefined ? { limit } : {}),
  });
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
  const cached = await conditionalNotModified(request, calendar, (revision) =>
    calendar.overviewCacheTag(month, revision),
  );
  if (cached) {
    return cached;
  }
  const overview = await calendar.readOverview(month);
  return json(overview, 200, { ETag: calendar.overviewCacheTag(month, overview.snapshot) });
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
