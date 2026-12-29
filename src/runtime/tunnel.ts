/**
 * Memoised, one-shot Nym mixnet tunnel.
 *
 * `@nymproject/mix-fetch` is imported dynamically so the ~10 MB WASM client is
 * not part of the initial bundle. The tunnel is a singleton per page load: the
 * first caller starts it, concurrent callers await the same promise.
 */
import type { FetchLike } from '../core/rpc.ts';

export type TunnelStatus = 'idle' | 'connecting' | 'ready' | 'failed';

export interface TunnelInfo {
  setupMs: number;
  state: TunnelStatus;
}

type StatusListener = (status: TunnelStatus, detail?: string) => void;

let tunnelPromise: Promise<TunnelInfo> | null = null;
let cachedMixFetch: FetchLike | null = null;
let status: TunnelStatus = 'idle';
let lastError: string | undefined;
const listeners = new Set<StatusListener>();

function setStatus(next: TunnelStatus, detail?: string): void {
  status = next;
  lastError = detail;
  for (const l of listeners) l(next, detail);
}

export function onTunnelStatus(listener: StatusListener): () => void {
  listeners.add(listener);
  listener(status, lastError);
  return () => listeners.delete(listener);
}

export function getTunnelStatus(): { status: TunnelStatus; error?: string } {
  return { status, error: lastError };
}

export function ensureTunnel(): Promise<TunnelInfo> {
  if (!tunnelPromise) {
    setStatus('connecting');
    const started = performance.now();
    tunnelPromise = (async () => {
      const mod = await import('@nymproject/mix-fetch');
      await mod.setupMixTunnel();
      cachedMixFetch = mod.mixFetch as unknown as FetchLike;
      const info: TunnelInfo = { setupMs: Math.round(performance.now() - started), state: 'ready' };
      setStatus('ready');
      return info;
    })().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      setStatus('failed', message);
      // Keep the rejected promise: the tunnel is one-shot per page load.
      throw new Error(`Nym mixnet tunnel failed to start: ${message}`);
    });
  }
  return tunnelPromise;
}

/** Fetch over the mixnet. Waits for the tunnel (fail-closed if it cannot start). */
export async function mixFetchFn(input: string, init?: RequestInit): Promise<Response> {
  await ensureTunnel();
  if (!cachedMixFetch) throw new Error('mixnet tunnel is not ready');
  return cachedMixFetch(input, init);
}
