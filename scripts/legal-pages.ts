import { readFile, writeFile } from 'node:fs/promises';
import { FAVICON_LINKS } from '../src/shared/assets.js';

// Maintained public notices. Content is trusted source text, never user Markdown.
const contact = '<a href="mailto:help@daymerit.io">help@daymerit.io</a>';
const pages = {
  terms: {
    title: 'Terms of use',
    summary: 'An experiment, with a few clear commitments.',
    sections: [
      [
        'About Daymerit',
        `<p>Daymerit is an experimental service for recording activities and reflecting on your days using a scoring guide you control. These terms apply to the hosted website, Telegram bot and assistant connections. Contact Daymerit at ${contact}.</p>`,
      ],
      [
        'An experimental service',
        '<p>Features may change, and the service may have bugs, downtime or incorrect results. We do not guarantee uninterrupted availability, accurate AI output or any particular improvement in productivity. Scores are personal reflections, not a measure of your worth or professional advice.</p><p>These limitations apply only as far as the law permits. Nothing here excludes rights or responsibilities that cannot legally be excluded.</p>',
      ],
      [
        'No warranty and limitation of liability',
        '<p>To the fullest extent permitted by applicable law, Daymerit is provided “as is” and “as available”, without warranties of any kind, express or implied, including merchantability, fitness for a particular purpose and non-infringement.</p><p>To the fullest extent permitted by applicable law, Daymerit and its contributors are not liable for claims, damages or other losses arising from use of, or inability to use, the service, including loss of data, profits or anticipated savings, whether the claim is based in contract, tort or otherwise.</p><p>This does not exclude liability that cannot lawfully be excluded, including fraud, wilful misconduct, death or personal injury caused by negligence where protected by law, or mandatory consumer and data-protection rights. It does not cancel the express export and advance-notice commitments in these terms.</p><p>The application’s source code is licensed under the MIT License. That software license is separate from these terms for the hosted service.</p>',
      ],
      [
        'Your account and connected assistants',
        '<p>Keep your account credentials secure. Only connect Telegram accounts and assistants you trust. An authorized assistant may read or change your calendar and scoring guide within the permissions you grant. You can disconnect assistants in Settings. Review AI-created records and correct mistakes.</p>',
      ],
      [
        'Your content',
        '<p>You keep ownership of your content. You give Daymerit only the permission needed to store, process and display it, and to send relevant information to services you use through Daymerit, as described in the <a href="/privacy">Privacy notice</a>.</p><p>Use the service lawfully. Do not upload content you have no right to share, compromise other accounts, abuse the infrastructure or attempt to bypass access controls. The Telegram assistant is limited to Daymerit activities, records, scoring guides and related help.</p>',
      ],
      [
        'Export and deletion',
        `<p>In Settings → Your data, you can download your activity records, scoring guide and basic account details as Markdown files in a ZIP archive. The download does not include bot conversation history or security records. For a fuller data-access request, account deletion or other privacy requests, write to ${contact}. We may ask you to verify ownership before acting.</p>`,
      ],
      [
        'One month to take your data with you',
        '<p>Before a planned permanent shutdown of Daymerit, or deletion of an account because of inactivity, we will give affected users at least one month’s advance notice to download their data. We will use the account’s available email or Telegram contact. Keep a working contact method linked. If delivery fails, we will try available alternative contact methods; a known failed delivery does not by itself count as notice.</p><p>This notice commitment does not delay a deletion you request, urgent security restrictions or actions legally required sooner. Temporary outages are not a planned permanent shutdown.</p>',
      ],
      [
        'Changes and contact',
        `<p>We will update the date on this page when these terms change and notify affected users of material changes through an available account contact or in the app before they take effect, unless an urgent legal or security requirement prevents advance notice. Questions: ${contact}.</p>`,
      ],
    ],
  },
  privacy: {
    title: 'Privacy notice',
    summary: 'What we keep, why we need it, and what you control.',
    sections: [
      [
        'Who is responsible',
        `<p>Daymerit is responsible for the operation of this service. For privacy questions, data-access requests or account deletion, contact ${contact}.</p>`,
      ],
      [
        'What we store',
        '<ul><li><strong>Account information:</strong> your email address and verification state when provided, linked Telegram identifiers and available profile information, language preferences and password-verification material.</li><li><strong>Your records:</strong> activity dates, times, points, titles, context, descriptions, scoring rules and general instructions.</li><li><strong>Bot conversations:</strong> messages, replies and conversation summaries used to understand follow-ups and carry out your requests, plus operation receipts containing tool arguments and results to prevent duplicate changes.</li><li><strong>Connection and security information:</strong> browser sessions, assistant permissions, authorization records, request identifiers and rate-limit records. Sign-in information can include your IP address, approximate location derived from it, browser, device, language, timezone and screen information. Telegram sign-in notifications can show this information to you.</li><li><strong>Support correspondence:</strong> information you send when asking for help.</li></ul>',
      ],
      [
        'Why we use it',
        '<p>We use this information to provide your calendar and scoring guide, recognize your account, perform the changes you request, maintain conversation context, deliver verification and recovery emails, prevent abuse and respond to support requests.</p><p>Providing the requested service relies on performance of our agreement with you; necessary security, abuse prevention and aggregate service measurement for reliability and improvement rely on legitimate interests; legally required processing relies on legal obligations. Optional connections are enabled at your request and can be disconnected.</p>',
      ],
      [
        'Who receives information',
        '<ul><li><strong>Cloudflare:</strong> hosts the website, backend and database and processes network and security information.</li><li><strong>Resend:</strong> delivers account verification and recovery emails, receiving the recipient address and email contents.</li><li><strong>Telegram:</strong> processes messages and account information when you use the bot or Telegram sign-in.</li><li><strong>xAI:</strong> processes relevant bot messages, conversation context and scoring-guide or activity information to interpret your request and produce a reply. This does not happen merely because you view the calendar. These requests use the API under the provider’s <a href="https://x.ai/legal/terms-of-service-enterprise" rel="noopener noreferrer">API terms</a>. Our requests disable saved response history; this does not guarantee that the provider keeps no safety or operational records.</li><li><strong>Assistants you authorize:</strong> receive information through MCP within their granted permissions and may send changes back. Their providers’ own policies also apply. Disconnecting stops future authorized access; it does not erase copies already received by a provider.</li><li><strong>Fastmail:</strong> hosts our support mailbox and processes correspondence you send to our support address.</li></ul><p>These providers may process information outside your country, including outside the EEA. We do not promise EU-only storage. Contact us for information about the processing locations and transfer safeguards relevant to your request.</p>',
      ],
      [
        'Access and confidentiality',
        '<p>We do not sell your personal data or use your private entries for advertising. We use anonymous, aggregated service statistics, such as request volumes and error counts, to understand how the service is used and improve it. These statistics do not contain private activity text, conversation contents, email addresses, Telegram identifiers or other information that identifies a user. We do not browse private entries for curiosity or use their contents for product analytics. If you report a bug, we may inspect relevant customer data only at your request and with your permission, limited to investigating that issue. We also process data to fulfil your access or deletion requests and carry out necessary maintenance and backups. These operations do not authorize routine human browsing of private entries. Separate human access may be necessary to investigate security incidents or comply with law; it is limited to what is necessary for that purpose.</p><p><strong>Daymerit is not end-to-end encrypted.</strong> The service and the providers needed to carry out a request can process its contents. Authorized operators can technically access stored data. Do not store passwords, secrets or information you are not comfortable sharing with those services.</p>',
      ],
      [
        'Cookies and local storage',
        '<p>We use an essential session cookie to keep you signed in, local browser preferences such as language, and a service worker to cache public application files for fast loading. Private activity records, bot conversations and API responses are not stored in the service-worker cache. No advertising or cross-site tracking cookies are added by the application.</p>',
      ],
      [
        'How long information stays',
        '<p>Activity records, scoring guides and conversation history remain while your account is active unless you delete records or request account deletion. Account and authorization information remains as needed to provide access. Verification and recovery links expire; expiration stops their use and does not mean every related database record is immediately erased. Security records and provider-held data can have separate retention periods.</p><p>Before deleting an account for inactivity, or a planned permanent shutdown, we will give at least one month’s notice to allow export. Inactivity deletion is not currently automated. On a verified deletion request we remove account data from active storage, subject to necessary legal or security retention. Backup and provider-held copies may remain until their applicable retention periods end; they are not a separate source for ordinary product use.</p>',
      ],
      [
        'Your choices and rights',
        `<p>Download your activity records, scoring guide and basic account details in Settings → Your data. You can correct or delete activity records and disconnect assistants or Telegram where another sign-in method remains available.</p><p>Write to ${contact} to request account deletion, access to other personal data, correction, or information about retention. Where applicable, you may also request restriction or portability, object to processing based on legitimate interests, and complain to your local data-protection authority. We may verify account ownership before handling a request. Unlinking Telegram or signing out does not delete the account.</p>`,
      ],
      [
        'Updates',
        `<p>We will update the date on this page when it changes. We will notify affected users before material changes to how their information is used take effect, except where an urgent legal or security requirement prevents advance notice. Questions or concerns: ${contact}.</p>`,
      ],
    ],
  },
} as const;

export async function buildLegalPages() {
  const css = await readFile('src/client/legal.css', 'utf8');
  for (const [slug, page] of Object.entries(pages)) {
    await writeFile(
      `dist/${slug}.html`,
      `<!doctype html>
<html lang="en"><head><meta charset="utf-8">${FAVICON_LINKS}<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>${page.title} · Daymerit</title><style>${css}</style></head>
<body><div class="legal-shell"><header><a class="brand" href="/" aria-label="Daymerit home"><img src="/favicon.svg" width="30" height="30" alt="" aria-hidden="true">Daymerit</a><a href="/"><span aria-hidden="true">←</span> Back to Daymerit</a></header>
<nav aria-label="Legal pages"><a href="/terms" ${slug === 'terms' ? 'aria-current="page"' : ''}>Terms of use</a><a href="/privacy" ${slug === 'privacy' ? 'aria-current="page"' : ''}>Privacy</a></nav>
<main><p class="eyebrow">English · Updated 8 December 2026</p><h1>${page.title}</h1><p class="summary">${page.summary}</p>${page.sections.map(([title, body]) => `<section><h2>${title}</h2>${body}</section>`).join('')}</main>
<footer><span>Daymerit</span>${contact}</footer></div></body></html>`,
    );
  }
}
