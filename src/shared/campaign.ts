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

export type CampaignVisit = z.infer<typeof campaignVisit>;
export const browserStep = z.enum([
  'visible10',
  'scroll',
  'depth25',
  'depth50',
  'depth75',
  'depth90',
  'click',
  'hero',
  'bottom',
  'how',
  'signIn',
  'nav',
  'demo',
  'faq',
  'openApp',
  'auth',
  'whatsappClick',
  'whatsappError',
  'registerForm',
  'agreement',
]);
export type BrowserStep = z.infer<typeof browserStep>;
export const campaignMetric = campaignVisit.extend({
  landing: z.literal(true).optional(),
  steps: z.array(browserStep).min(1).max(browserStep.options.length).optional(),
});
export const campaignStep = z.enum([
  ...browserStep.options,
  'engaged',
  'whatsappContact',
  'whatsappApproval',
  'landing',
  'started',
  'whatsapp',
  'telegram',
  'discord',
  'email',
  'contacted',
  'approved',
  'signup',
]);
export type CampaignStep = z.infer<typeof campaignStep>;
