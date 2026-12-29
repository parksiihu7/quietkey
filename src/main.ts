import './styles.css';
import { formatGwei } from 'viem';
import { BSC_TESTNET, CHAINS, explorerAddressUrl, explorerTxUrl, type ChainConfig } from './core/chains.ts';
import { OUTBOUND_FLOWS } from './core/flows.ts';
import { APP_VERSION } from './core/version.ts';
import { accountFromKey, generateTestnetKey, isPrivateKeyHex } from './core/wallet.ts';
import type { Hex } from './core/wallet.ts';
import { formatAmount, isAddressLike, parseAmount } from './core/abi.ts';
import { maskIp } from './core/echo.ts';
import { buildRoutingReportJson, buildRoutingReportMarkdown, summarizeObservations } from './core/report.ts';
import type { RoutingReportData } from './core/types.ts';
import { recorder } from './runtime/recorder.ts';
import { installCspViolationListener, installLeakGuard } from './runtime/leakGuard.ts';
import { onTunnelStatus, type TunnelStatus } from './runtime/tunnel.ts';
import { createMixnetRpc } from './runtime/mixnetRpc.ts';
import {
  broadcastTransfer,
  clearStoredKey,
  fetchReceipt,
  loadPortfolio,
  loadStoredKey,
  prepareTransfer,
  storeKey,
  waitForReceipt,
  type Portfolio,
  type PreparedTransfer,
  type ReceiptLite,
} from './runtime/walletService.ts';
import { runBrowserVerification } from './runtime/verify.ts';

// ---------------------------------------------------------------------------
// Bypass check, installed before any app code makes a request.
// ---------------------------------------------------------------------------
installLeakGuard({ onEvent: (e) => recorder.recordGuardEvent(e), failClosed: true });
installCspViolationListener((v) => recorder.recordCspViolation(v));

const LAST_REPORT_KEY = 'quietkey.routingReport.last.v1';

type View = 'wallet' | 'send' | 'report' | 'flows' | 'about';

interface State {
  view: View;
  chain: ChainConfig;
  key: Hex | null;
  address: Hex | null;
  portfolio: Portfolio | null;
  portfolioError: string | null;
  busy: string | null;
  sendForm: { to: string; asset: string; amount: string; feeMode: 'eip1559' | 'legacy' };
  prepared: PreparedTransfer | null;
  sendError: string | null;
  broadcast: { txHash: Hex; accepted: boolean; message?: string } | null;
  receipt: ReceiptLite | null;
  receiptError: string | null;
  verifyLog: string[];
  lastReport: RoutingReportData | null;
  maskOnExport: boolean;
  runs: number;
  toast: { text: string; kind: 'ok' | 'err' | 'info' } | null;
}

function loadLastReport(): RoutingReportData | null {
  try {
    const raw = localStorage.getItem(LAST_REPORT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RoutingReportData;
    if (parsed && Array.isArray(parsed.flows) && parsed.environment) return parsed;
  } catch {
    /* ignore */
  }
  return null;
}

const storedKey = loadStoredKey();
const state: State = {
  view: 'wallet',
  chain: BSC_TESTNET,
  key: storedKey,
  address: storedKey ? accountFromKey(storedKey).address : null,
  portfolio: null,
  portfolioError: null,
  busy: null,
  sendForm: { to: '', asset: 'native', amount: '', feeMode: 'eip1559' },
  prepared: null,
  sendError: null,
  broadcast: null,
  receipt: null,
  receiptError: null,
  verifyLog: [],
  lastReport: loadLastReport(),
  maskOnExport: true,
  runs: 3,
  toast: null,
};

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function toast(text: string, kind: 'ok' | 'err' | 'info' = 'info'): void {
  state.toast = { text, kind };
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = `
    <header class="topbar">
      <div class="brand"><span aria-hidden="true">🔑</span> QuietKey <span class="badge">mixnet-only BNB wallet</span></div>
      <div class="tunnel-pill ${getPillClass()}" id="tunnel-pill">tunnel: ${esc(tunnelLabel())}</div>
      <nav class="tabs">
        ${(['wallet', 'send', 'report', 'flows', 'about'] as View[])
          .map(
            (v) =>
              `<button data-action="nav" data-view="${v}" class="${state.view === v ? 'active' : ''}">${viewLabel(v)}</button>`,
          )
          .join('')}
      </nav>
    </header>
    <div class="banner">TESTNET ONLY — QuietKey never signs for mainnet. No real funds, no real keys. Every RPC call goes through the Nym mixnet; direct RPC paths are blocked by CSP.</div>
    <main>
      ${state.toast ? `<div class="msg ${state.toast.kind}">${esc(state.toast.text)}</div>` : ''}
      ${renderView()}
      <footer>QuietKey v${APP_VERSION} · Nym track, BNB Chain Privacy Hackathon · no analytics, no cookies, no server</footer>
    </main>`;
  state.toast = null;
  updateTunnelPill();
}

function viewLabel(v: View): string {
  switch (v) {
    case 'wallet':
      return 'Wallet';
    case 'send':
      return 'Send (testnet)';
    case 'report':
      return 'Routing Report';
    case 'flows':
      return 'Outbound Flows';
    case 'about':
      return 'About';
  }
}

// --- tunnel pill -----------------------------------------------------------
let tunnelUiStatus: { status: TunnelStatus; error?: string } = { status: 'idle' };

onTunnelStatus((status, detail) => {
  tunnelUiStatus = { status, error: detail };
  updateTunnelPill();
});

function tunnelLabel(): string {
  switch (tunnelUiStatus.status) {
    case 'idle':
      return 'not started';
    case 'connecting':
      return 'connecting…';
    case 'ready':
      return 'ready';
    case 'failed':
      return `failed — ${tunnelUiStatus.error?.slice(0, 80) ?? 'error'}`;
    default:
      return 'unknown';
  }
}

function getPillClass(): string {
  return tunnelUiStatus.status === 'idle' ? '' : tunnelUiStatus.status;
}

function updateTunnelPill(): void {
  const el = document.getElementById('tunnel-pill');
  if (!el) return;
  el.className = `tunnel-pill ${getPillClass()}`;
  el.textContent = `tunnel: ${tunnelLabel()}`;
}

// --- view switch -----------------------------------------------------------
function renderView(): string {
  switch (state.view) {
    case 'wallet':
      return renderWalletView();
    case 'send':
      return renderSendView();
    case 'report':
      return renderReportView();
    case 'flows':
      return renderFlowsView();
    case 'about':
      return renderAboutView();
    default:
      return '';
  }
}

function renderWalletView(): string {
  const chain = state.chain;
  const keySection = state.key && state.address
    ? `
      <div class="stat">
        <div class="label">Testnet address</div>
        <div class="value addr">${esc(state.address)}</div>
        <div class="row mt-10">
          <button class="btn" data-action="copy-address">Copy address</button>
          <a class="btn" href="${esc(explorerAddressUrl(BSC_TESTNET, state.address))}" target="_blank" rel="noopener noreferrer">BscScan (testnet)</a>
          <button class="btn danger" data-action="clear-key">Clear key</button>
        </div>
      </div>`
    : `
      <div class="row">
        <button class="btn primary" data-action="generate-key">Generate testnet-only key</button>
        <span class="muted small">or import:</span>
        <input id="import-key" class="grow" type="text" placeholder="0x… 64 hex chars (testnet only)" />
        <button class="btn" data-action="import-key">Import testnet key</button>
      </div>`;

  let portfolioHtml: string;
  if (state.busy === 'portfolio') {
    portfolioHtml = `<div class="msg info">Fetching balances through the Nym mixnet (the first request warms the tunnel)…</div>`;
  } else if (state.portfolioError) {
    portfolioHtml = `<div class="msg err">${esc(state.portfolioError)}</div>`;
  } else if (state.portfolio) {
    const p = state.portfolio;
    portfolioHtml = `
      <div class="grid mt-14">
        <div class="stat"><div class="label">Latest block (chainId ${chain.id})</div><div class="value">${p.blockNumber.toString()}</div></div>
        <div class="stat"><div class="label">Native balance</div><div class="value">${esc(formatAmount(p.nativeBalance, 18))} ${esc(chain.nativeSymbol)}</div></div>
        <div class="stat"><div class="label">Nonce (pending)</div><div class="value">${p.nonce ?? 'n/a'}</div></div>
      </div>
      <h3>BEP-20 balances (eth_call balanceOf)</h3>
      <div class="table-wrap"><table>
        <thead><tr><th>Token</th><th>Contract</th><th>Balance</th></tr></thead>
        <tbody>
          ${
            p.tokens.length === 0
              ? `<tr><td colspan="3" class="muted">No tokens configured for ${esc(chain.shortName)}.</td></tr>`
              : p.tokens
                  .map(
                    (t) => `<tr>
                      <td><strong>${esc(t.symbol)}</strong> <span class="muted small">${esc(t.token.name)}</span></td>
                      <td class="addr">${esc(t.token.address)}</td>
                      <td>${t.balance === null ? `<span class="muted small">${esc(t.error ?? 'call failed')}</span>` : esc(formatAmount(t.balance, t.token.decimals))}</td>
                    </tr>`,
                  )
                  .join('')
          }
        </tbody></table></div>`;
  } else {
    portfolioHtml = `<div class="msg info">No balances loaded yet. Press “Refresh via mixnet”.</div>`;
  }

  return `
    <section class="card">
      <h2>1 · Testnet-only key</h2>
      <p class="muted small">A fresh ephemeral key is generated in this browser and kept in localStorage. The key never leaves the page; signing happens locally and only for BSC Testnet (chainId 97).</p>
      ${keySection}
    </section>
    <section class="card">
      <h2>2 · Network &amp; balances <span class="badge mixnet">reads via Nym mixnet</span></h2>
      <div class="row mb-6">
        <label class="small muted">Network
          <select id="chain-select">
            ${CHAINS.map((c) => `<option value="${c.id}" ${c.id === chain.id ? 'selected' : ''}>${esc(c.name)} — chainId ${c.id}${c.readOnly ? ' (read-only)' : ''}</option>`).join('')}
          </select>
        </label>
        <button class="btn" data-action="refresh-portfolio" ${state.busy === 'portfolio' || !state.address ? 'disabled' : ''}>Refresh via mixnet</button>
        ${chain.readOnly ? '<span class="badge clearnet">read-only (mainnet)</span>' : ''}
        ${!state.address ? '<span class="muted small">Create a testnet key above first.</span>' : ''}
      </div>
      ${portfolioHtml}
    </section>`;
}

function renderSendView(): string {
  const chain = BSC_TESTNET;
  if (!state.key || !state.address) {
    return `
      <section class="card">
        <h2>Send on BSC Testnet</h2>
        <div class="msg warn">Create or import a testnet-only key in the Wallet tab first.</div>
      </section>`;
  }
  const f = state.sendForm;
  const assetOptions = [
    `<option value="native" ${f.asset === 'native' ? 'selected' : ''}>tBNB (native)</option>`,
    ...chain.tokens.map(
      (t) => `<option value="${t.address}" ${f.asset === t.address ? 'selected' : ''}>${esc(t.symbol)} — ${esc(t.address)}</option>`,
    ),
  ].join('');

  const assetToken = chain.tokens.find((t) => t.address === f.asset);
  const decimals = assetToken ? assetToken.decimals : 18;

  let preparedHtml = '';
  if (state.prepared) {
    const p = state.prepared;
    preparedHtml = `
      <section class="card">
        <h2>3 · Review &amp; broadcast</h2>
        <div class="kv">
          <span class="k">Type</span><span>${p.type === 'eip1559' ? 'EIP-1559 (type 0x2)' : 'Legacy (type 0x0)'}</span>
          <span class="k">Chain ID</span><span>${chain.id}</span>
          <span class="k">Nonce</span><span>${p.nonce}</span>
          <span class="k">To</span><span class="addr">${esc(p.to)}</span>
          <span class="k">Value</span><span>${esc(formatAmount(p.value, 18))} ${p.value > 0n ? 'tBNB' : ''}</span>
          <span class="k">Gas limit</span><span>${p.gasLimit.toString()}</span>
          ${
            p.type === 'eip1559'
              ? `<span class="k">Max fee</span><span>${formatGwei(p.maxFeePerGas ?? 0n)} gwei</span><span class="k">Priority fee</span><span>${formatGwei(p.maxPriorityFeePerGas ?? 0n)} gwei</span>`
              : `<span class="k">Gas price</span><span>${formatGwei(p.gasPrice ?? 0n)} gwei</span>`
          }
          <span class="k">Data</span><span class="addr">${p.data ? esc(p.data.slice(0, 74)) + (p.data.length > 74 ? '…' : '') : '— (native transfer)'}</span>
          <span class="k">Signed raw tx</span><span class="addr">${esc(p.raw.slice(0, 50))}… (${(p.raw.length - 2) / 2} bytes)</span>
        </div>
        <div class="row mt-14">
          <button class="btn primary" data-action="broadcast" ${state.busy === 'broadcast' ? 'disabled' : ''}>${state.busy === 'broadcast' ? 'Broadcasting via mixnet…' : 'Sign & broadcast via mixnet'}</button>
          <button class="btn" data-action="cancel-prepared" ${state.busy === 'broadcast' ? 'disabled' : ''}>Discard</button>
        </div>
        <p class="muted small mt-8">Fail-closed: if the mixnet tunnel is unavailable the broadcast throws. QuietKey never falls back to the clearnet.</p>
      </section>`;
  }

  let resultHtml = '';
  if (state.broadcast) {
    const b = state.broadcast;
    resultHtml = `
      <section class="card">
        <h2>4 · Result</h2>
        ${
          b.accepted
            ? `<div class="msg ok">Transaction accepted by the BSC Testnet RPC through the Nym mixnet.</div>`
            : `<div class="msg err">Broadcast rejected: ${esc(b.message ?? 'unknown error')}</div>`
        }
        <div class="kv">
          <span class="k">Tx hash</span><span class="addr">${esc(b.txHash)}</span>
        </div>
        <div class="row mt-10">
          <a class="btn" href="${esc(explorerTxUrl(chain, b.txHash))}" target="_blank" rel="noopener noreferrer">View on BscScan (testnet)</a>
          <button class="btn" data-action="check-receipt" ${state.busy === 'receipt' ? 'disabled' : ''}>${state.busy === 'receipt' ? 'Checking receipt via mixnet…' : 'Check receipt'}</button>
        </div>
        ${
          state.receipt
            ? `<div class="msg ok">Receipt: status ${esc(state.receipt.status)} · block ${Number(BigInt(state.receipt.blockNumber))} · gasUsed ${Number(BigInt(state.receipt.gasUsed))}</div>`
            : state.receiptError
              ? `<div class="msg err">${esc(state.receiptError)}</div>`
              : `<p class="muted small">No receipt yet — check again in a few seconds.</p>`
        }
      </section>`;
  }

  return `
    <section class="card">
      <h2>Send on BSC Testnet (chainId ${chain.id})</h2>
      <p class="muted small">Build the transaction, estimate gas and sign locally, then broadcast the raw bytes with <code>eth_sendRawTransaction</code> over the Nym mixnet.</p>
      <div class="field"><label for="send-to">Recipient address</label>
        <input id="send-to" type="text" value="${esc(f.to)}" placeholder="0x… (BSC Testnet)" /></div>
      <div class="grid">
        <div class="field"><label for="send-asset">Asset</label><select id="send-asset">${assetOptions}</select></div>
        <div class="field"><label for="send-amount">Amount ${assetToken ? `(${esc(assetToken.symbol)})` : '(tBNB)'} — decimals ${decimals}</label>
          <input id="send-amount" type="text" value="${esc(f.amount)}" placeholder="0.0001" /></div>
        <div class="field"><label for="send-feemode">Fee mode</label>
          <select id="send-feemode">
            <option value="eip1559" ${f.feeMode === 'eip1559' ? 'selected' : ''}>EIP-1559 (maxFeePerGas + maxPriorityFeePerGas)</option>
            <option value="legacy" ${f.feeMode === 'legacy' ? 'selected' : ''}>Legacy (gasPrice)</option>
          </select></div>
      </div>
      <div class="row">
        <button class="btn primary" data-action="prepare" ${state.busy === 'prepare' ? 'disabled' : ''}>${state.busy === 'prepare' ? 'Estimating via mixnet…' : 'Review transaction (estimate + sign locally)'}</button>
      </div>
      ${state.sendError ? `<div class="msg err">${esc(state.sendError)}</div>` : ''}
      <p class="muted small mt-8">Your balance: ${
        state.portfolio
          ? `${esc(formatAmount(state.portfolio.nativeBalance, 18))} tBNB`
          : 'press “Refresh via mixnet” in the Wallet tab (or estimate still works)'
      }</p>
    </section>
    ${preparedHtml}
    ${resultHtml}`;
}

function renderReportView(): string {
  const data = state.lastReport;
  const logText =
    state.verifyLog.length > 0 ? esc(state.verifyLog.join('\n')) : 'No verification run yet in this session.';

  let reportHtml = '';
  if (data) {
    const obs = summarizeObservations(data.observations);
    const ipDisplay = data.maskDirectIp
      ? `${maskIp(data.sourceIp?.directIp ?? null) ?? 'n/a'} (masked)`
      : (data.sourceIp?.directIp ?? 'n/a');
    reportHtml = `
      <section class="card">
        <h2>Report snapshot</h2>
        <div class="grid">
          <div class="stat"><div class="label">Tunnel setup</div><div class="value">${data.tunnelSetupMs ?? 'n/a'} ms</div></div>
          <div class="stat"><div class="label">Source IP check</div><div class="value">${
            data.sourceIp?.differ === true ? '<span class="badge pass">PASS</span>' : data.sourceIp?.differ === false ? '<span class="badge fail">FAIL</span>' : 'INCOMPLETE'
          }</div></div>
          <div class="stat"><div class="label">Bypass checks</div><div class="value">${data.bypass.map((b) => `<span class="badge ${b.result === 'PASS' ? 'pass' : 'fail'}">${esc(b.result)}</span> ${esc(b.mechanism.split(' ')[0] ?? '')}`).join(' · ') || 'n/a'}</div></div>
          <div class="stat"><div class="label">Mixnet requests observed</div><div class="value">${obs.total}</div></div>
        </div>
        <p class="muted small mt-10">Generated ${esc(data.environment.generatedAt)} · ${esc(data.environment.runtime)}</p>

        <h3>Part 1 · Outbound flows</h3>
        <div class="table-wrap"><table>
          <thead><tr><th>Flow</th><th>Destination</th><th>Route</th><th>Reason for clearnet</th></tr></thead>
          <tbody>${data.flows
            .map(
              (f) => `<tr>
                <td>${esc(f.label)}</td>
                <td>${esc(f.destination)}</td>
                <td><span class="badge ${f.route}">${f.route}</span></td>
                <td class="small">${esc(f.clearnetReason ?? '—')}</td>
              </tr>`,
            )
            .join('')}</tbody>
        </table></div>
        ${
          obs.total > 0
            ? `<p class="muted small mt-8">Observed mixnet requests: ${obs.ok} ok / ${obs.failed} JSON-RPC errors — ${obs.byHost
                .map((h) => `${esc(h.host)}: ${h.count}`)
                .join(', ')}</p>`
            : ''
        }

        <h3>Part 2 · Source IP seen by an echo service</h3>
        ${
          data.sourceIp
            ? `<div class="table-wrap"><table>
                <thead><tr><th>Path</th><th>IP</th></tr></thead>
                <tbody>
                  <tr><td>Mixnet</td><td class="addr">${esc(data.sourceIp.mixnetIp ?? `n/a (${data.sourceIp.mixnetError ?? 'error'})`)}</td></tr>
                  <tr><td>Direct</td><td class="addr">${esc(ipDisplay)}</td></tr>
                </tbody></table></div>
                <p class="small mt-6">Echo service: <code>${esc(data.sourceIp.echoService)}</code> — result: ${
                  data.sourceIp.differ === true ? '<span class="badge pass">PASS</span> IPs differ' : data.sourceIp.differ === false ? '<span class="badge fail">FAIL</span> same address' : 'INCOMPLETE'
                }</p>`
            : '<p class="muted">Not run.</p>'
        }

        <h3>Part 3 · Bypass check</h3>
        <div class="table-wrap"><table>
          <thead><tr><th>Mechanism</th><th>Result</th><th>Detail</th></tr></thead>
          <tbody>${data.bypass
            .map(
              (b) => `<tr>
                <td>${esc(b.mechanism)}</td>
                <td><span class="badge ${b.result === 'PASS' ? 'pass' : 'fail'}">${esc(b.result)}</span></td>
                <td class="small">${esc(b.summary)}</td>
              </tr>`,
            )
            .join('')}</tbody>
        </table></div>
        ${data.bypass
          .map(
            (b) => `<details class="mt-6"><summary class="small muted">Limits &amp; details — ${esc(b.mechanism)}</summary>
              <ul class="small">${b.limits.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
              <pre class="log">${esc(JSON.stringify(b.details, null, 2))}</pre></details>`,
          )
          .join('')}

        <h3>Part 4 · Latency (median of ${data.latencyRunsPerFlow} runs)</h3>
        <div class="table-wrap"><table>
          <thead><tr><th>Flow</th><th>Mixnet ms</th><th>Direct ms</th><th>Notes</th></tr></thead>
          <tbody>${data.latency
            .map(
              (r) => `<tr>
                <td>${esc(r.label)}</td>
                <td><strong>${r.mixnetMedianMs ?? 'n/a'}</strong> <span class="muted small">[${r.mixnetRunsMs.join(', ')}]</span></td>
                <td>${r.directMedianMs ?? 'n/a'} <span class="muted small">[${r.directRunsMs.join(', ')}]</span></td>
                <td class="small">${esc(r.notes.join('; ') || '—')}</td>
              </tr>`,
            )
            .join('')}</tbody>
        </table></div>
        <p class="muted small">Tunnel setup: ${data.tunnelSetupMs ?? 'n/a'} ms (one-time per page load).</p>

        ${
          data.notes.length > 0
            ? `<h3>Notes</h3><ul class="small">${data.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`
            : ''
        }
      </section>`;
  }

  return `
    <section class="card">
      <h2>Routing Report — live verification</h2>
      <p class="muted small">
        Runs the four parts Nym's Routing Report asks for, right here in the browser: outbound flows, source-IP echo check
        (mixnet vs direct), bypass checks (leak-guard canary + CSP canary) and latency of three real BSC Testnet flows
        through the mixnet vs a direct baseline. The direct baseline briefly opens the isolated <code>bench.html</code>
        measurement page (no wallet code, no keys).
      </p>
      <div class="row mb-6">
        <label class="small muted">Runs per flow
          <select id="runs-select">
            <option value="3" ${state.runs === 3 ? 'selected' : ''}>3</option>
            <option value="5" ${state.runs === 5 ? 'selected' : ''}>5</option>
          </select>
        </label>
        <button class="btn primary" data-action="run-verify" ${state.busy === 'verify' ? 'disabled' : ''}>${state.busy === 'verify' ? 'Running verification…' : 'Run routing verification (live)'}</button>
        <label class="small muted row"><input type="checkbox" id="mask-toggle" ${state.maskOnExport ? 'checked' : ''}/> Mask direct IP in exports</label>
        <button class="btn" data-action="download-md" ${!data ? 'disabled' : ''}>Download ROUTING_REPORT.md</button>
        <button class="btn" data-action="download-json" ${!data ? 'disabled' : ''}>Download routing-report.json</button>
      </div>
      <pre class="log" id="verify-log">${logText}</pre>
    </section>
    ${reportHtml || '<div class="msg info">No report yet. Click “Run routing verification (live)” — the first run loads the mixnet WASM client and may take ~15–30 s.</div>'}`;
}

function renderFlowsView(): string {
  const guardEvents = recorder.snapshotGuardEvents();
  const observations = recorder.snapshotObservations();
  return `
    <section class="card">
      <h2>Outbound flows (declared)</h2>
      <p class="muted small">Every destination QuietKey can contact. Clearnet flows always carry their reason.</p>
      <div class="table-wrap"><table>
        <thead><tr><th>ID</th><th>Flow</th><th>Destination</th><th>Hosts</th><th>Route</th><th>Reason / notes</th></tr></thead>
        <tbody>${OUTBOUND_FLOWS.map(
          (f) => `<tr>
            <td class="mono small">${esc(f.id)}</td>
            <td>${esc(f.label)}</td>
            <td class="small">${esc(f.destination)}</td>
            <td class="mono small">${esc(f.hosts.join(', '))}</td>
            <td><span class="badge ${f.route}">${f.route}</span></td>
            <td class="small">${esc(f.clearnetReason ?? f.notes ?? '—')}</td>
          </tr>`,
        ).join('')}</tbody>
      </table></div>
      <h3>What QuietKey does not contact</h3>
      <ul class="small muted">
        <li>No analytics, telemetry, error reporting or external fonts/images; no third-party CDN.</li>
        <li>No cross-origin iframes, no wallet-connector SDKs, no swap widget, no on-ramp vendor SDK, no hardware-wallet vendor page (all outside the reach of a web runtime's routing).</li>
        <li>No WebSocket relays other than the Nym entry gateway.</li>
      </ul>
    </section>
    <section class="card">
      <h2>Runtime observations</h2>
      <p class="muted small">Requests observed this session: <strong>${observations.length}</strong> · Leak-guard events: <strong>${guardEvents.length}</strong></p>
      <div class="table-wrap"><table>
        <thead><tr><th>Time</th><th>Host (mixnet)</th><th>Method</th><th>ms</th><th>Status</th><th>Note</th></tr></thead>
        <tbody>${
          observations.length === 0
            ? '<tr><td colspan="6" class="muted">No mixnet requests yet.</td></tr>'
            : observations
                .slice(-25)
                .reverse()
                .map(
                  (o) => `<tr>
                    <td class="mono small">${esc(o.ts.slice(11, 19))}</td>
                    <td class="mono small">${esc(o.host)}</td>
                    <td class="mono small">${esc(o.rpcMethod ?? o.method)}</td>
                    <td>${o.durationMs}</td>
                    <td>${o.ok ? 'ok' : 'error'}</td>
                    <td class="small">${esc(o.note ?? '')}</td>
                  </tr>`,
                )
                .join('')
        }</tbody>
      </table></div>
      ${
        guardEvents.length > 0
          ? `<h3>Leak-guard events</h3><div class="table-wrap"><table>
              <thead><tr><th>Time</th><th>Via</th><th>Host</th><th>Action</th><th>Canary</th></tr></thead>
              <tbody>${guardEvents
                .map(
                  (e) => `<tr><td class="mono small">${esc(e.ts.slice(11, 19))}</td><td>${esc(e.via)}</td><td class="mono small">${esc(e.host)}</td><td>${esc(e.action)}</td><td>${e.canary ? 'yes (CSP/guard self-test)' : 'no'}</td></tr>`,
                )
                .join('')}</tbody>
            </table></div>`
          : ''
      }
    </section>`;
}

function renderAboutView(): string {
  return `
    <section class="card">
      <h2>QuietKey — a mixnet-only BNB Chain wallet in the browser</h2>
      <p class="muted">
        A browser wallet for BNB Chain whose every RPC call (reads, token balances, gas estimation, signing checks and raw
        transaction broadcast) travels through the <strong>Nym mixnet</strong> via <code>@nymproject/mix-fetch</code>.
        The direct path to RPC hosts is removed at the platform level by a Content Security Policy, and a leak guard
        detects (and blocks) any direct request to a routed host. The app then measures and reports its own routing.
      </p>
      <h3>How the four scoring areas are covered</h3>
      <ul class="small">
        <li><strong>Network flow coverage (30%)</strong> — every outbound flow declared and marked mixnet/clearnet with reasons (Outbound Flows tab + report part 1); no third-party SDKs, iframes, fonts or analytics.</li>
        <li><strong>Routing report (25%)</strong> — parts 2–4 generated live in the browser (echo source-IP comparison, leak-guard + CSP canaries, 3 real BSC Testnet flows timed mixnet vs direct) and exportable as Markdown/JSON; Node harness cross-checks the bypass check with <code>net.client.socket</code>.</li>
        <li><strong>BNB Chain E2E (25%)</strong> — create/import testnet key, tBNB + BEP-20 balances, nonce, send tBNB or a BEP-20 transfer on BSC Testnet (chainId 97) with a real tx hash + BscScan link; read-only demos on BSC mainnet (56) and opBNB (204).</li>
        <li><strong>BNB stack (20%)</strong> — BEP-20 ABI (balanceOf/transfer/decimals/symbol), EIP-1559 and legacy transactions, chain IDs 97/56/204, BscScan explorer links.</li>
      </ul>
      <h3>Run the Node harness (cross-check)</h3>
      <pre class="log">npm install
npm run report:node   # Node 22.17+ or 24.2+, writes reports/routing-report-node.md|json</pre>
      <p class="muted small">
        Limitations stated up front: the mixnet adds seconds of latency (tunnel setup 4–30 s, first request to a host
        several seconds); the exit gateway (IPR) sees the destination host and port (TLS payload stays encrypted); DNS for
        nym-api and the gateway hostname is resolved by the browser; the app shell is served by the static host. For these
        reasons QuietKey is not for MEV-sensitive swaps or bulk uploads.
      </p>
      <h3>Content Security Policy in force on this page</h3>
      <pre class="log">${esc(document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '(no meta CSP found)')}</pre>
      <p class="muted small">Routed RPC hosts are absent from <code>connect-src</code> on purpose: the mixnet path never opens a connection to them from the page, so any direct path is refused by the browser.</p>
    </section>`;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
function persistReport(report: RoutingReportData | null): void {
  try {
    if (report) localStorage.setItem(LAST_REPORT_KEY, JSON.stringify(report));
    else localStorage.removeItem(LAST_REPORT_KEY);
  } catch {
    /* quota or private mode */
  }
}

async function refreshPortfolio(): Promise<void> {
  if (!state.address) return;
  state.busy = 'portfolio';
  state.portfolioError = null;
  render();
  try {
    const rpc = createMixnetRpc(state.chain, { timeoutMs: 90_000, maxRetries: 1 });
    state.portfolio = await loadPortfolio(rpc, state.chain, state.address);
  } catch (error) {
    state.portfolioError = error instanceof Error ? error.message : String(error);
  } finally {
    state.busy = null;
    render();
  }
}

async function prepare(): Promise<void> {
  if (!state.key) return;
  state.sendError = null;
  state.broadcast = null;
  state.receipt = null;
  state.receiptError = null;
  state.prepared = null;
  const f = state.sendForm;
  if (!isAddressLike(f.to)) {
    state.sendError = 'Enter a valid recipient address (0x… 40 hex chars).';
    render();
    return;
  }
  const chain = BSC_TESTNET;
  const token = chain.tokens.find((t) => t.address === f.asset);
  let amount: bigint;
  try {
    amount = parseAmount(f.amount, token ? token.decimals : 18);
    if (amount <= 0n) throw new Error('Amount must be greater than zero');
  } catch (error) {
    state.sendError = error instanceof Error ? error.message : String(error);
    render();
    return;
  }
  state.busy = 'prepare';
  render();
  try {
    const rpc = createMixnetRpc(chain, { timeoutMs: 90_000, maxRetries: 1 });
    state.prepared = await prepareTransfer(rpc, state.key, {
      chain,
      from: state.address as Hex,
      to: f.to,
      asset: token ? token.address : 'native',
      amount,
      feeMode: f.feeMode,
    });
  } catch (error) {
    state.sendError = error instanceof Error ? error.message : String(error);
  } finally {
    state.busy = null;
    render();
  }
}

async function broadcast(): Promise<void> {
  if (!state.prepared) return;
  state.busy = 'broadcast';
  state.receipt = null;
  state.receiptError = null;
  render();
  try {
    const rpc = createMixnetRpc(BSC_TESTNET, { timeoutMs: 120_000, maxRetries: 1 });
    const result = await broadcastTransfer(rpc, state.prepared);
    state.broadcast = result;
    state.busy = null;
    render();
    if (result.accepted) {
      state.busy = 'receipt';
      render();
      try {
        state.receipt = await waitForReceipt(rpc, result.txHash, { tries: 15, intervalMs: 4000 });
      } catch (error) {
        state.receiptError = error instanceof Error ? error.message : String(error);
      } finally {
        state.busy = null;
        render();
      }
    }
  } catch (error) {
    state.sendError = error instanceof Error ? error.message : String(error);
    state.busy = null;
    render();
  }
}

async function checkReceipt(): Promise<void> {
  if (!state.broadcast) return;
  state.busy = 'receipt';
  state.receiptError = null;
  render();
  try {
    const rpc = createMixnetRpc(BSC_TESTNET, { timeoutMs: 90_000, maxRetries: 1 });
    state.receipt = await fetchReceipt(rpc, state.broadcast.txHash);
    if (!state.receipt) state.receiptError = 'No receipt yet — the transaction may still be pending.';
  } catch (error) {
    state.receiptError = error instanceof Error ? error.message : String(error);
  } finally {
    state.busy = null;
    render();
  }
}

async function runVerify(): Promise<void> {
  if (state.busy === 'verify') return;
  // Open the isolated bench tab synchronously inside the click gesture so pop-up
  // blockers allow it; the tab stays idle until the latency phase needs it.
  const benchWindow = window.open('./bench.html', 'quietkey-bench');
  state.busy = 'verify';
  state.verifyLog = [];
  render();
  const pushLog = (line: string): void => {
    state.verifyLog.push(`${new Date().toISOString().slice(11, 19)}  ${line}`);
    const el = document.getElementById('verify-log');
    if (el) el.textContent = state.verifyLog.join('\n');
    if (el) el.scrollTop = el.scrollHeight;
  };
  try {
    const report = await runBrowserVerification({
      privateKey: state.key ?? undefined,
      runs: state.runs,
      onProgress: pushLog,
      benchWindow,
    });
    state.lastReport = report;
    persistReport(report);
    pushLog('Verification complete. Report ready to download.');
  } catch (error) {
    pushLog(`Verification failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    state.busy = null;
    render();
  }
}

function exportReport(mask: boolean): RoutingReportData | null {
  if (!state.lastReport) return null;
  const copy: RoutingReportData = JSON.parse(JSON.stringify(state.lastReport)) as RoutingReportData;
  copy.maskDirectIp = mask;
  if (mask && copy.sourceIp?.directIp) copy.sourceIp.directIp = maskIp(copy.sourceIp.directIp);
  return copy;
}

function download(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement | null;
  const button = target?.closest<HTMLElement>('[data-action]');
  if (!button) return;
  const action = button.dataset.action;

  switch (action) {
    case 'nav': {
      const view = button.dataset.view as View | undefined;
      if (view) {
        state.view = view;
        render();
      }
      break;
    }
    case 'generate-key': {
      const key = generateTestnetKey();
      storeKey(key);
      state.key = key;
      state.address = accountFromKey(key).address;
      state.portfolio = null;
      state.prepared = null;
      state.broadcast = null;
      toast('Testnet-only key generated and stored in this browser (localStorage). Never send real funds to it.', 'ok');
      render();
      break;
    }
    case 'import-key': {
      const input = document.getElementById('import-key') as HTMLInputElement | null;
      const value = input?.value.trim() ?? '';
      if (!isPrivateKeyHex(value)) {
        toast('That is not a 0x-prefixed 32-byte hex private key.', 'err');
        render();
        break;
      }
      storeKey(value);
      state.key = value;
      state.address = accountFromKey(value).address;
      state.portfolio = null;
      toast('Testnet key imported (stored in this browser only).', 'ok');
      render();
      break;
    }
    case 'clear-key': {
      clearStoredKey();
      state.key = null;
      state.address = null;
      state.portfolio = null;
      state.portfolioError = null;
      state.prepared = null;
      state.broadcast = null;
      toast('Key cleared from this browser.', 'info');
      render();
      break;
    }
    case 'copy-address': {
      if (state.address) {
        void navigator.clipboard.writeText(state.address).then(
          () => toast('Address copied.', 'ok'),
          () => toast('Clipboard unavailable.', 'err'),
        );
        render();
      }
      break;
    }
    case 'refresh-portfolio':
      void refreshPortfolio();
      break;
    case 'prepare':
      void prepare();
      break;
    case 'cancel-prepared':
      state.prepared = null;
      state.sendError = null;
      render();
      break;
    case 'broadcast':
      void broadcast();
      break;
    case 'check-receipt':
      void checkReceipt();
      break;
    case 'run-verify':
      void runVerify();
      break;
    case 'download-md': {
      const data = exportReport(state.maskOnExport);
      if (data) download('ROUTING_REPORT.md', buildRoutingReportMarkdown(data), 'text/markdown');
      break;
    }
    case 'download-json': {
      const data = exportReport(state.maskOnExport);
      if (data) download('routing-report.json', buildRoutingReportJson(data), 'application/json');
      break;
    }
  }
});

document.addEventListener('input', (event) => {
  const el = event.target as HTMLInputElement | HTMLSelectElement | null;
  if (!el) return;
  switch (el.id) {
    case 'send-to':
      state.sendForm.to = el.value;
      break;
    case 'send-amount':
      state.sendForm.amount = el.value;
      break;
    case 'send-asset':
      state.sendForm.asset = el.value;
      break;
    case 'send-feemode':
      state.sendForm.feeMode = el.value === 'legacy' ? 'legacy' : 'eip1559';
      break;
  }
});

document.addEventListener('change', (event) => {
  const el = event.target as HTMLInputElement | HTMLSelectElement | null;
  if (!el) return;
  if (el.id === 'chain-select') {
    const next = CHAINS.find((c) => c.id === Number(el.value));
    if (next) {
      state.chain = next;
      state.portfolio = null;
      state.portfolioError = null;
      state.prepared = null;
      state.broadcast = null;
      render();
    }
  } else if (el.id === 'runs-select') {
    state.runs = Number(el.value) === 5 ? 5 : 3;
  } else if (el.id === 'mask-toggle') {
    state.maskOnExport = (el as HTMLInputElement).checked;
  }
});

render();
