/**
 * Wallet service: key storage (testnet only), portfolio reads and the
 * sign → broadcast → receipt flow, all over mixnet RPC.
 */
import { keccak256 } from 'viem';
import type { ChainConfig, TokenConfig } from '../core/chains.ts';
import { RpcClient, JsonRpcError } from '../core/rpc.ts';
import { decodeBalance, decodeSymbol, encodeBalanceOf, encodeSymbol, encodeTransfer } from '../core/abi.ts';
import { accountFromKey, assertTestnetSigning, signTransfer } from '../core/wallet.ts';
import type { Hex } from '../core/wallet.ts';
import { createMixnetRpc } from './mixnetRpc.ts';

const KEY_STORAGE = 'quietkey.testnet.privateKey.v1';

export function loadStoredKey(): Hex | null {
  try {
    const value = localStorage.getItem(KEY_STORAGE);
    return value && /^0x[0-9a-fA-F]{64}$/.test(value) ? (value as Hex) : null;
  } catch {
    return null;
  }
}

export function storeKey(privateKey: Hex): void {
  localStorage.setItem(KEY_STORAGE, privateKey);
}

export function clearStoredKey(): void {
  localStorage.removeItem(KEY_STORAGE);
}

export interface TokenBalance {
  token: TokenConfig;
  balance: bigint | null;
  symbol: string;
  error?: string;
}

export interface Portfolio {
  blockNumber: bigint;
  nativeBalance: bigint;
  nonce: number | null;
  tokens: TokenBalance[];
}

export function hexToBigInt(hex: string): bigint {
  return hex === '0x' ? 0n : BigInt(hex);
}

export async function loadPortfolio(rpc: RpcClient, chain: ChainConfig, address: Hex): Promise<Portfolio> {
  const blockHex = await rpc.call<string>('eth_blockNumber');
  const balanceHex = await rpc.call<string>('eth_getBalance', [address, 'latest']);
  let nonce: number | null;
  try {
    const nonceHex = await rpc.call<string>('eth_getTransactionCount', [address, 'pending']);
    nonce = Number(BigInt(nonceHex));
  } catch {
    nonce = null;
  }
  const tokens: TokenBalance[] = [];
  for (const token of chain.tokens) {
    try {
      const data = encodeBalanceOf(address);
      const result = await rpc.call<string>('eth_call', [{ to: token.address, data }, 'latest']);
      const balance = decodeBalance(result as Hex);
      let symbol = token.symbol;
      try {
        const symHex = await rpc.call<string>('eth_call', [{ to: token.address, data: encodeSymbol() }, 'latest']);
        const decoded = decodeSymbol(symHex as Hex);
        if (decoded) symbol = decoded;
      } catch {
        /* keep configured symbol */
      }
      tokens.push({ token, balance, symbol });
    } catch (error) {
      tokens.push({
        token,
        balance: null,
        symbol: token.symbol,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return {
    blockNumber: hexToBigInt(blockHex),
    nativeBalance: hexToBigInt(balanceHex),
    nonce,
    tokens,
  };
}

export interface FeeData {
  gasPrice: bigint;
  maxPriorityFeePerGas: bigint;
  baseFeePerGas: bigint | null;
}

export async function loadFeeData(rpc: RpcClient): Promise<FeeData> {
  const gasPriceHex = await rpc.call<string>('eth_gasPrice');
  const gasPrice = hexToBigInt(gasPriceHex);
  let maxPriorityFeePerGas: bigint;
  try {
    maxPriorityFeePerGas = hexToBigInt(await rpc.call<string>('eth_maxPriorityFeePerGas'));
  } catch {
    maxPriorityFeePerGas = gasPrice;
  }
  let baseFeePerGas: bigint | null = null;
  try {
    const block = await rpc.call<{ baseFeePerGas?: string }>('eth_getBlockByNumber', ['latest', false]);
    if (block?.baseFeePerGas) baseFeePerGas = hexToBigInt(block.baseFeePerGas);
  } catch {
    baseFeePerGas = null;
  }
  return { gasPrice, maxPriorityFeePerGas, baseFeePerGas };
}

export interface TransferDraft {
  chain: ChainConfig;
  from: Hex;
  to: Hex;
  /** 'native' for tBNB, or a BEP-20 contract address */
  asset: 'native' | Hex;
  /** amount in base units (wei / token decimals) */
  amount: bigint;
  feeMode: 'eip1559' | 'legacy';
  /** optional overrides from the review screen */
  nonce?: number;
  gasLimit?: bigint;
}

export interface PreparedTransfer {
  raw: Hex;
  hash: Hex;
  nonce: number;
  gasLimit: bigint;
  type: 'eip1559' | 'legacy';
  maxFeePerGas?: bigint;
  maxPriorityFeePerGas?: bigint;
  gasPrice?: bigint;
  data?: Hex;
  value: bigint;
  to: Hex;
}

function withBuffer(value: bigint, percent: number): bigint {
  return (value * BigInt(100 + percent) + 99n) / 100n;
}

export async function prepareTransfer(rpc: RpcClient, privateKey: Hex, draft: TransferDraft): Promise<PreparedTransfer> {
  assertTestnetSigning(draft.chain.id);
  const account = accountFromKey(privateKey);
  const nonce =
    draft.nonce ?? Number(BigInt(await rpc.call<string>('eth_getTransactionCount', [account.address, 'pending'])));

  let to = draft.to;
  let value: bigint;
  let data: Hex | undefined;
  if (draft.asset === 'native') {
    value = draft.amount;
  } else {
    value = 0n;
    data = encodeTransfer(draft.to, draft.amount);
    to = draft.asset; // call the BEP-20 contract
  }

  let gasLimit = draft.gasLimit;
  if (gasLimit === undefined) {
    const estimateHex = await rpc.call<string>('eth_estimateGas', [
      {
        from: account.address,
        to,
        value: `0x${value.toString(16)}`,
        ...(data ? { data } : {}),
      },
    ]);
    gasLimit = withBuffer(hexToBigInt(estimateHex), 20);
  }

  const fees = await loadFeeData(rpc);
  if (draft.feeMode === 'legacy') {
    const gasPrice = withBuffer(fees.gasPrice, 10);
    const raw = await signTransfer(account, {
      chainId: draft.chain.id,
      nonce,
      to,
      value,
      gas: gasLimit,
      gasPrice,
      data,
      type: 'legacy',
    });
    return {
      raw,
      hash: keccak256(raw),
      nonce,
      gasLimit,
      type: 'legacy',
      gasPrice,
      data,
      value,
      to,
    };
  }
  const maxPriorityFeePerGas = fees.maxPriorityFeePerGas > 0n ? fees.maxPriorityFeePerGas : 1_000_000_000n;
  const baseFee = fees.baseFeePerGas ?? 0n;
  const suggested = baseFee * 2n + maxPriorityFeePerGas;
  const maxFeePerGas = suggested > fees.gasPrice ? suggested : fees.gasPrice;
  const raw = await signTransfer(account, {
    chainId: draft.chain.id,
    nonce,
    to,
    value,
    gas: gasLimit,
    maxFeePerGas,
    maxPriorityFeePerGas,
    data,
    type: 'eip1559',
  });
  return {
    raw,
    hash: keccak256(raw),
    nonce,
    gasLimit,
    type: 'eip1559',
    maxFeePerGas,
    maxPriorityFeePerGas,
    data,
    value,
    to,
  };
}

export interface BroadcastResult {
  txHash: Hex;
  accepted: boolean;
  message?: string;
}

export async function broadcastTransfer(rpc: RpcClient, prepared: PreparedTransfer): Promise<BroadcastResult> {
  try {
    const returned = await rpc.call<Hex>('eth_sendRawTransaction', [prepared.raw]);
    return { txHash: returned ?? prepared.hash, accepted: true };
  } catch (error) {
    if (error instanceof JsonRpcError) {
      const message = error.message.toLowerCase();
      if (message.includes('already known') || message.includes('known transaction')) {
        return { txHash: prepared.hash, accepted: true, message: 'Transaction already known to the node.' };
      }
      return { txHash: prepared.hash, accepted: false, message: error.message };
    }
    throw error;
  }
}

export interface ReceiptLite {
  transactionHash: string;
  status: string;
  blockNumber: string;
  gasUsed: string;
  contractAddress?: string | null;
}

export async function fetchReceipt(rpc: RpcClient, hash: Hex): Promise<ReceiptLite | null> {
  const receipt = await rpc.call<ReceiptLite | null>('eth_getTransactionReceipt', [hash]);
  return receipt ?? null;
}

export async function waitForReceipt(
  rpc: RpcClient,
  hash: Hex,
  options: { tries?: number; intervalMs?: number } = {},
): Promise<ReceiptLite | null> {
  const tries = options.tries ?? 12;
  const intervalMs = options.intervalMs ?? 4000;
  for (let i = 0; i < tries; i++) {
    const receipt = await fetchReceipt(rpc, hash);
    if (receipt) return receipt;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return null;
}

export { createMixnetRpc };
