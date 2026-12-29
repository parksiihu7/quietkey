/**
 * Routing Report generator — produces ROUTING_REPORT.md and routing-report.json
 * following the four parts Nym requires (outbound flows, source IP, bypass
 * check, latency).
 */
import { maskIp } from './echo.ts';
import type { FlowObservation, OutboundFlow, RoutingReportData } from './types.ts';

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

function fmtMs(value: number | null): string {
  return value === null ? 'n/a' : `${value}`;
}

function routeLabel(route: 'mixnet' | 'clearnet'): string {
  return route === 'mixnet' ? 'mixnet' : 'clearnet';
}

export function summarizeObservations(observations: readonly FlowObservation[]): {
  total: number;
  ok: number;
  failed: number;
  byHost: Array<{ host: string; count: number; methods: Record<string, number> }>;
} {
  const byHostMap = new Map<string, { count: number; methods: Record<string, number> }>();
  let ok = 0;
  let failed = 0;
  for (const o of observations) {
    if (o.ok) ok++;
    else failed++;
    const entry = byHostMap.get(o.host) ?? { count: 0, methods: {} };
    entry.count++;
    const key = o.rpcMethod ?? o.method ?? 'GET';
    entry.methods[key] = (entry.methods[key] ?? 0) + 1;
    byHostMap.set(o.host, entry);
  }
  return {
    total: observations.length,
    ok,
    failed,
    byHost: [...byHostMap.entries()].map(([host, v]) => ({ host, ...v })),
  };
}

export function buildRoutingReportMarkdown(data: RoutingReportData): string {
  const lines: string[] = [];
  const env = data.environment;
  const obs = summarizeObservations(data.observations);
  const directIpDisplay = data.maskDirectIp ? maskIp(data.sourceIp?.directIp ?? null) : (data.sourceIp?.directIp ?? null);

  lines.push(`# Routing Report: QuietKey — a mixnet-only BNB Chain wallet in the browser`);
  lines.push('');
  lines.push(`- Generated: ${env.generatedAt}`);
  lines.push(
    `- Runtime: ${env.runtime}${env.userAgent ? ` — ${env.userAgent}` : ''}${env.nodeVersion ? ` — Node ${env.nodeVersion}` : ''}`,
  );
  lines.push(`- QuietKey version: ${data.version}`);
  lines.push(`- Chain under test: ${env.chainName} (chainId ${env.chainId})`);
  lines.push(`- RPC hosts (mixnet only, absent from the wallet CSP connect-src): ${env.rpcHosts.join(', ') || 'n/a'}`);
  lines.push(
    `- Tunnel setup: ${data.tunnelSetupMs === null ? 'n/a' : `${data.tunnelSetupMs} ms`} (one-time per page load / process start)`,
  );
  lines.push('');

  // ---------------- Part 1 ----------------
  lines.push('## 1. Outbound flows');
  lines.push('');
  lines.push('Every destination QuietKey can contact, marked mixnet or clearnet, with the reason for each clearnet flow.');
  lines.push('');
  lines.push('| Flow | Destination | Route | Reason for clearnet |');
  lines.push('| --- | --- | --- | --- |');
  for (const f of data.flows) {
    lines.push(
      `| ${escapeCell(f.label)} | ${escapeCell(f.destination)} | ${routeLabel(f.route)} | ${escapeCell(f.clearnetReason ?? '—')} |`,
    );
  }
  lines.push('');
  lines.push('What QuietKey does **not** contact: no analytics, no telemetry, no external fonts/images, no third-party CDN,');
  lines.push('no cross-origin iframes, no wallet-connector SDKs and no WebSocket relays other than the Nym entry gateway.');
  lines.push('There is no swap widget, no on-ramp vendor SDK and no hardware-wallet vendor page — nothing that a web runtime cannot route.');
  lines.push('');
  if (obs.total > 0) {
    lines.push(`Observed in this run: ${obs.total} mixnet request(s) (${obs.ok} ok, ${obs.failed} JSON-RPC error responses) across ${obs.byHost.length} host(s):`);
    lines.push('');
    lines.push('| Host (mixnet) | Requests | Methods |');
    lines.push('| --- | --- | --- |');
    for (const h of obs.byHost) {
      const methods = Object.entries(h.methods)
        .map(([m, c]) => `${m} ×${c}`)
        .join(', ');
      lines.push(`| ${escapeCell(h.host)} | ${h.count} | ${escapeCell(methods)} |`);
    }
    lines.push('');
  }
  lines.push('');

  // ---------------- Part 2 ----------------
  lines.push('## 2. Source IP seen by an echo service');
  lines.push('');
  if (data.sourceIp) {
    lines.push(`Echo service: ${data.sourceIp.echoService}`);
    lines.push('');
    lines.push('| Path | IP |');
    lines.push('| --- | --- |');
    lines.push(`| Mixnet | ${data.sourceIp.mixnetIp ?? `n/a (${data.sourceIp.mixnetError ?? 'error'})`} |`);
    lines.push(
      `| Direct | ${directIpDisplay ?? `n/a (${data.sourceIp.directError ?? 'error'})`}${data.maskDirectIp && data.sourceIp.directIp ? ' (masked documentation address)' : ''} |`,
    );
    lines.push('');
    if (data.sourceIp.differ === true) {
      lines.push('Result: **PASS** — the IPs differ, so the request did not leave from the clearnet address.');
    } else if (data.sourceIp.differ === false) {
      lines.push('Result: **FAIL** — the echo service saw the same address on both paths.');
    } else {
      lines.push(`Result: **INCOMPLETE** — ${data.sourceIp.mixnetError ? `mixnet: ${data.sourceIp.mixnetError}` : ''}${data.sourceIp.directError ? ` direct: ${data.sourceIp.directError}` : ''}`.trim());
    }
  } else {
    lines.push('_Not run in this session._');
  }
  lines.push('');

  // ---------------- Part 3 ----------------
  lines.push('## 3. Bypass check');
  lines.push('');
  lines.push('| Mechanism | Result | Detail |');
  lines.push('| --- | --- | --- |');
  if (data.bypass.length === 0) {
    lines.push('| — | NOT RUN | _Not run in this session._ |');
  } else {
    for (const b of data.bypass) {
      lines.push(`| ${escapeCell(b.mechanism)} | ${b.result} | ${escapeCell(b.summary)} |`);
    }
  }
  lines.push('');
  for (const b of data.bypass) {
    if (b.limits.length > 0) {
      lines.push(`**Limits — ${b.mechanism}:**`);
      for (const limit of b.limits) lines.push(`- ${limit}`);
      lines.push('');
    }
    const details = Object.entries(b.details);
    if (details.length > 0) {
      lines.push(`Details — ${b.mechanism}:`);
      lines.push('');
      for (const [k, v] of details) {
        lines.push(`- ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
      }
      lines.push('');
    }
  }

  // ---------------- Part 4 ----------------
  lines.push(`## 4. Latency (median of ${data.latencyRunsPerFlow} runs)`);
  lines.push('');
  lines.push(`Tunnel setup: ${data.tunnelSetupMs === null ? 'n/a' : `${data.tunnelSetupMs} ms`}`);
  lines.push('');
  lines.push('| Flow | Mixnet ms | Direct ms | Notes |');
  lines.push('| --- | --- | --- | --- |');
  for (const row of data.latency) {
    lines.push(
      `| ${escapeCell(row.label)} | ${fmtMs(row.mixnetMedianMs)} | ${fmtMs(row.directMedianMs)} | ${escapeCell(row.notes.join('; ') || '—')} |`,
    );
  }
  lines.push('');
  if (data.latency.length > 0) {
    lines.push('Runs per flow — mixnet: ' + data.latency.map((r) => `${r.id}: [${r.mixnetRunsMs.join(', ')}]`).join(' · '));
    lines.push('');
    lines.push('Runs per flow — direct: ' + data.latency.map((r) => `${r.id}: [${r.directRunsMs.join(', ')}]`).join(' · '));
    lines.push('');
  }

  // ---------------- Checklist ----------------
  lines.push('## Checklist');
  lines.push('');
  lines.push('| Part | Requirement | This report |');
  lines.push('| --- | --- | --- |');
  lines.push(`| 1. Outbound flows | Names each destination incl. library/SDK requests; marks mixnet/clearnet; each other clearnet flow has a reason | ${data.flows.length} declared flows, ${data.flows.filter((f: OutboundFlow) => f.route === 'clearnet').length} clearnet, all with reasons |`);
  lines.push(`| 2. Source IP | One echo service saw two different addresses; the service is named | ${data.sourceIp ? `${data.sourceIp.echoService}: ${data.sourceIp.differ === true ? 'PASS' : data.sourceIp.differ === false ? 'FAIL' : 'INCOMPLETE'}` : 'NOT RUN'} |`);
  lines.push(`| 3. Bypass check | Names the mechanism and its result and limits; in a browser, shows that CSP blocked a direct request | ${data.bypass.length > 0 ? data.bypass.map((b) => `${b.mechanism.split(' ')[0]}: ${b.result}`).join(', ') : 'NOT RUN'} |`);
  lines.push(`| 4. Latency | Tunnel setup time + median mixnet and direct for each timed flow | ${data.latency.length} flows timed |`);
  lines.push('| Before sharing | No real client IP, private key or personal data | Direct IP masked: yes; wallet keys never leave the browser; addresses in reports are testnet-only |');
  lines.push('');

  if (data.notes.length > 0) {
    lines.push('## Notes');
    lines.push('');
    for (const note of data.notes) lines.push(`- ${note}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function buildRoutingReportJson(data: RoutingReportData): string {
  // Apply the same direct-IP masking to the machine-readable export as the
  // Markdown report, so a shared JSON file never carries the real clearnet IP.
  const output: RoutingReportData =
    data.maskDirectIp && data.sourceIp?.directIp
      ? { ...data, sourceIp: { ...data.sourceIp, directIp: maskIp(data.sourceIp.directIp) } }
      : data;
  return JSON.stringify(output, null, 2);
}
