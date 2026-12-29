/**
 * Bridge between the wallet page and the isolated direct-baseline bench page
 * (bench.html) over a same-origin BroadcastChannel. The bench has no wallet
 * code and no keys: the wallet page hands it already-signed testnet raw
 * transactions and it only times direct (clearnet) requests.
 */
import type { Hex } from '../core/wallet.ts';

export const BENCH_CHANNEL = 'quietkey-bench';
export const BENCH_PAGE = './bench.html';

export interface BenchRunRequest {
  rpcUrl: string;
  address: Hex;
  tokenAddress: Hex;
  runs: number;
  signedRawTxs: Hex[];
  timeoutMs: number;
}

export interface BenchRow {
  id: string;
  runsMs: number[];
  notes: string[];
}

interface BenchMessage {
  type: 'ready' | 'ping' | 'run' | 'result' | 'error';
  id?: string;
  payload?: BenchRunRequest;
  rows?: BenchRow[];
  warmupMs?: number | null;
  message?: string;
}

export async function runDirectBenchmark(
  request: BenchRunRequest,
  timeoutMs = 240_000,
  existingWindow?: Window | null,
): Promise<{ rows: BenchRow[]; warmupMs: number | null }> {
  const channel = new BroadcastChannel(BENCH_CHANNEL);
  // Prefer the window the caller opened synchronously inside the click handler
  // (pop-up blockers only allow window.open during a user gesture).
  const benchWindow = existingWindow && !existingWindow.closed ? existingWindow : window.open(BENCH_PAGE, 'quietkey-bench');
  if (!benchWindow) {
    channel.close();
    throw new Error('The bench page window was blocked by the browser. Allow pop-ups for this site and retry.');
  }

  try {
    // Wait for the bench page to announce readiness (re-ping until it does).
    await new Promise<void>((resolve, reject) => {
      const deadline = Date.now() + 25_000;
      const pingTimer = setInterval(() => {
        if (Date.now() > deadline) {
          clearInterval(pingTimer);
          reject(new Error('The bench page did not become ready within 25 s.'));
          return;
        }
        channel.postMessage({ type: 'ping' } satisfies BenchMessage);
      }, 500);
      channel.onmessage = (event: MessageEvent<BenchMessage>) => {
        if (event.data?.type === 'ready') {
          clearInterval(pingTimer);
          resolve();
        }
      };
      channel.postMessage({ type: 'ping' } satisfies BenchMessage);
    });

    const id = crypto.randomUUID();
    const result = await new Promise<{ rows: BenchRow[]; warmupMs: number | null }>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Direct baseline timed out.')), timeoutMs);
      channel.onmessage = (event: MessageEvent<BenchMessage>) => {
        const msg = event.data;
        if (!msg || msg.id !== id) return;
        if (msg.type === 'result' && msg.rows) {
          clearTimeout(timer);
          resolve({ rows: msg.rows, warmupMs: msg.warmupMs ?? null });
        } else if (msg.type === 'error') {
          clearTimeout(timer);
          reject(new Error(msg.message ?? 'bench error'));
        }
      };
      channel.postMessage({ type: 'run', id, payload: request } satisfies BenchMessage);
    });
    return result;
  } finally {
    channel.close();
    try {
      benchWindow.close();
    } catch {
      /* window may already be closed */
    }
  }
}
