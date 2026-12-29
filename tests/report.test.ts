import { test } from 'node:test';
import assert from 'node:assert/strict';

import { OUTBOUND_FLOWS } from '../src/core/flows.ts';
import { median, TIMED_FLOWS, emptyLatencyRow, finalizeLatencyRow } from '../src/core/latency.ts';
import { buildRoutingReportJson, buildRoutingReportMarkdown, summarizeObservations } from '../src/core/report.ts';
import { isIpAddress, maskIp, DOC_IPV4 } from '../src/core/echo.ts';
import type { FlowObservation, RoutingReportData } from '../src/core/types.ts';

function fixture(): RoutingReportData {
  const obs: FlowObservation[] = [
    { ts: '2026-12-30T00:00:00.000Z', flowId: 'rpc-bsc-testnet', host: 'bsc-testnet-rpc.publicnode.com', url: 'https://bsc-testnet-rpc.publicnode.com', method: 'POST', rpcMethod: 'eth_blockNumber', route: 'mixnet', durationMs: 1200, ok: true, status: 200 },
    { ts: '2026-12-30T00:00:02.000Z', flowId: 'rpc-bsc-testnet', host: 'bsc-testnet-rpc.publicnode.com', url: 'https://bsc-testnet-rpc.publicnode.com', method: 'POST', rpcMethod: 'eth_call', route: 'mixnet', durationMs: 900, ok: true, status: 200 },
    { ts: '2026-12-30T00:00:04.000Z', flowId: 'rpc-bsc-testnet', host: 'bsc-testnet-rpc.publicnode.com', url: 'https://bsc-testnet-rpc.publicnode.com', method: 'POST', rpcMethod: 'eth_sendRawTransaction', route: 'mixnet', durationMs: 1500, ok: false, status: 200, note: 'JSON-RPC error -32000: insufficient funds' },
  ];
  const latency = TIMED_FLOWS.map((f, i) => {
    const row = emptyLatencyRow(f.id, f.label, f.rpcMethod);
    row.mixnetRunsMs = [1000 + i * 100, 1200 + i * 100, 1100 + i * 100];
    row.directRunsMs = [80 + i * 5, 120 + i * 5, 100 + i * 5];
    return finalizeLatencyRow(row);
  });
  return {
    title: 'QuietKey routing report',
    version: '0.1.0',
    environment: {
      runtime: 'browser',
      userAgent: 'Test UA',
      packageVersion: '0.1.0',
      chainId: 97,
      chainName: 'BNB Smart Chain Testnet',
      rpcHosts: ['bsc-testnet-rpc.publicnode.com', 'bsc-testnet.drpc.org'],
      generatedAt: '2026-12-30T00:00:00.000Z',
    },
    tunnelSetupMs: 12_800,
    flows: [...OUTBOUND_FLOWS],
    observations: obs,
    sourceIp: {
      echoService: 'https://api.ipify.org',
      mixnetIp: '198.51.100.24',
      directIp: '198.18.0.77',
      differ: true,
    },
    bypass: [
      {
        mechanism: 'Leak guard — window.fetch / XMLHttpRequest.open wrapper (fail-closed detection)',
        result: 'PASS',
        summary: 'installed: true; unexpected direct requests this session: 0; guard canary intercepted and blocked',
        details: { guardCanaryDetected: true },
        limits: ['wraps fetch and XHR.open only'],
      },
      {
        mechanism: 'Content Security Policy — connect-src excludes routed hosts',
        result: 'PASS',
        summary: 'canary direct fetch blocked by the browser; securitypolicyviolation events: 1',
        details: { cspCanaryBlocked: true },
        limits: ['wss: stays broad'],
      },
    ],
    latency,
    latencyRunsPerFlow: 3,
    maskDirectIp: true,
    notes: ['Generated in the browser.'],
  };
}

test('median handles odd, even and empty samples', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([10, 20]), 15);
  assert.equal(median([]), null);
});

test('summarizeObservations counts requests per host and RPC method', () => {
  const s = summarizeObservations(fixture().observations);
  assert.equal(s.total, 3);
  assert.equal(s.ok, 2);
  assert.equal(s.failed, 1);
  assert.equal(s.byHost.length, 1);
  assert.equal(s.byHost[0]?.count, 3);
  assert.equal(s.byHost[0]?.methods.eth_blockNumber, 1);
});

test('markdown report has all four parts and passes the routing-report checklist', () => {
  const data = fixture();
  const md = buildRoutingReportMarkdown(data);
  assert.match(md, /## 1\. Outbound flows/);
  assert.match(md, /## 2\. Source IP seen by an echo service/);
  assert.match(md, /## 3\. Bypass check/);
  assert.match(md, /## 4\. Latency \(median of 3 runs\)/);
  assert.match(md, /Tunnel setup: 12800 ms/);
  assert.match(md, /PASS/);
  assert.match(md, /Echo service: https:\/\/api\.ipify\.org/);
  assert.match(md, /Mixnet \| 198\.51\.100\.24/);
  assert.doesNotMatch(md, /198\.18\.0\.77/, 'the real direct IP must be masked');
  assert.match(md, new RegExp(DOC_IPV4.replace(/\./g, '\\.')));
  assert.match(md, /\| eth_blockNumber \(BSC Testnet\) \| 1100 \| 100 \|/);
  assert.match(md, /clearnet/);
  assert.match(md, /validator\.nymtech\.net/);
});

test('json report is valid JSON with the same structure', () => {
  const data = fixture();
  const parsed = JSON.parse(buildRoutingReportJson(data)) as RoutingReportData;
  assert.equal(parsed.environment.chainId, 97);
  assert.equal(parsed.latency.length, 3);
  assert.equal(parsed.bypass.length, 2);
  assert.equal(parsed.flows.length, OUTBOUND_FLOWS.length);
  assert.equal(parsed.sourceIp?.directIp, DOC_IPV4, 'JSON export must mask the real direct IP');
  assert.doesNotMatch(buildRoutingReportJson(data), /198\.18\.0\.77/, 'real direct IP must never appear in JSON');
});

test('IP validation and masking', () => {
  assert.ok(isIpAddress('198.51.100.24'));
  assert.ok(isIpAddress('2001:db8::1'));
  assert.ok(!isIpAddress('not-an-ip'));
  assert.ok(!isIpAddress('999.1.1.1'));
  assert.equal(maskIp('198.18.0.77'), DOC_IPV4);
  assert.equal(maskIp(null), null);
});
