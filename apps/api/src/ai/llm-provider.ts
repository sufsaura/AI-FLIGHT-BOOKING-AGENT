import type { AppConfig } from '../config/config';
import { AnthropicLlmClient, type LlmClient, UnconfiguredLlmClient } from './llm-client';
import { OfflineLlmClient } from './offline-llm-client';

/**
 * Chooses the model provider from configuration. The paid Anthropic adapter is only built when
 * the config explicitly selects it AND records founder authorization; config validation refuses
 * any other combination. A stray ANTHROPIC_API_KEY never causes a paid call.
 */
export function createLlmClient(c: Pick<AppConfig, 'AI_PROVIDER' | 'AI_LIVE_CALLS_AUTHORIZED' | 'ANTHROPIC_API_KEY' | 'AI_MODEL' | 'AI_EFFORT'>): LlmClient {
  switch (c.AI_PROVIDER) {
    case 'anthropic':
      if (!c.AI_LIVE_CALLS_AUTHORIZED || !c.ANTHROPIC_API_KEY) throw new Error('Live Claude calls are not authorized.');
      return new AnthropicLlmClient(c.ANTHROPIC_API_KEY, c.AI_MODEL, c.AI_EFFORT);
    case 'offline':
      return new OfflineLlmClient();
    default:
      return new UnconfiguredLlmClient();
  }
}
