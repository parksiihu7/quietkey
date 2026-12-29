/**
 * Shared timed-flow runner used by the browser verification (mixnet path),
 * the isolated direct bench page (direct path) and the Node harness — so all
 * three measure the same three real flows with the same code path.
 */
import { JsonRpcError, RpcClient } from './rpc.ts';
import { TIMED_FLOWS } from './latency.ts';
import { encodeBalanceOf } from './abi.ts';

export interface FlowRunResult {
  id: string;
  runsMs: number[];
  notes: string[];
  ok: boolean;
}

export interface MeasureParams {
  client: RpcClient;
  runs: number;
  /** Address passed to BEP-20 balanceOf. */
  address: `0x${string}`;
  /** BEP-20 contract used for eth_call balanceOf. */
  tokenAddress: `0x${string}`;
  /** One signed raw transaction per run for eth_sendRawTransaction. */
  rawTxs: `0x${string}`[];
  timeoutMs?: number;
  onProgress?: (line: string) => void;
}

export interface MeasureResult {
  warmupMs: number | null;
  rows: FlowRunResult[];
}

export async function measureTimedFlows(params: MeasureParams): Promise<MeasureResult> {
  const { client, runs, address, tokenAddress, rawTxs, onProgress } = params;
  let warmupMs: number | null;
  try {
    const t0 = performance.now();
    await client.call('eth_blockNumber', [], { noRetry: true });
    warmupMs = Math.round(performance.now() - t0);
  } catch {
    warmupMs = null;
  }

  const rows: FlowRunResult[] = TIMED_FLOWS.map((f) => ({ id: f.id, runsMs: [], notes: [], ok: false }));
  for (let fi = 0; fi < TIMED_FLOWS.length; fi++) {
    const flow = TIMED_FLOWS[fi];
    const row = rows[fi];
    if (!flow || !row) continue;
    let okCount = 0;
    let errCount = 0;
    let firstError = '';
    for (let i = 0; i < runs; i++) {
      const started = performance.now();
      try {
        if (flow.id === 'eth_blockNumber') {
          await client.call('eth_blockNumber', [], { noRetry: true });
        } else if (flow.id === 'eth_call:balanceOf') {
          await client.call('eth_call', [{ to: tokenAddress, data: encodeBalanceOf(address) }, 'latest'], { noRetry: true });
        } else {
          const raw = rawTxs[i];
          if (!raw) throw new Error(`no signed transaction prepared for run ${i}`);
          await client.call('eth_sendRawTransaction', [raw], { noRetry: true, timeoutMs: 60_000 });
        }
        row.runsMs.push(Math.round(performance.now() - started));
        okCount++;
      } catch (error) {
        const ms = Math.round(performance.now() - started);
        errCount++;
        if (error instanceof JsonRpcError) {
          // A JSON-RPC error is still a complete request/response round trip.
          row.runsMs.push(ms);
          firstError ||= error.message;
        } else {
          firstError ||= error instanceof Error ? error.message : String(error);
        }
      }
    }
    row.ok = okCount > 0;
    if (errCount > 0) {
      row.notes.push(`${okCount}/${runs} accepted; error: ${firstError.slice(0, 180)}`);
    }
    onProgress?.(`  ${flow.label}: ${row.runsMs.length > 0 ? row.runsMs.join(', ') : 'n/a'} ms`);
  }
  return { warmupMs, rows };
}
