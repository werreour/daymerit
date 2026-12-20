import { prompts } from '#prompts';
export { systemPrompt } from './system-prompt.js';
import { z } from 'zod';
import { readBoundedBytes } from '../../../shared/bytes.js';
import { sliceSafe } from '../../../shared/text.js';
import type {
  Ai,
  ClassifyIntroduction,
  IntroductionAi,
  ModelItem,
  ModelResponse,
  Routing,
} from './ai-types.js';
import { changeClaims, introductionIntent, modelResponse, routeSchema } from './ai-types.js';
import type { SelectTranscript } from './transcription.js';
import { buildSummarizeInput } from './state-budget.js';
import { advertisedBotTools, toStrictJsonSchema } from './tool-definitions.js';

const XAI_RESPONSES_URL = 'https://api.x.ai/v1/responses';
const XAI_TIMEOUT_MS = 60_000;
const SUMMARY_MAX_LENGTH = 3500;
export const DEFAULT_XAI_MODEL = 'grok-4.7';
export const DEFAULT_XAI_ROUTER_MODEL = 'grok-4.20-0309-non-reasoning';
export const MAX_AI_RESPONSE_BYTES = 256_000;

const messengerAnswer = z.strictObject({
  reply: z
    .string()
    .trim()
    .min(1)
    .describe(
      'This ends the turn. Give the complete answer or a necessary clarification. Never promise a future lookup. Use a tool first if data is needed.',
    ),
  destinations: z
    .array(z.string())
    .transform((keys) => keys.slice(0, 3))
    .catch([])
    .meta({ maxItems: 3 })
    .describe(
      'For a link request list the destination keys, even when nothing changed. Use only a calendar date YYYY-MM-DD, rubric or settings. Otherwise use [].',
    ),
  claimedChanges: changeClaims.describe(
    'List each change your reply says you completed in this turn, once per event or setting. Use the individual operations for a batch. Include every claim even if a tool was skipped. Use [] for questions, suggestions and past history.',
  ),
});
const messengerFormat = {
  type: 'json_schema',
  name: 'messenger_answer',
  strict: true,
  schema: toStrictJsonSchema(messengerAnswer),
};

const SCOPE_ROUTE_FORMAT = {
  type: 'json_schema',
  name: 'scope_route',
  strict: true,
  schema: toStrictJsonSchema(routeSchema),
};

export interface XaiOptions {
  key: string;
  model?: string;
  routerModel?: string;
  fetcher?: typeof fetch;
  onResponse?: (payload: unknown) => Promise<void>;
  beforeRequest?: () => Promise<void>;
}

export const tools = advertisedBotTools;

export function outputText(response: ModelResponse): string {
  return response.output
    .filter((item) => item.type === 'message')
    .flatMap((item) => (Array.isArray(item.content) ? item.content : []))
    .filter((item) => item.type === 'output_text')
    .map((item) => item.text || '')
    .join('\n');
}

function buildRouteInput(input: Parameters<Ai['route']>[0]): string {
  return JSON.stringify({
    threads: input.threads.map((thread) => ({
      id: thread.id,
      language: thread.language,
      summary: sliceSafe(thread.summary || '', 1000),
    })),
    recent: input.recent.map((entry) => ({
      user_text: sliceSafe(entry.user_text, 1000),
      reply: sliceSafe(entry.reply, 500),
    })),
    message: input.message,
    preferredLanguage: input.preferredLanguage,
  });
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    /* Best-effort stream cleanup on rejected or oversized responses. */
  }
}

async function readJsonResponse(response: Response, maxBytes: number): Promise<unknown> {
  const contentLength = Number(response.headers.get('Content-Length') || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await cancelBody(response);
    throw Error('AI response is too large.');
  }
  const reader = response.body?.getReader();
  if (!reader) {
    throw Error('AI response body is empty.');
  }
  const bytes = await readBoundedBytes(reader, maxBytes, () => Error('AI response is too large.'));
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
}

const openingSchema = z.strictObject({ hasTask: z.boolean() });

function openingClassification(message: string, previousReply?: string) {
  return {
    instructions: prompts.opening(),
    input: [
      ...(previousReply ? [{ role: 'assistant', content: sliceSafe(previousReply, 2000) }] : []),
      { role: 'user', content: message },
    ],
    text: {
      format: {
        type: 'json_schema',
        name: 'introduction_opening',
        strict: true,
        schema: toStrictJsonSchema(openingSchema),
      },
    },
    max_output_tokens: 80,
  };
}

function introductionClassification(reply: string) {
  return {
    instructions: prompts.confirmation(),
    input: [{ role: 'user', content: reply }],
    text: {
      format: {
        type: 'json_schema',
        name: 'introduction_intent',
        strict: true,
        schema: toStrictJsonSchema(introductionIntent),
      },
    },
    max_output_tokens: 80,
  };
}

const transcriptChoice = z.strictObject({ choice: z.enum(['automatic', 'preferred', 'unclear']) });

function transcriptSelector(respond: Ai['respond']): SelectTranscript {
  return async (automatic, preferred) => {
    const response = await respond({
      instructions: prompts.transcript(),
      input: [{ role: 'user', content: JSON.stringify({ automatic, preferred }) }],
      text: {
        format: {
          type: 'json_schema',
          name: 'transcript_choice',
          strict: true,
          schema: toStrictJsonSchema(transcriptChoice),
        },
      },
      max_output_tokens: 80,
    });
    // A completed comparison without a valid choice cannot authorize either transcript.
    try {
      return transcriptChoice.parse(JSON.parse(outputText(response)) as unknown).choice;
    } catch {
      return 'unclear';
    }
  };
}

function messengerResponder(
  respond: (options: Record<string, unknown>) => Promise<ModelResponse>,
): Ai['respond'] {
  return async (options, mode) => {
    if (mode !== 'messenger') {
      return respond(options);
    }
    const result = await respond({ ...options, text: { format: messengerFormat } });
    if (
      result.output.some(
        (item) => item.type === 'function_call' || item.type === 'function_call_output',
      )
    ) {
      return result;
    }
    const { reply, claimedChanges, destinations } = messengerAnswer.parse(
      JSON.parse(outputText(result)) as unknown,
    );
    return {
      claimedChanges,
      output: [
        {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: reply }],
          destinations,
        },
      ],
    };
  };
}

export function createXai({
  key,
  model = 'grok-4.7',
  routerModel = 'grok-4.20-0309-non-reasoning',
  fetcher = fetch,
  onResponse,
  beforeRequest = async () => {},
}: XaiOptions): Ai & IntroductionAi & { selectTranscript: SelectTranscript } {
  async function respond(
    options: Record<string, unknown>,
    selectedModel = model,
  ): Promise<ModelResponse> {
    await beforeRequest();
    const result = await fetcher(XAI_RESPONSES_URL, {
      method: 'POST',
      redirect: 'manual',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: selectedModel,
        store: false,
        ...(selectedModel === model ? { reasoning: { effort: 'low' } } : {}),
        ...options,
      }),
      signal: AbortSignal.timeout(XAI_TIMEOUT_MS),
    });
    if (!result.ok) {
      await cancelBody(result);
      throw Error(`AI request failed (${result.status}).`);
    }
    const payload = await readJsonResponse(result, MAX_AI_RESPONSE_BYTES);
    await onResponse?.(payload);
    const data = modelResponse.parse(payload);
    if (data.status === 'incomplete') {
      throw Error('AI response was incomplete.');
    }
    return data;
  }

  async function route(input: Parameters<Ai['route']>[0]): Promise<Routing> {
    const result = await respond(
      {
        instructions: prompts.routing(),
        input: buildRouteInput(input),
        text: {
          format: SCOPE_ROUTE_FORMAT,
        },
        max_output_tokens: 300,
      },
      routerModel,
    );
    const decision = routeSchema.parse(JSON.parse(outputText(result)) as unknown);
    if (decision.threadId && !input.threads.some((thread) => thread.id === decision.threadId)) {
      decision.threadId = null;
    }
    return decision;
  }

  async function summarize(
    previous: string | null,
    current: ModelItem[],
    reply: string,
  ): Promise<string> {
    const result = await respond(
      {
        instructions: prompts.summary(),
        input: buildSummarizeInput(previous, current, reply),
        max_output_tokens: 1200,
      },
      routerModel,
    );
    return sliceSafe(outputText(result), SUMMARY_MAX_LENGTH);
  }

  const classifyIntroduction: ClassifyIntroduction = async (reply) => {
    const response = await respond(introductionClassification(reply), routerModel);
    return introductionIntent.parse(JSON.parse(outputText(response)) as unknown).intent;
  };

  async function hasIntroductionTask(message: string, previousReply?: string) {
    const response = await respond(openingClassification(message, previousReply), routerModel);
    return openingSchema.parse(JSON.parse(outputText(response)) as unknown).hasTask;
  }

  const selectTranscript = transcriptSelector((input) => respond(input, routerModel));
  return {
    respond: messengerResponder(respond),
    route,
    summarize,
    classifyIntroduction,
    hasIntroductionTask,
    selectTranscript,
  };
}
