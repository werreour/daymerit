import * as z from 'zod';
export const campaignTag = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/);
export const campaignVisit = z.object({ tag: campaignTag, visit: z.uuidv4() });
export function tagFromUrl(url: URL) {
  const params = url.searchParams;
  const parsed = campaignTag.safeParse(
    (params.get('utm') ?? params.get('utm_campaign') ?? params.get('utm_source'))?.toLowerCase(),
  );
  return parsed.success ? parsed.data : null;
}
