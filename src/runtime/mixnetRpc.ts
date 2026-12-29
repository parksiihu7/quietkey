/**
 * The only RPC transport QuietKey has: RpcClient wired to the mixnet fetch.
 * Every observation is recorded so the routing report can show what actually
 * travelled through the tunnel.
 */
import { RpcClient } from '../core/rpc.ts';
import { OUTBOUND_FLOWS } from '../core/flows.ts';
import type { ChainConfig } from '../core/chains.ts';
import { mixFetchFn } from './tunnel.ts';
import { recorder } from './recorder.ts';

export function flowIdForHost(host: string): string {
  const flow = OUTBOUND_FLOWS.find((f) => f.route === 'mixnet' && f.hosts.includes(host));
  return flow?.id ?? 'rpc-unknown';
}

export interface MixnetRpcOptions {
  timeoutMs?: number;
  maxRetries?: number;
}

export function createMixnetRpc(chain: ChainConfig, options: MixnetRpcOptions = {}): RpcClient {
  return new RpcClient({
    fetchFn: mixFetchFn,
    urls: chain.rpcUrls,
    timeoutMs: options.timeoutMs ?? 60_000,
    maxRetries: options.maxRetries ?? 1,
    onObservation: (obs) => {
      recorder.recordObservation({
        ts: new Date().toISOString(),
        flowId: flowIdForHost(obs.host),
        host: obs.host,
        url: obs.url,
        method: obs.method,
        rpcMethod: obs.rpcMethod,
        route: 'mixnet',
        durationMs: obs.durationMs,
        ok: obs.ok,
        status: obs.status,
        note: obs.note,
      });
    },
  });
}
