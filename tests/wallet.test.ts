import { test } from 'node:test';
import assert from 'node:assert/strict';

import { keccak256, parseTransaction } from 'viem';
import {
  accountFromKey,
  addressFromKey,
  assertTestnetSigning,
  generateTestnetKey,
  isPrivateKeyHex,
  prepareSignedSelfTransfers,
  signTransfer,
} from '../src/core/wallet.ts';
import {
  decodeBalance,
  decodeDecimals,
  encodeBalanceOf,
  encodeDecimals,
  encodeSymbol,
  encodeTransfer,
  formatAmount,
  parseAmount,
} from '../src/core/abi.ts';

test('generated testnet keys are valid 32-byte hex keys and addresses are deterministic', () => {
  const key = generateTestnetKey();
  assert.ok(isPrivateKeyHex(key));
  assert.ok(isPrivateKeyHex(key.toLowerCase()));
  assert.equal(addressFromKey(key), accountFromKey(key).address);
  assert.match(addressFromKey(key), /^0x[0-9a-fA-F]{40}$/);
  assert.notEqual(generateTestnetKey(), generateTestnetKey());
  assert.equal(isPrivateKeyHex('0x1234'), false);
});

test('mainnet signing is refused; testnet signing is allowed', () => {
  assert.doesNotThrow(() => assertTestnetSigning(97));
  assert.throws(() => assertTestnetSigning(56), /refuses to sign/);
  assert.throws(() => assertTestnetSigning(204), /refuses to sign/);
  assert.throws(() => assertTestnetSigning(9999), /Unknown chainId/);
});

test('EIP-1559 testnet transfer signs locally and parses back correctly', async () => {
  const key = generateTestnetKey();
  const account = accountFromKey(key);
  const raw = await signTransfer(account, {
    chainId: 97,
    nonce: 4,
    to: '0x000000000000000000000000000000000000dEaD',
    value: 1234n,
    gas: 21000n,
    maxFeePerGas: 2_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    type: 'eip1559',
  });
  const parsed = parseTransaction(raw);
  assert.equal(parsed.type, 'eip1559');
  assert.equal(parsed.chainId, 97);
  assert.equal(parsed.nonce, 4);
  assert.equal(parsed.to?.toLowerCase(), '0x000000000000000000000000000000000000dead');
  assert.equal(parsed.value, 1234n);
  assert.equal(parsed.gas, 21000n);
  assert.equal(parsed.maxFeePerGas, 2_000_000_000n);
  assert.equal(parsed.maxPriorityFeePerGas, 1_000_000_000n);
  assert.match(keccak256(raw), /^0x[0-9a-f]{64}$/);
});

test('legacy testnet transfer signs and refuses mainnet', async () => {
  const account = accountFromKey(generateTestnetKey());
  const raw = await signTransfer(account, {
    chainId: 97,
    nonce: 0,
    to: account.address,
    value: 0n,
    gas: 21000n,
    gasPrice: 1_000_000_000n,
    type: 'legacy',
  });
  const parsed = parseTransaction(raw);
  assert.equal(parsed.type, 'legacy');
  assert.equal(parsed.chainId, 97);
  assert.equal(parsed.gasPrice, 1_000_000_000n);

  await assert.rejects(
    () =>
      signTransfer(account, {
        chainId: 56,
        nonce: 0,
        to: account.address,
        value: 0n,
        gas: 21000n,
        gasPrice: 1_000_000_000n,
        type: 'legacy',
      }),
    /refuses to sign/,
  );
});

test('prepareSignedSelfTransfers produces consecutive nonces with BEP-20 transfer calldata', async () => {
  const account = accountFromKey(generateTestnetKey());
  const signed = await prepareSignedSelfTransfers(account, {
    chainId: 97,
    baseNonce: 10,
    count: 3,
    gas: 21000n,
    maxFeePerGas: 2_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
  });
  assert.equal(signed.length, 3);
  assert.deepEqual(
    signed.map((s) => parseTransaction(s.raw).nonce),
    [10, 11, 12],
  );
  for (const s of signed) {
    const parsed = parseTransaction(s.raw);
    assert.equal(parsed.chainId, 97);
    assert.equal(parsed.value ?? 0n, 0n);
    assert.equal(parsed.to?.toLowerCase(), account.address.toLowerCase());
  }

  const data = encodeTransfer('0x000000000000000000000000000000000000dEaD', 1000n);
  assert.ok(data.startsWith('0xa9059cbb'), 'transfer selector');
});

test('BEP-20 call encoding helpers match the ERC-20 selectors and decode values', () => {
  const owner = '0x000000000000000000000000000000000000dEaD';
  assert.ok(encodeBalanceOf(owner).startsWith('0x70a08231'));
  assert.equal(encodeDecimals(), '0x313ce567');
  assert.ok(encodeSymbol().startsWith('0x95d89b41'));
  assert.equal(decodeBalance(`0x${(255n).toString(16).padStart(64, '0')}`), 255n);
  assert.equal(decodeDecimals(`0x${(18).toString(16).padStart(64, '0')}`), 18);
});

test('amount helpers parse and format token amounts', () => {
  assert.equal(parseAmount('1.5', 18), 1_500_000_000_000_000_000n);
  assert.equal(formatAmount(1_500_000_000_000_000_000n, 18), '1.5');
  assert.equal(formatAmount(0n, 18), '0');
  assert.throws(() => parseAmount('abc', 18));
  assert.throws(() => parseAmount('-1', 18));
});
