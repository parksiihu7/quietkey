/**
 * BEP-20 (BNB Chain's ERC-20) calldata helpers built on viem's erc20Abi.
 * Used for `eth_call` balanceOf reads and for token transfer transactions.
 */
import { decodeFunctionResult, encodeFunctionData, erc20Abi, formatUnits, parseUnits, isAddress } from 'viem';

export type Hex = `0x${string}`;

export function isAddressLike(value: string): value is Hex {
  return isAddress(value);
}

export function encodeBalanceOf(owner: Hex): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [owner] });
}

export function encodeDecimals(): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: 'decimals' });
}

export function encodeSymbol(): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: 'symbol' });
}

export function encodeTransfer(to: Hex, amount: bigint): Hex {
  return encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] });
}

export function decodeBalance(hex: Hex): bigint {
  return decodeFunctionResult({ abi: erc20Abi, functionName: 'balanceOf', data: hex }) as bigint;
}

export function decodeDecimals(hex: Hex): number {
  return Number(decodeFunctionResult({ abi: erc20Abi, functionName: 'decimals', data: hex }));
}

/** Decode symbol(); some tokens return bytes32 instead of string, so both are attempted. */
export function decodeSymbol(hex: Hex): string {
  try {
    return decodeFunctionResult({ abi: erc20Abi, functionName: 'symbol', data: hex }) as string;
  } catch {
    const raw = hex.slice(2);
    if (raw.length >= 64) {
      const bytes = raw.slice(0, 64).match(/.{2}/g) ?? [];
      const chars = bytes.map((b) => parseInt(b, 16)).filter((c) => c !== 0);
      if (chars.length > 0) return String.fromCharCode(...chars);
    }
    return '';
  }
}

export function formatAmount(value: bigint, decimals: number, maxFractionDigits = 6): string {
  const full = formatUnits(value, decimals);
  if (!full.includes('.')) return full;
  const [whole, frac = ''] = full.split('.');
  const trimmed = frac.slice(0, maxFractionDigits).replace(/0+$/, '');
  return trimmed.length > 0 ? `${whole}.${trimmed}` : whole ?? '0';
}

/** Parse a human amount string into base units; throws on invalid input. */
export function parseAmount(input: string, decimals: number): bigint {
  const trimmed = input.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) throw new Error(`Invalid amount: "${input}"`);
  return parseUnits(trimmed, decimals);
}
