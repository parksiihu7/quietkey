import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BENCH_CSP, CLEARNET_ALLOWED_HOSTS, PRODUCTION_CSP, ECHO_SERVICES } from '../src/core/csp.ts';
import { CHAINS } from '../src/core/chains.ts';
import { OUTBOUND_FLOWS, clearnetHosts, flowById, routedHosts } from '../src/core/flows.ts';

test('production CSP enforces the bypass check: routed RPC hosts are absent from connect-src', () => {
  assert.match(PRODUCTION_CSP, /default-src 'none'/);
  assert.match(PRODUCTION_CSP, /script-src 'self' 'wasm-unsafe-eval'/);
  assert.match(PRODUCTION_CSP, /worker-src 'self' blob:/);
  assert.match(PRODUCTION_CSP, /connect-src [^;]*https:\/\/validator\.nymtech\.net/);
  assert.match(PRODUCTION_CSP, /connect-src [^;]*wss:/);
  for (const echo of ECHO_SERVICES) assert.ok(PRODUCTION_CSP.includes(echo), `echo host ${echo} should be allowed`);

  const connectSrc = PRODUCTION_CSP.split('; ').find((d) => d.startsWith('connect-src')) ?? '';
  for (const chain of CHAINS) {
    for (const url of chain.rpcUrls) {
      const host = new URL(url).hostname;
      assert.ok(!connectSrc.includes(host), `routed host ${host} must NOT be in connect-src`);
      assert.ok(!PRODUCTION_CSP.includes(host), `routed host ${host} must NOT appear anywhere in the wallet CSP`);
    }
  }
});

test('bench CSP (measurement-only page) allows the direct RPC hosts', () => {
  const connectSrc = BENCH_CSP.split('; ').find((d) => d.startsWith('connect-src')) ?? '';
  assert.ok(connectSrc.includes('bsc-testnet-rpc.publicnode.com'));
});

test('every clearnet flow carries a reason; tunnel flows exist', () => {
  const ids = new Set<string>();
  for (const flow of OUTBOUND_FLOWS) {
    assert.ok(!ids.has(flow.id), `duplicate flow id ${flow.id}`);
    ids.add(flow.id);
    if (flow.route === 'clearnet') {
      assert.ok(flow.clearnetReason && flow.clearnetReason.length > 20, `${flow.id} needs a clearnet reason`);
    } else {
      assert.equal(flow.route, 'mixnet');
    }
  }
  assert.equal(flowById('tunnel-nym-api')?.route, 'clearnet');
  assert.equal(flowById('tunnel-gateway')?.route, 'clearnet');
});

test('all chain RPC hosts are declared as mixnet flows and never as wallet-page clearnet hosts', () => {
  const routed = new Set(routedHosts());
  // Clearnet hosts the wallet page may contact (the direct-baseline bench page is a separate document).
  const walletClearnet = new Set(OUTBOUND_FLOWS.filter((f) => f.route === 'clearnet' && f.category !== 'baseline').flatMap((f) => [...f.hosts]));
  for (const chain of CHAINS) {
    for (const url of chain.rpcUrls) {
      const host = new URL(url).hostname;
      assert.ok(routed.has(host), `${host} should be a routed (mixnet) host`);
      assert.ok(!walletClearnet.has(host), `${host} must not be a clearnet host of the wallet page`);
    }
  }
  // The only clearnet flow that names an RPC host is the isolated bench baseline (measurement only).
  for (const f of OUTBOUND_FLOWS) {
    if (f.route === 'clearnet' && f.category === 'baseline') {
      assert.ok((f.clearnetReason ?? '').includes('bench'));
    }
  }
  assert.ok(clearnetHosts().includes('api.ipify.org'));
  const echoHosts = new Set(ECHO_SERVICES.map((e) => new URL(e).hostname));
  for (const allowed of CLEARNET_ALLOWED_HOSTS) {
    if (echoHosts.has(allowed)) continue; // echo hosts are used on both paths on purpose (mixnet check + direct comparison)
    assert.ok(!routed.has(allowed), `${allowed} is clearnet-only, must not be flagged as routed`);
  }
  for (const h of echoHosts) assert.ok(routed.has(h), `echo host ${h} is routed for the mixnet check`);
});
