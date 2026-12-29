/**
 * JSON-RPC client for BNB Chain nodes.
 *
 * The client only knows the fetch function it is given. QuietKey always hands
 * it the mixnet fetch (thin wrapper around mixFetch); it never holds a clearnet
 * transport, so a mixnet failure is fail-closed by construction: the call throws
 * instead of silently falling back to the user's own IP.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class JsonRpcError extends Error {
  readonly code: number | undefined;
  readonly rpcMethod: string;
  readonly rpcData: unknown;

  constructor(method: string, code: number | undefined, message: string, data?: unknown) {
    super(`JSON-RPC error from ${method}: [${code ?? 'n/a'}] ${message}`);
    this.name = 'JsonRpcError';
    this.rpcMethod = method;
    this.code = code;
    this.rpcData = data;
  }
}

export class TransportError extends Error {
  readonly causeError: unknown;

  constructor(message: string, causeError?: unknown) {
    super(message);
    this.name = 'TransportError';
    this.causeError = causeError;
  }
}

export interface RpcObservation {
  url: string;
  host: string;
  method: string;
  rpcMethod: string;
  durationMs: number;
  ok: boolean;
  status?: number;
  note?: string;
}

export interface RpcClientOptions {
  fetchFn: FetchLike;
  urls: readonly string[];
  /** Per-request bound. Mixnet cold requests take several seconds; default 60 s. */
  timeoutMs?: number;
  /** Retries per endpoint for transport-level failures only. Default 1. */
  maxRetries?: number;
  retryDelayMs?: number;
  onObservation?: (obs: RpcObservation) => void;
}

export interface RpcCallOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Disable retries (used for latency samples so each number is one request). */
  noRetry?: boolean;
}

export interface RpcEnvelope {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params: unknown[];
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function encodeRpcRequest(id: number, method: string, params: readonly unknown[] = []): string {
  const env: RpcEnvelope = { jsonrpc: '2.0', id, method, params: [...params] };
  return JSON.stringify(env);
}

export type ParsedRpcResponse<T> =
  | { ok: true; result: T }
  | { ok: false; error: { code?: number; message: string; data?: unknown } };

export function parseRpcResponse<T>(text: string): ParsedRpcResponse<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new TransportError('response body is not JSON');
  }
  if (typeof raw !== 'object' || raw === null) {
    throw new TransportError('response body is not a JSON-RPC object');
  }
  const obj = raw as { result?: unknown; error?: { code?: number; message?: string; data?: unknown } };
  if (obj.error) {
    return {
      ok: false,
      error: {
        code: obj.error.code,
        message: typeof obj.error.message === 'string' ? obj.error.message : 'unknown JSON-RPC error',
        data: obj.error.data,
      },
    };
  }
  if (!('result' in obj)) {
    throw new TransportError('JSON-RPC response has neither result nor error');
  }
  return { ok: true, result: obj.result as T };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function combineSignals(timeoutMs: number, extra?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!extra) return timeout;
  const maybeAny = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
  if (typeof maybeAny === 'function') return maybeAny([timeout, extra]);
  return timeout;
}

export class RpcClient {
  private nextId = 1;
  private readonly opts: Required<Omit<RpcClientOptions, 'onObservation'>> & Pick<RpcClientOptions, 'onObservation'>;

  constructor(options: RpcClientOptions) {
    if (options.urls.length === 0) throw new Error('RpcClient needs at least one endpoint');
    this.opts = {
      fetchFn: options.fetchFn,
      urls: options.urls,
      timeoutMs: options.timeoutMs ?? 60_000,
      maxRetries: options.maxRetries ?? 1,
      retryDelayMs: options.retryDelayMs ?? 750,
      onObservation: options.onObservation,
    };
  }

  async call<T>(method: string, params: readonly unknown[] = [], callOpts: RpcCallOptions = {}): Promise<T> {
    const timeoutMs = callOpts.timeoutMs ?? this.opts.timeoutMs;
    const retries = callOpts.noRetry ? 0 : this.opts.maxRetries;
    let lastError: unknown;

    for (const url of this.opts.urls) {
      for (let attempt = 0; attempt <= retries; attempt++) {
        const id = this.nextId++;
        const body = encodeRpcRequest(id, method, params);
        const started = performance.now();
        let status: number | undefined;
        try {
          const response = await this.opts.fetchFn(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body,
            signal: combineSignals(timeoutMs, callOpts.signal),
          });
          status = response.status;
          const text = await response.text();
          const durationMs = Math.round(performance.now() - started);
          if (!response.ok) {
            throw new TransportError(`HTTP ${response.status} from ${hostOf(url)}`);
          }
          const parsed = parseRpcResponse<T>(text);
          if (!parsed.ok) {
            const err = new JsonRpcError(method, parsed.error.code, parsed.error.message, parsed.error.data);
            this.observe({
              url,
              host: hostOf(url),
              method: 'POST',
              rpcMethod: method,
              durationMs,
              ok: false,
              status,
              note: `JSON-RPC error ${parsed.error.code ?? ''}: ${parsed.error.message}`.trim(),
            });
            throw err;
          }
          this.observe({
            url,
            host: hostOf(url),
            method: 'POST',
            rpcMethod: method,
            durationMs,
            ok: true,
            status,
          });
          return parsed.result;
        } catch (error) {
          if (error instanceof JsonRpcError) throw error;
          const durationMs = Math.round(performance.now() - started);
          const note = error instanceof Error ? error.message : String(error);
          this.observe({
            url,
            host: hostOf(url),
            method: 'POST',
            rpcMethod: method,
            durationMs,
            ok: false,
            status,
            note,
          });
          lastError = error;
          if (attempt < retries) {
            await sleep(this.opts.retryDelayMs * (attempt + 1));
          }
        }
      }
    }
    const reason = lastError instanceof Error ? lastError.message : String(lastError);
    throw new TransportError(
      `All ${this.opts.urls.length} RPC endpoint(s) failed through the transport (${reason}). QuietKey is fail-closed: it does not fall back to the clearnet.`,
      lastError,
    );
  }

  private observe(obs: RpcObservation): void {
    this.opts.onObservation?.(obs);
  }
}
