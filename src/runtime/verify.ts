/**
 * In-app routing verification (browser): runs the four parts of the Nym
 * Routing Report and returns the report data used by the report view and the
 * Markdown/JSON exporters.
 */
import { OUTBOUND_FLOWS } from '../core/flows.ts';
import { BSC_TESTNET } from '../core/chains.ts';
import type { ChainConfig } from '../core/chains.ts';
import { runSourceIpCheck } from '../core/echo.ts';
import { TIMED_FLOWS, emptyLatencyRow, finalizeLatencyRow } from '../core/latency.ts';
import type { BypassCheckResult, LatencyRow, RoutingReportData, SourceIpCheck } from '../core/types.ts';
import { PRODUCTION_CSP } from '../core/csp.ts';
import { APP_VERSION } from '../core/version.ts';
import { accountFromKey, generateTestnetKey, prepareSignedSelfTransfers } from '../core/wallet.ts';
import type { Hex } from '../core/wallet.ts';
import { measureTimedFlows } from '../core/measure.ts';
import { ensureTunnel, mixFetchFn } from './tunnel.ts';
import { recorder } from './recorder.ts';
import { createMixnetRpc } from './mixnetRpc.ts';
import { runCspCanary, runGuardCanary, isLeakGuardInstalled, isFailClosed } from './leakGuard.ts';
import { loadFeeData } from './walletService.ts';
import { runDirectBenchmark, type BenchRow } from './benchBridge.ts';

export interface BrowserVerifyOptions {
  /** Wallet testnet key to reuse for the latency self-transfers; ephemeral if omitted. */
  privateKey?: Hex;
  runs?: number;
  onProgress?: (line: string) => void;
  /** Bench window opened synchronously in the click handler (pop-up blocker safe). */
  benchWindow?: Window | null;
}

export async function runBrowserVerification(options: BrowserVerifyOptions = {}): Promise<RoutingReportData> {
  const runs = options.runs ?? 3;
  const chain: ChainConfig = BSC_TESTNET;
  const log = options.onProgress ?? (() => {});

  log('Starting the Nym mixnet tunnel (the first run loads the WASM client)…');
  const tunnel = await ensureTunnel();
  log(`Tunnel ready in ${tunnel.setupMs} ms.`);

  // ---- Part 2: source IP ----
  log('Part 2/4 — Source-IP check: echo service through the mixnet vs direct…');
  const sourceIp: SourceIpCheck = await runSourceIpCheck({
    mixFetchFn,
    directFetchFn: (input, init) => window.fetch(input, init),
  });
  if (sourceIp.differ === true) log(`PASS — mixnet IP ${sourceIp.mixnetIp} differs from direct IP ${sourceIp.directIp}.`);
  else if (sourceIp.differ === false) log('FAIL — the echo service saw the same address on both paths.');
  else log(`Source-IP check incomplete: ${sourceIp.mixnetError ?? sourceIp.directError ?? 'unknown error'}`);

  // ---- Part 3: bypass check ----
  log('Part 3/4 — Bypass check: leak-guard canary and CSP canary…');
  const routedUrl = chain.rpcUrls[0] ?? '';
  const routedHost = new URL(routedUrl).hostname;
  const guardCanary = await runGuardCanary(routedUrl);
  const violationsBefore = recorder.cspViolations.length;
  const cspCanary = await runCspCanary(routedUrl);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const cspViolations = recorder.cspViolations
    .slice(violationsBefore)
    .filter((v) => v.blockedURI.includes(routedHost));
  const unexpected = recorder.unexpectedGuardLeaks();
  const metaPolicy =
    document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? PRODUCTION_CSP;

  const guardResult: BypassCheckResult = {
    mechanism: 'Leak guard — window.fetch / XMLHttpRequest.open wrapper (fail-closed detection)',
    result: isLeakGuardInstalled() && guardCanary.detected && unexpected.length === 0 ? 'PASS' : 'FAIL',
    summary: `installed: ${isLeakGuardInstalled()}; unexpected direct requests this session: ${unexpected.length}; guard canary to ${routedUrl}: ${
      guardCanary.detected ? 'intercepted and blocked before send' : 'NOT detected'
    }`,
    details: {
      installed: isLeakGuardInstalled(),
      failClosed: isFailClosed(),
      guardCanaryUrl: routedUrl,
      guardCanaryDetected: guardCanary.detected,
      guardCanaryError: guardCanary.error ?? null,
      guardEvents: recorder.snapshotGuardEvents(),
    },
    limits: [
      'The guard wraps window.fetch and XMLHttpRequest.open only. It does not see navigator.sendBeacon, EventSource, WebSocket, <img>/<script> sources, or requests inside a cross-origin iframe — connect-src covers the first three, img-src/script-src are self only, and QuietKey has no iframes.',
      'mixnet requests never touch window.fetch, so any direct request to a routed host is a bug in our own code — which is exactly what the guard catches.',
    ],
  };

  const cspResult: BypassCheckResult = {
    mechanism: 'Content Security Policy — connect-src excludes routed hosts (worker-src self blob:, wasm-unsafe-eval)',
    result: cspCanary.blocked ? 'PASS' : 'FAIL',
    summary: `canary direct fetch to ${routedUrl} with the native fetch (guard bypassed): ${
      cspCanary.blocked ? 'blocked by the browser' : 'NOT blocked'
    } — ${cspCanary.error ?? 'request succeeded'}; securitypolicyviolation events: ${cspViolations.length}${
      cspViolations[0] ? ` (directive ${cspViolations[0].effectiveDirective}, blockedURI ${cspViolations[0].blockedURI})` : ''
    }`,
    details: {
      policy: metaPolicy,
      cspCanaryUrl: routedUrl,
      cspCanaryBlocked: cspCanary.blocked,
      cspCanaryError: cspCanary.error ?? null,
      violations: cspViolations,
    },
    limits: [
      'connect-src keeps wss: broad: gateway hostnames come from the network topology at runtime and cannot be enumerated in advance.',
      'https://validator.nymtech.net (nym-api topology bootstrap) and the echo hosts are allowed in connect-src — they are the clearnet flows listed in part 1 with their reasons.',
      'A <meta http-equiv> policy cannot carry frame-ancestors; QuietKey has no frames, and the static host header also sends the policy.',
      'The direct latency baseline runs in the separate bench.html page, whose own CSP allows the RPC hosts. That page contains no wallet code and no keys.',
    ],
  };
  log(`Guard: ${guardResult.result}. CSP: ${cspResult.result}.`);

  // ---- Part 4: latency ----
  log('Part 4/4 — Latency: preparing signed BSC Testnet self-transfers…');
  const privateKey = options.privateKey ?? generateTestnetKey();
  const account = accountFromKey(privateKey);
  const rpc = createMixnetRpc(chain, { timeoutMs: 90_000, maxRetries: 0 });

  const chainId = Number(BigInt(await rpc.call<string>('eth_chainId')));
  if (chainId !== chain.id) throw new Error(`RPC chainId ${chainId} does not match expected ${chain.id}`);
  const baseNonce = Number(BigInt(await rpc.call<string>('eth_getTransactionCount', [account.address, 'pending'])));
  const fees = await loadFeeData(rpc);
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

  log('Part 4/4 — Timing the three flows through the mixnet…');
  const mixnet = await measureTimedFlows({
    client: rpc,
    runs,
    address: account.address,
    tokenAddress,
    rawTxs: mixnetRawTxs,
    onProgress: log,
  });

  log('Part 4/4 — Direct baseline in the isolated bench page…');
  let bench: { rows: BenchRow[]; warmupMs: number | null } | null = null;
  let benchError: string | null = null;
  try {
    bench = await runDirectBenchmark(
      {
        rpcUrl: routedUrl,
        address: account.address,
        tokenAddress,
        runs,
        signedRawTxs: directRawTxs,
        timeoutMs: 60_000,
      },
      240_000,
      options.benchWindow ?? null,
    );
  } catch (error) {
    benchError = error instanceof Error ? error.message : String(error);
    log(`Direct baseline failed: ${benchError}`);
  }

  const rows: LatencyRow[] = TIMED_FLOWS.map((flow) => {
    const row = emptyLatencyRow(flow.id, flow.label, flow.rpcMethod);
    const m = mixnet.rows.find((r) => r.id === flow.id);
    const d = bench?.rows.find((r) => r.id === flow.id);
    row.mixnetRunsMs = m?.runsMs ?? [];
    row.directRunsMs = d?.runsMs ?? [];
    const notes: string[] = [];
    if (flow.id === 'eth_blockNumber') {
      if (mixnet.warmupMs !== null) {
        notes.push(`mixnet warm-up before timing: ${mixnet.warmupMs} ms (first request to the host pays DNS+TCP+TLS inside the tunnel)`);
      }
      if (bench?.warmupMs !== null && bench?.warmupMs !== undefined) notes.push(`direct warm-up: ${bench.warmupMs} ms`);
    }
    for (const n of m?.notes ?? []) notes.push(`mixnet: ${n}`);
    for (const n of d?.notes ?? []) notes.push(`direct: ${n}`);
    if (benchError) notes.push(`direct baseline unavailable: ${benchError}`);
    row.notes = notes;
    return finalizeLatencyRow(row);
  });

  const notes: string[] = [
    `Generated in the browser on ${new Date().toISOString()}.`,
    'The direct (without-mixnet) latency column comes from the isolated bench.html page, which contains no wallet code and no keys; the wallet page CSP forbids direct connections to RPC hosts.',
    'The eth_sendRawTransaction flow broadcasts locally signed 0-value self-transfers on BSC Testnet (chainId 97) with an ephemeral testnet-only key; the wallet address is not included in this report.',
    'Node.js cross-check: run `npm run report:node` (scripts/node-report.ts). It uses the net.client.socket diagnostics channel and writes reports/routing-report-node.md|json. Requires Node 22.17+ or 24.2+ and outbound TCP 9001 to a Nym gateway.',
    'Direct (clearnet) IP addresses are masked to documentation addresses before sharing (maskDirectIp=true).',
  ];

  return {
    title: 'QuietKey routing report',
    version: APP_VERSION,
    environment: {
      runtime: 'browser',
      userAgent: navigator.userAgent,
      packageVersion: APP_VERSION,
      chainId: chain.id,
      chainName: chain.name,
      rpcHosts: chain.rpcUrls.map((u) => new URL(u).hostname),
      generatedAt: new Date().toISOString(),
    },
    tunnelSetupMs: tunnel.setupMs,
    flows: [...OUTBOUND_FLOWS],
    observations: recorder.snapshotObservations(),
    sourceIp,
    bypass: [guardResult, cspResult],
    latency: rows,
    latencyRunsPerFlow: runs,
    maskDirectIp: true,
    notes,
  };
}
