/**
 * Testnet-only key handling and transaction signing.
 *
 * QuietKey holds an ephemeral, testnet-only key (generated in the browser or
 * imported) and REFUSES to sign anything for a mainnet chain. Mainnet RPC use is
 * read-only. No real funds, no real keys are ever handled by this codebase.
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { PrivateKeyAccount } from 'viem/accounts';
import { chainById } from './chains.ts';

export type Hex = `0x${string}`;

export interface TransferRequest {
  chainId: number;
  nonce: number;
  to: Hex;
  value: bigint;
  gas: bigint;
  /** EIP-1559 fields */
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  /** Legacy field */
  gasPrice?: bigint;
  data?: Hex;
  type: 'eip1559' | 'legacy';
}

export function isPrivateKeyHex(value: string): value is Hex {
  return /^0x[0-9a-fA-F]{64}$/.test(value.trim());
}

/** Generate a fresh random test key (never use it with real funds). */
export function generateTestnetKey(): Hex {
  return generatePrivateKey();
}

export function accountFromKey(privateKey: Hex): PrivateKeyAccount {
  return privateKeyToAccount(privateKey);
}

export function addressFromKey(privateKey: Hex): Hex {
  return privateKeyToAccount(privateKey).address;
}

/**
 * Guard: signing is only allowed on a testnet chain that QuietKey knows.
 * Throws for mainnet chains (56, 204).
 */
export function assertTestnetSigning(chainId: number): void {
  const chain = chainById(chainId);
  if (!chain) throw new Error(`Unknown chainId ${chainId}: QuietKey refuses to sign.`);
  if (chain.readOnly || !chain.testnet) {
    throw new Error(
      `QuietKey refuses to sign for ${chain.name} (chainId ${chainId}): mainnet is read-only in this wallet. Use BSC Testnet (97).`,
    );
  }
}

/**
 * Sign a transfer locally and return the raw serialized transaction
 * (what eth_sendRawTransaction takes). Works for EIP-1559 and legacy txs.
 */
export async function signTransfer(account: PrivateKeyAccount, req: TransferRequest): Promise<Hex> {
  assertTestnetSigning(req.chainId);
  if (req.type === 'eip1559') {
    if (req.maxFeePerGas === undefined || req.maxPriorityFeePerGas === undefined) {
      throw new Error('EIP-1559 transfer needs maxFeePerGas and maxPriorityFeePerGas');
    }
    return account.signTransaction({
      type: 'eip1559',
      chainId: req.chainId,
      nonce: req.nonce,
      to: req.to,
      value: req.value,
      gas: req.gas,
      maxFeePerGas: req.maxFeePerGas,
      maxPriorityFeePerGas: req.maxPriorityFeePerGas,
      data: req.data,
    });
  }
  if (req.gasPrice === undefined) throw new Error('Legacy transfer needs gasPrice');
  return account.signTransaction({
    type: 'legacy',
    chainId: req.chainId,
    nonce: req.nonce,
    to: req.to,
    value: req.value,
    gas: req.gas,
    gasPrice: req.gasPrice,
    data: req.data,
  });
}

export interface SignedTransferForLatency {
  raw: Hex;
  nonce: number;
}

/**
 * Prepare `count` signed 0-value self-transfers with consecutive nonces for the
 * eth_sendRawTransaction latency flow. Signed locally; nothing is broadcast here.
 */
export async function prepareSignedSelfTransfers(
  account: PrivateKeyAccount,
  params: {
    chainId: number;
    baseNonce: number;
    count: number;
    gas: bigint;
    maxFeePerGas: bigint;
    maxPriorityFeePerGas: bigint;
  },
): Promise<SignedTransferForLatency[]> {
  const out: SignedTransferForLatency[] = [];
  for (let i = 0; i < params.count; i++) {
    const nonce = params.baseNonce + i;
    const raw = await signTransfer(account, {
      chainId: params.chainId,
      nonce,
      to: account.address,
      value: 0n,
      gas: params.gas,
      maxFeePerGas: params.maxFeePerGas,
      maxPriorityFeePerGas: params.maxPriorityFeePerGas,
      type: 'eip1559',
    });
    out.push({ raw, nonce });
  }
  return out;
}
