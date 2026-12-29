/**
 * Isolated direct-baseline bench page (bench.html).
 * Receives a timing request from the wallet page over BroadcastChannel and runs
 * the same timed flows with native fetch (clearnet) for the "without mixnet"
 * column of the latency table. No wallet code, no keys.
 */
import './styles.css';
import { RpcClient } from './core/rpc.ts';
import { measureTimedFlows } from './core/measure.ts';
import { TIMED_FLOWS } from './core/latency.ts';
import { BENCH_CHANNEL, type BenchRunRequest, type BenchRow } from './runtime/benchBridge.ts';

const statusEl = document.getElementById('bench-status');
const tableEl = document.getElementById('bench-table');

function setStatus(text: string): void {
  if (statusEl) statusEl.textContent = text;
}

function render(rows: BenchRow[], warmupMs: number | null): void {
  if (!tableEl) return;
  const lines = rows.map((r) => {
    const flow = TIMED_FLOWS.find((f) => f.id === r.id);
    return `<tr><td>${flow ? flow.label : r.id}</td><td>${r.runsMs.join(', ') || 'n/a'}</td><td>${r.notes.join('; ') || '—'}</td></tr>`;
  });
  tableEl.innerHTML = `<p class="muted">Warm-up (eth_blockNumber): ${warmupMs ?? 'n/a'} ms</p><table><thead><tr><th>Flow</th><th>Direct runs (ms)</th><th>Notes</th></tr></thead><tbody>${lines.join('')}</tbody></table>`;
}

const channel = new BroadcastChannel(BENCH_CHANNEL);

function announceReady(): void {
  channel.postMessage({ type: 'ready' });
}

channel.onmessage = (event: MessageEvent) => {
  const msg = event.data as { type?: string; id?: string; payload?: BenchRunRequest };
  if (msg?.type === 'ping') {
    announceReady();
    return;
  }
  if (msg?.type === 'run' && msg.id && msg.payload) {
    void runBenchmark(msg.id, msg.payload);
  }
};

async function runBenchmark(id: string, req: BenchRunRequest): Promise<void> {
  setStatus('Running direct baseline (clearnet)…');
  try {
    const client = new RpcClient({
      fetchFn: (input, init) => window.fetch(input, init),
      urls: [req.rpcUrl],
      timeoutMs: req.timeoutMs,
      maxRetries: 0,
    });
    const result = await measureTimedFlows({
      client,
      runs: req.runs,
      address: req.address,
      tokenAddress: req.tokenAddress,
      rawTxs: req.signedRawTxs,
      onProgress: (line) => setStatus(line),
    });
    const rows: BenchRow[] = result.rows.map((r) => ({ id: r.id, runsMs: r.runsMs, notes: r.notes }));
    channel.postMessage({ type: 'result', id, rows, warmupMs: result.warmupMs });
    render(rows, result.warmupMs);
    setStatus('Done. You can close this tab.');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    channel.postMessage({ type: 'error', id, message });
    setStatus(`Error: ${message}`);
  }
}

announceReady();
