import { test } from 'node:test';
import assert from 'node:assert/strict';

import { JsonRpcError, RpcClient, TransportError, encodeRpcRequest, parseRpcResponse } from '../src/core/rpc.ts';
import type { FetchLike } from '../src/core/rpc.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('encodeRpcRequest produces a JSON-RPC 2.0 envelope', () => {
  const parsed = JSON.parse(encodeRpcRequest(7, 'eth_blockNumber', [])) as { jsonrpc: string; id: number; method: string; params: unknown[] };
  assert.equal(parsed.jsonrpc, '2.0');
  assert.equal(parsed.id, 7);
  assert.equal(parsed.method, 'eth_blockNumber');
  assert.deepEqual(parsed.params, []);
});

test('parseRpcResponse handles result, error and non-JSON bodies', () => {
  assert.deepEqual(parseRpcResponse<{ ok: boolean }>('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}'), {
    ok: true,
    result: { ok: true },
  });
  const err = parseRpcResponse('{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"boom"}}');
  assert.equal(err.ok, false);
  if (!err.ok) {
    assert.equal(err.error.code, -32000);
    assert.equal(err.error.message, 'boom');
  }
  assert.throws(() => parseRpcResponse('not json'), TransportError);
  assert.throws(() => parseRpcResponse('{"jsonrpc":"2.0","id":1}'), TransportError);
});

test('RpcClient returns the result and records an observation', async () => {
  const observations: Array<{ rpcMethod: string; ok: boolean }> = [];
  const fetchFn: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { id: number; method: string };
    return jsonResponse({ jsonrpc: '2.0', id: body.id, result: '0x10' });
  };
  const client = new RpcClient({
    fetchFn,
    urls: ['https://rpc-a.example'],
    onObservation: (o) => observations.push({ rpcMethod: o.rpcMethod, ok: o.ok }),
  });
  const result = await client.call<string>('eth_blockNumber');
  assert.equal(result, '0x10');
  assert.equal(observations.length, 1);
  assert.deepEqual(observations[0], { rpcMethod: 'eth_blockNumber', ok: true });
});

test('JSON-RPC errors are not retried and do not fall through to another endpoint', async () => {
  let calls = 0;
  const fetchFn: FetchLike = async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init?.body)) as { id: number };
    return jsonResponse({ jsonrpc: '2.0', id: body.id, error: { code: -32000, message: 'insufficient funds' } });
  };
  const client = new RpcClient({ fetchFn, urls: ['https://a.example', 'https://b.example'], maxRetries: 2 });
  await assert.rejects(() => client.call('eth_sendRawTransaction', ['0x00']), JsonRpcError);
  assert.equal(calls, 1);
});

test('transport failures retry within the same endpoint, then fail closed with TransportError', async () => {
  let calls = 0;
  const fetchFn: FetchLike = async () => {
    calls++;
    if (calls === 1) throw new TypeError('network down');
    return jsonResponse({ jsonrpc: '2.0', id: 99, result: '0xok' });
  };
  const client = new RpcClient({ fetchFn, urls: ['https://a.example'], maxRetries: 1, retryDelayMs: 1 });
  assert.equal(await client.call<string>('eth_blockNumber'), '0xok');
  assert.equal(calls, 2);

  const failing: FetchLike = async () => {
    throw new TypeError('tunnel down');
  };
  const bad = new RpcClient({ fetchFn: failing, urls: ['https://a.example', 'https://b.example'], maxRetries: 0, retryDelayMs: 1 });
  await assert.rejects(
    () => bad.call('eth_blockNumber'),
    (error: unknown) => error instanceof TransportError && /does not fall back to the clearnet/.test(error.message),
  );
});

test('RpcClient falls back to the next endpoint in the same routed list on transport error', async () => {
  const seen: string[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    seen.push(url);
    if (url.includes('a.example')) throw new TypeError('reset');
    const body = JSON.parse(String(init?.body)) as { id: number };
    return jsonResponse({ jsonrpc: '2.0', id: body.id, result: '0x1' });
  };
  const client = new RpcClient({ fetchFn, urls: ['https://a.example', 'https://b.example'], maxRetries: 0, retryDelayMs: 1 });
  assert.equal(await client.call<string>('eth_blockNumber'), '0x1');
  assert.deepEqual(seen, ['https://a.example', 'https://b.example']);
});

test('noRetry disables retries for latency samples', async () => {
  let calls = 0;
  const fetchFn: FetchLike = async () => {
    calls++;
    throw new TypeError('reset');
  };
  const client = new RpcClient({ fetchFn, urls: ['https://a.example'], maxRetries: 3, retryDelayMs: 1 });
  await assert.rejects(() => client.call('eth_blockNumber', [], { noRetry: true }), TransportError);
  assert.equal(calls, 1);
});
