import { requestResponse } from './responses.js';
import { transcribe } from './transcription.js';

export const DEFAULT_XAI_MODEL = 'grok-4.7';
export const DEFAULT_XAI_ROUTER_MODEL = 'grok-4.20-0309-non-reasoning';

export interface XaiClientOptions {
  key: string;
  model?: string;
  routerModel?: string;
  fetcher?: typeof fetch;
  onResponse?: (payload: unknown) => Promise<void>;
  beforeRequest?: () => Promise<void>;
}

export function createXaiClient(options: XaiClientOptions) {
  const { model = DEFAULT_XAI_MODEL, routerModel = DEFAULT_XAI_ROUTER_MODEL } = options;
  return {
    respond: async (input: Record<string, unknown>, selectedModel = model) => {
      await options.beforeRequest?.();
      return requestResponse(options, selectedModel, {
        ...(selectedModel === model ? { reasoning: { effort: 'low' } } : {}),
        ...input,
      });
    },
    routerModel,
    transcribe: (file: File, language?: string) => transcribe(options, file, language),
  };
}
