import type { LatencyRow } from './types.ts';

/** The three real flows timed in part 4 of the routing report. */
export const TIMED_FLOWS = [
  {
    id: 'eth_blockNumber',
    label: 'eth_blockNumber (BSC Testnet)',
    rpcMethod: 'eth_blockNumber',
    description: 'Read flow every wallet screen issues: latest block number from the BSC Testnet RPC.',
  },
  {
    id: 'eth_call:balanceOf',
    label: 'eth_call — BEP-20 balanceOf (BSC Testnet)',
    rpcMethod: 'eth_call',
    description: 'Token balance read (BEP-20 balanceOf) against the testnet WBNB contract.',
  },
  {
    id: 'eth_sendRawTransaction',
    label: 'eth_sendRawTransaction — signed testnet self-transfer',
    rpcMethod: 'eth_sendRawTransaction',
    description:
      'Write flow: a locally signed 0-value self-transfer to BSC Testnet, broadcast as raw bytes. Signed with an ephemeral testnet key; nothing is sent on mainnet.',
  },
] as const;

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  const a = sorted[mid - 1] ?? 0;
  const b = sorted[mid] ?? 0;
  return Math.round((a + b) / 2);
}

export function emptyLatencyRow(id: string, label: string, rpcMethod: string): LatencyRow {
  return {
    id,
    label,
    rpcMethod,
    mixnetRunsMs: [],
    directRunsMs: [],
    mixnetMedianMs: null,
    directMedianMs: null,
    notes: [],
  };
}

export function finalizeLatencyRow(row: LatencyRow): LatencyRow {
  return {
    ...row,
    mixnetMedianMs: median(row.mixnetRunsMs),
    directMedianMs: median(row.directRunsMs),
  };
}
