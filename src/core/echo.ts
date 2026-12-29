/**
 * Part 2 of the Routing Report: ask one echo service for the source IP through
 * the mixnet and without it, and compare the two addresses.
 */
import { ECHO_SERVICES } from './csp.ts';
import type { FetchLike } from './rpc.ts';
import type { SourceIpCheck } from './types.ts';

const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
const IPV6 = /^[0-9a-f]*:[0-9a-f:.]+$/i;

/** Documentation addresses used to mask the real direct IP before sharing. */
export const DOC_IPV4 = '203.0.113.7';
export const DOC_IPV6 = '2001:db8::7';

export function isIpAddress(value: string): boolean {
  if (IPV4.test(value)) {
    return value.split('.').every((part) => Number(part) >= 0 && Number(part) <= 255);
  }
  return IPV6.test(value);
}

export function maskIp(ip: string | null): string | null {
  if (ip === null) return null;
  return ip.includes(':') ? DOC_IPV6 : DOC_IPV4;
}

export async function fetchSourceIp(fetchFn: FetchLike, url: string, timeoutMs = 30_000): Promise<string> {
  const response = await fetchFn(url, {
    method: 'GET',
    headers: { accept: 'text/plain' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`echo service ${url} returned HTTP ${response.status}`);
  const text = (await response.text()).trim();
  if (!isIpAddress(text)) throw new Error(`echo service ${url} did not return an IP address: ${text.slice(0, 60)}`);
  return text;
}

export interface SourceIpOptions {
  mixFetchFn: FetchLike;
  /** Native fetch — the direct path used only for this comparison. */
  directFetchFn: FetchLike;
  services?: readonly string[];
  timeoutMs?: number;
}

export async function runSourceIpCheck(options: SourceIpOptions): Promise<SourceIpCheck> {
  const services = options.services ?? ECHO_SERVICES;
  const timeoutMs = options.timeoutMs ?? 30_000;
  let lastError: unknown;

  for (const service of services) {
    try {
      const mixnetIp = await fetchSourceIp(options.mixFetchFn, service, timeoutMs);
      try {
        const directIp = await fetchSourceIp(options.directFetchFn, service, timeoutMs);
        return { echoService: service, mixnetIp, directIp, differ: mixnetIp !== directIp };
      } catch (directError) {
        return {
          echoService: service,
          mixnetIp,
          directIp: null,
          differ: null,
          directError: directError instanceof Error ? directError.message : String(directError),
        };
      }
    } catch (error) {
      lastError = error;
    }
  }
  return {
    echoService: services[0] ?? 'n/a',
    mixnetIp: null,
    directIp: null,
    differ: null,
    mixnetError: lastError instanceof Error ? lastError.message : String(lastError),
  };
}
