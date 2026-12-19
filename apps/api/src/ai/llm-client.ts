import Anthropic from '@anthropic-ai/sdk';

/**
 * Minimal model-facing types. Content blocks are passed back to the model exactly as received
 * (including thinking blocks), which the API requires for multi-turn tool use.
 */
export type ContentBlock =
  | { type: 'text'; text: string; [k: string]: unknown }
  | { type: 'tool_use'; id: string; name: string; input: unknown; [k: string]: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean }
  | { type: string; [k: string]: unknown };

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string | ContentBlock[];
}

export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface LlmRequest {
  system: { stable: string; dynamic: string };
  tools: ToolDefinition[];
  messages: ChatMessage[];
}

export interface LlmResponse {
  content: ContentBlock[];
  stopReason: 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'pause_turn' | string;
}

/** What the customer and the founder are told about the model behind the assistant. */
export interface AiProviderInfo {
  id: 'offline' | 'anthropic' | 'none' | 'scripted';
  /** True only when a real hosted model answers. Offline mode must never claim this. */
  live: boolean;
  label: string;
}

/**
 * Provider adapter. The assistant service only talks to this interface, so the offline provider,
 * the scripted test model and (later, once authorized) the Anthropic API are interchangeable.
 */
export interface LlmClient {
  readonly configured: boolean;
  readonly info: AiProviderInfo;
  create(req: LlmRequest): Promise<LlmResponse>;
}

export const LLM_CLIENT = Symbol('LLM_CLIENT');

/**
 * Claude via the Anthropic API. PAID SERVICE: dormant until the founder separately authorizes it.
 * Only created when AI_PROVIDER=anthropic and AI_LIVE_CALLS_AUTHORIZED=true (see createLlmClient).
 */
export class AnthropicLlmClient implements LlmClient {
  readonly configured = true;
  readonly info: AiProviderInfo = { id: 'anthropic', live: true, label: 'Claude (Anthropic API)' };
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string,
    private readonly effort: 'low' | 'medium' | 'high',
  ) {
    this.client = new Anthropic({ apiKey });
  }

  async create(req: LlmRequest): Promise<LlmResponse> {
    // Beta endpoint for server-side refusal fallbacks; adaptive thinking; prompt caching on the
    // stable system prompt (tools + policy), with today's date in a separate uncached block.
    const params = {
      model: this.model,
      max_tokens: 16000,
      thinking: { type: 'adaptive' },
      output_config: { effort: this.effort },
      system: [
        { type: 'text', text: req.system.stable, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: req.system.dynamic },
      ],
      tools: req.tools,
      messages: req.messages,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    };
    const res = (await this.client.beta.messages.create(params as never)) as unknown as {
      content: ContentBlock[];
      stop_reason: string;
    };
    return { content: res.content, stopReason: res.stop_reason };
  }
}

/** Used when no API key is configured: the assistant says it is unavailable instead of guessing. */
export class UnconfiguredLlmClient implements LlmClient {
  readonly configured = false;
  readonly info: AiProviderInfo = { id: 'none', live: false, label: 'AI assistant switched off' };
  async create(): Promise<LlmResponse> {
    throw new Error('AI model is not configured');
  }
}

/** Deterministic model for automated tests: returns queued responses in order. */
export class ScriptedLlmClient implements LlmClient {
  readonly configured = true;
  readonly info: AiProviderInfo = { id: 'scripted', live: false, label: 'Scripted test model' };
  readonly requests: LlmRequest[] = [];
  constructor(private readonly script: Array<(req: LlmRequest) => LlmResponse>) {}
  async create(req: LlmRequest): Promise<LlmResponse> {
    this.requests.push(JSON.parse(JSON.stringify(req)));
    const next = this.script.shift();
    if (!next) throw new Error('ScriptedLlmClient: no more scripted responses');
    return next(req);
  }
}
