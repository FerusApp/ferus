/** One shape for all companies that run open models. The rest of the engine never sees which one it talks to. */

export type HostId = 'venice' | 'nanogpt' | 'redpill' | 'chutes';

export type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | Part[] | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}
export interface ToolShape { type: 'function'; function: { name: string; description: string; parameters: Record<string, unknown> } }

export interface ChatRequest {
  /** The id this host uses for the model. */
  model: string;
  messages: Message[];
  maxTokens: number;
  temperature?: number;
  tools?: ToolShape[];
  json?: boolean;
  /** How much a thinking model may think. */
  effort?: 'none' | 'low' | 'high';
  signal?: AbortSignal;
}
export type ChatEvent = { kind: 'text'; text: string } | { kind: 'thinking'; text: string } | { kind: 'end'; end: ChatEnd };
export interface ChatEnd {
  reason: 'stop' | 'length' | 'tools' | 'filter';
  calls: ToolCall[];
  /** The model name the host says it used. */
  model: string | null;
  /** What the host says it counted. Null when it says nothing. */
  tokensIn: number | null;
  tokensOut: number | null;
}

export type Trouble =
  | 'down' // no connection or 5xx
  | 'slow' // nothing came in time
  | 'broken' // the answer stopped half way
  | 'busy' // 429
  | 'account' // our account there is empty or refused
  | 'refused' // the host does not want this content
  | 'missing' // the host does not have this model any more
  | 'bad'; // our request was wrong

export class HostError extends Error {
  readonly trouble: Trouble;
  readonly host: HostId;
  readonly status: number | null;
  /** Seconds the host asks us to wait. */
  readonly wait: number | null;
  /** What was produced before it went wrong. Some hosts bill for it. */
  made = '';
  constructor(host: HostId, trouble: Trouble, message: string, status: number | null = null, wait: number | null = null) {
    super(message);
    this.name = 'HostError';
    this.host = host;
    this.trouble = trouble;
    this.status = status;
    this.wait = wait;
  }
}

export interface Picture { bytes: Uint8Array; type: string }
export interface Found { title: string; url: string; text: string; date: string | null }
/** A price in pico dollars. */
export interface TokenPrice { in: bigint; out: bigint }

export interface Host {
  readonly id: HostId;
  /** Name people see on a receipt. */
  readonly name: string;
  /** True when plain access to its models may be passed on through our API. */
  readonly resale: boolean;
  chat(r: ChatRequest): AsyncIterable<ChatEvent>;
  /** Current prices per token of every text model this host lists. */
  prices(): Promise<Map<string, TokenPrice>>;
  picture?(r: { model: string; prompt: string; shape: 'square' | 'wide' | 'tall'; signal?: AbortSignal }): Promise<Picture>;
  speak?(r: { model: string; text: string; voice: string; signal?: AbortSignal }): Promise<{ bytes: Uint8Array; type: string }>;
  listen?(r: { model: string; bytes: Uint8Array; type: string; signal?: AbortSignal }): Promise<string>;
  search?(r: { query: string; count: number; signal?: AbortSignal }): Promise<Found[]>;
}
