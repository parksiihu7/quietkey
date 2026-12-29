/**
 * QuietKey Node.js routing-report harness (cross-check for the browser app).
 *
 * Runs the same core code path as the browser (RpcClient over mixFetch,
 * measureTimedFlows, source-IP echo check) and adds the Node-only bypass check:
 * a subscriber on the built-in `net.client.socket` diagnostics channel sees
 * every new TCP connection. Any connection opened in the `app` phase to a host
 * other than the tunnel's own hosts (nym-api + entry gateway) is a bypass.
 *
 * Requires Node.js 22.17+ (22.x) or 24.2+ (24.x) and outbound TCP 9001 to a
 * Nym gateway. Writes reports/routing-report-node.md and .json.
 *
 * Usage: npm run report:node -- [--runs N] [--out DIR]
 */
import dc from 'node:diagnostics_channel';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Socket } from 'node:net';

import { setupMixTunnel, mixFetch, disconnectMixTunnel } from '@nymproject/mix-fetch';
import { BSC_TESTNET } from '../src/core/chains.ts';
import { OUTBOUND_FLOWS } from '../src/core/flows.ts';
import { RpcClient } from '../src/core/rpc.ts';
import { measureTimedFlows } from '../src/core/measure.ts';
import { fetchSourceIp, isIpAddress } from '../src/core/echo.ts';
import { TIMED_FLOWS, emptyLatencyRow, finalizeLatencyRow } from '../src/core/latency.ts';
import { buildRoutingReportJson, buildRoutingReportMarkdown } from '../src/core/report.ts';
import { APP_VERSION } from '../src/core/version.ts';
import { accountFromKey, generateTestnetKey, prepareSignedSelfTransfers } from '../src/core/wallet.ts';
import type { BypassCheckResult, LatencyRow, RoutingReportData, SourceIpCheck } from '../src/core/types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');

function argValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return undefined;
}

const runs = Math.max(1, Number(argValue('--runs') ?? 3) || 3);
const outDir = argValue('--out') ?? join(repoRoot, 'reports');
const chain = BSC_TESTNET;

const [major, minor] = process.versions.node.split('.').map(Number);
const supported = major === 22 ? (minor ?? 0) >= 17 : major === 24 ? (minor ?? 0) >= 2 : (major ?? 0) >= 25;
if (!supported) {
  console.error(
    `Node.js ${process.versions.node} does not publish every socket on net.client.socket. Use 22.17.0+ or 24.2.0+.`,
  );
  process.exit(2);
}

// ---------------------------------------------------------------------------
// Node bypass check: subscribe BEFORE setupMixTunnel().
// ---------------------------------------------------------------------------
interface ConnectionRecord {
  phase: 'setup' | 'app' | 'baseline';
  host: string;
  port: number;
}

type Phase = ConnectionRecord['phase'];
let phase: Phase = 'setup';
const connections: ConnectionRecord[] = [];

const onSocket = (message: unknown): void => {
  const { socket } = message as { socket: Socket & { once: (...a: unknown[]) => void; on: (...a: unknown[]) => void } };
  const openedIn = phase;
  let host: string | undefined;
  let recorded = false;
  socket.once('lookup', (_error: unknown, _address: string, _family: number, name: string) => {
    host = name;
  });
  socket.on('connectionAttempt', (ip: string, port: number) => {
    if (recorded) return;
    recorded = true;
    connections.push({ phase: openedIn, host: host ?? ip, port });
  });
};
dc.subscribe('net.client.socket', onSocket);

// ---------------------------------------------------------------------------
// Tunnel
// ---------------------------------------------------------------------------
const t0 = performance.now();
try {
  await setupMixTunnel();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[quietkey] Could not start the Nym mixnet tunnel after ${Math.round(performance.now() - t0)} ms: ${message}`);
  console.error('[quietkey] The Node harness needs outbound TCP 9001 (entry gateway WebSocket) and 443 (nym-api).');
  console.error('[quietkey] In restricted sandboxes whose egress proxy only allows 443, run the browser app or this harness from an unrestricted network.');
  process.exit(3);
}
const setupMs = Math.round(performance.now() - t0);
console.log(`[quietkey] tunnel ready in ${setupMs} ms (Node ${process.versions.node})`);

const tunnelHosts = new Set(
  connections
    .filter((c) => c.phase === 'setup')
    .map((c) => c.host.replace(/^::ffff:/, '')),
);
console.log(`[quietkey] tunnel hosts: ${[...tunnelHosts].join(', ') || '(none recorded)'}`);

const mixnetFetchFn = (input: string, init?: RequestInit): Promise<Response> => mixFetch(input, init);
const nativeFetchFn = (input: string, init?: RequestInit): Promise<Response> => fetch(input, init);

phase = 'app';

const mixnetRpc = new RpcClient({
  fetchFn: mixnetFetchFn,
  urls: chain.rpcUrls,
  timeoutMs: 90_000,
  maxRetries: 0,
});

async function loadFeeData(rpc: RpcClient): Promise<{ gasPrice: bigint; maxPriorityFeePerGas: bigint; baseFeePerGas: bigint | null }> {
  const gasPrice = BigInt(await rpc.call<string>('eth_gasPrice'));
  let maxPriorityFeePerGas: bigint;
  try {
    maxPriorityFeePerGas = BigInt(await rpc.call<string>('eth_maxPriorityFeePerGas'));
  } catch {
    maxPriorityFeePerGas = gasPrice;
  }
  let baseFeePerGas: bigint | null = null;
  try {
    const block = await rpc.call<{ baseFeePerGas?: string }>('eth_getBlockByNumber', ['latest', false]);
    if (block?.baseFeePerGas) baseFeePerGas = BigInt(block.baseFeePerGas);
  } catch {
    baseFeePerGas = null;
  }
  return { gasPrice, maxPriorityFeePerGas, baseFeePerGas };
}

const account = accountFromKey(generateTestnetKey()); // ephemeral testnet-only key, never stored
const chainId = Number(BigInt(await mixnetRpc.call<string>('eth_chainId')));
const baseNonce = Number(BigInt(await mixnetRpc.call<string>('eth_getTransactionCount', [account.address, 'pending'])));
const fees = await loadFeeData(mixnetRpc);
const priority = fees.maxPriorityFeePerGas > 0n ? fees.maxPriorityFeePerGas : 1_000_000_000n;
const suggestedMaxFee = (fees.baseFeePerGas ?? 0n) * 2n + priority;
const maxFeePerGas = suggestedMaxFee > fees.gasPrice ? suggestedMaxFee : fees.gasPrice;
const signed = await prepareSignedSelfTransfers(account, {
  chainId,
  baseNonce,
  count: runs * 2,
  gas: 21_000n,
  maxFeePerGas,
  maxPriorityFeePerGas: priority,
});
const mixnetRawTxs = signed.slice(0, runs).map((s) => s.raw);
const directRawTxs = signed.slice(runs).map((s) => s.raw);
const tokenAddress = chain.tokens[0]?.address ?? '0x0000000000000000000000000000000000000000';

console.log(`[quietkey] app phase — timing ${TIMED_FLOWS.length} flows × ${runs} runs through the mixnet…`);
const mixnetResult = await measureTimedFlows({
  client: mixnetRpc,
  runs,
  address: account.address,
  tokenAddress,
  rawTxs: mixnetRawTxs,
  onProgress: (line) => console.log(`[quietkey]   mixnet ${line.trim()}`),
});

// Mixnet half of the source-IP check (echo through the tunnel).
let echoService = '';
let mixnetIp: string | null = null;
let mixnetIpError: string | undefined;
for (const service of ['https://api.ipify.org', 'https://icanhazip.com', 'https://checkip.amazonaws.com']) {
  try {
    mixnetIp = await fetchSourceIp(mixnetFetchFn, service, 30_000);
    echoService = service;
    break;
  } catch (error) {
    mixnetIpError = error instanceof Error ? error.message : String(error);
  }
}
if (mixnetIp && !isIpAddress(mixnetIp)) mixnetIp = null;
console.log(`[quietkey] mixnet source IP: ${mixnetIp ?? `n/a (${mixnetIpError ?? 'no echo answered'})`} via ${echoService || 'n/a'}`);

// ---------------------------------------------------------------------------
// Baseline phase: direct requests (echo + latency) — ignored by the bypass check.
// ---------------------------------------------------------------------------
phase = 'baseline';

let directIp: string | null = null;
let directIpError: string | undefined;
if (echoService) {
  try {
    directIp = await fetchSourceIp(nativeFetchFn, echoService, 20_000);
  } catch (error) {
    directIpError = error instanceof Error ? error.message : String(error);
  }
}
console.log(`[quietkey] direct source IP: ${directIp ?? `n/a (${directIpError ?? 'error'})`}`);

const directRpc = new RpcClient({
  fetchFn: nativeFetchFn,
  urls: [chain.rpcUrls[0] ?? ''],
  timeoutMs: 60_000,
  maxRetries: 0,
});
console.log(`[quietkey] baseline phase — timing the same flows directly (without the mixnet)…`);
const directResult = await measureTimedFlows({
  client: directRpc,
  runs,
  address: account.address,
  tokenAddress,
  rawTxs: directRawTxs,
  onProgress: (line) => console.log(`[quietkey]   direct ${line.trim()}`),
});

dc.unsubscribe('net.client.socket', onSocket);

// ---------------------------------------------------------------------------
// Evaluate the bypass check
// ---------------------------------------------------------------------------
const nymApiHost = 'validator.nymtech.net';
const allowedAfterSetup = new Set([...tunnelHosts, nymApiHost]);
const appConnections = connections.filter((c) => c.phase === 'app');
const bypassHosts = new Set(
  appConnections
    .map((c) => c.host.replace(/^::ffff:/, ''))
    .filter((h) => !allowedAfterSetup.has(h)),
);
const baselineCount = connections.filter((c) => c.phase === 'baseline').length;

function groupConnections(list: ConnectionRecord[]): Array<{ host: string; port: number; phase: string; count: number }> {
  const map = new Map<string, { host: string; port: number; phase: string; count: number }>();
  for (const c of list) {
    const key = `${c.phase}|${c.host}|${c.port}`;
    const entry = map.get(key) ?? { host: c.host, port: c.port, phase: c.phase, count: 0 };
    entry.count++;
    map.set(key, entry);
  }
  return [...map.values()];
}

const nodeBypass: BypassCheckResult = {
  mechanism: 'Node.js net.client.socket diagnostics channel (detection only, no enforcement)',
  result: bypassHosts.size === 0 ? 'PASS' : 'FAIL',
  summary:
    bypassHosts.size === 0
      ? `PASS — no new TCP connection to a host other than the tunnel hosts (${[...tunnelHosts].join(', ') || 'n/a'}) opened in the app phase (${appConnections.length} app-phase connection attempt(s)); ${baselineCount} baseline-phase connection(s) ignored`
      : `FAIL — direct connections in the app phase to ${[...bypassHosts].join(', ')}`,
  details: {
    nodeVersion: process.versions.node,
    tunnelHosts: [...tunnelHosts],
    appPhaseConnections: groupConnections(appConnections),
    baselinePhaseConnections: baselineCount,
    bypassHosts: [...bypassHosts],
    allConnections: groupConnections(connections),
  },
  limits: [
    'Sees new TCP connections only: a reused keep-alive socket is not seen (direct baseline runs after the app flows, and only to hosts the app does not route).',
    'Sees no UDP: QUIC and operating-system DNS lookups do not show. The OS DNS lookups of nym-api/gateway hostnames are listed in part 1 by hand.',
    'Allows the tunnel hosts after setup (nym-api refresh connections are not bypasses); a direct app request to those hosts would not be counted.',
    'Sees one thread only: worker threads or child processes have their own channels.',
    'Detects but does not stop: the request has already left when it is recorded; the run fails (exit code 1) when a bypass is found.',
  ],
};

// ---------------------------------------------------------------------------
// Build the report
// ---------------------------------------------------------------------------
const sourceIp: SourceIpCheck = {
  echoService: echoService || 'n/a',
  mixnetIp,
  directIp,
  differ: mixnetIp && directIp ? mixnetIp !== directIp : null,
  ...(mixnetIp ? {} : { mixnetError: mixnetIpError ?? 'no echo service answered through the mixnet' }),
  ...(directIp ? {} : { directIpError: directIpError ?? 'no direct echo answer' }),
};

const latencyRows: LatencyRow[] = TIMED_FLOWS.map((flow) => {
  const row = emptyLatencyRow(flow.id, flow.label, flow.rpcMethod);
  const m = mixnetResult.rows.find((r) => r.id === flow.id);
  const d = directResult.rows.find((r) => r.id === flow.id);
  row.mixnetRunsMs = m?.runsMs ?? [];
  row.directRunsMs = d?.runsMs ?? [];
  const notes: string[] = [];
  if (flow.id === 'eth_blockNumber') {
    if (mixnetResult.warmupMs !== null) notes.push(`mixnet warm-up before timing: ${mixnetResult.warmupMs} ms`);
    if (directResult.warmupMs !== null) notes.push(`direct warm-up: ${directResult.warmupMs} ms`);
  }
  for (const n of m?.notes ?? []) notes.push(`mixnet: ${n}`);
  for (const n of d?.notes ?? []) notes.push(`direct: ${n}`);
  row.notes = notes;
  return finalizeLatencyRow(row);
});

const report: RoutingReportData = {
  title: 'QuietKey routing report (Node harness)',
  version: APP_VERSION,
  environment: {
    runtime: 'node',
    nodeVersion: process.versions.node,
    packageVersion: APP_VERSION,
    chainId: chain.id,
    chainName: chain.name,
    rpcHosts: chain.rpcUrls.map((u) => new URL(u).hostname),
    generatedAt: new Date().toISOString(),
  },
  tunnelSetupMs: setupMs,
  flows: [...OUTBOUND_FLOWS],
  observations: [],
  sourceIp,
  bypass: [nodeBypass],
  latency: latencyRows,
  latencyRunsPerFlow: runs,
  maskDirectIp: true,
  notes: [
    `Node harness run on Node ${process.versions.node}.`,
    'The mixnet path uses the same core modules as the browser app (RpcClient + measureTimedFlows over mixFetch); the direct baseline uses native fetch in the baseline phase.',
    'The eth_sendRawTransaction flow broadcasts locally signed 0-value self-transfers on BSC Testnet (chainId 97) with an ephemeral testnet-only key; the address is not included in this report.',
    'The bypass check detects but cannot enforce; the browser app adds CSP enforcement (connect-src excludes routed hosts).',
    'Direct (clearnet) IP addresses are masked to documentation addresses before sharing.',
  ],
};

const md = buildRoutingReportMarkdown(report);
const json = buildRoutingReportJson(report);

await mkdir(outDir, { recursive: true });
const mdPath = join(outDir, 'routing-report-node.md');
const jsonPath = join(outDir, 'routing-report-node.json');
await writeFile(mdPath, md, 'utf8');
await writeFile(jsonPath, json, 'utf8');

console.log('');
console.log(md);
console.log(`[quietkey] wrote ${mdPath}`);
console.log(`[quietkey] wrote ${jsonPath}`);
console.log(`[quietkey] bypass check: ${nodeBypass.result}`);

await disconnectMixTunnel().catch(() => undefined);
process.exit(bypassHosts.size === 0 ? 0 : 1);
