/**
 * Browser bypass check (Routing Report, part 3).
 *
 * Detection: installLeakGuard() wraps window.fetch and XMLHttpRequest.open at
 * startup. Any direct request to a host that is not on the clearnet allowlist
 * (i.e. any routed host) is a leak: it is logged and, with failClosed, blocked
 * before the request is sent. The guard logs regardless of any privacy flag.
 *
 * Enforcement: the CSP meta tag (core/csp.ts) leaves routed hosts out of
 * connect-src, so even a request that bypassed the guard would be refused by
 * the browser. runCspCanary() deliberately attempts one direct fetch to a routed
 * host with the NATIVE fetch (bypassing the guard) and reports whether the
 * browser blocked it, together with the securitypolicyviolation event.
 */
import { CLEARNET_ALLOWED_HOSTS } from '../core/csp.ts';
import type { CspViolationEvent, LeakGuardEvent } from '../core/types.ts';

const nativeFetch: typeof fetch = window.fetch.bind(window);
const nativeXhrOpen = XMLHttpRequest.prototype.open;

let installed = false;
let canaryDepth = 0;
let failClosed = true;
let emitEvent: ((e: LeakGuardEvent) => void) | null = null;

function parseUrl(input: RequestInfo | URL): { url: string; host: string } | null {
  let url: string;
  if (typeof input === 'string') url = input;
  else if (input instanceof URL) url = input.href;
  else url = input.url;
  try {
    const parsed = new URL(url, location.href);
    return { url: parsed.href, host: parsed.hostname };
  } catch {
    return null;
  }
}

function isAllowedHost(host: string): boolean {
  if (host === location.hostname) return true;
  return CLEARNET_ALLOWED_HOSTS.includes(host);
}

function onDirectRequest(via: 'fetch' | 'xhr', url: string, host: string): void {
  const event: LeakGuardEvent = {
    ts: new Date().toISOString(),
    url,
    host,
    via,
    action: failClosed ? 'blocked' : 'logged',
    canary: canaryDepth > 0,
  };
  emitEvent?.(event);
  if (failClosed) {
    throw new Error(
      `QuietKey leak guard: blocked a direct ${via} request to ${host} (fail-closed — routed hosts must use mixFetch).`,
    );
  }
}

export function installLeakGuard(options: { onEvent: (e: LeakGuardEvent) => void; failClosed?: boolean }): void {
  if (installed) return;
  installed = true;
  emitEvent = options.onEvent;
  failClosed = options.failClosed ?? true;

  const wrappedFetch: typeof fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const parsed = parseUrl(input);
    if (parsed && !isAllowedHost(parsed.host)) {
      onDirectRequest('fetch', parsed.url, parsed.host);
      return Promise.reject(new Error(`QuietKey leak guard: blocked direct fetch to ${parsed.host}`));
    }
    return nativeFetch(input, init);
  };
  window.fetch = wrappedFetch;

  XMLHttpRequest.prototype.open = function patchedOpen(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ): void {
    let href = String(url);
    let host: string;
    try {
      const parsed = new URL(href, location.href);
      href = parsed.href;
      host = parsed.hostname;
    } catch {
      host = '';
    }
    if (host && !isAllowedHost(host)) {
      onDirectRequest('xhr', href, host);
      throw new Error(`QuietKey leak guard: blocked direct XHR to ${host}`);
    }
    return (nativeXhrOpen as (...args: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;
}

export function isLeakGuardInstalled(): boolean {
  return installed;
}

export function isFailClosed(): boolean {
  return failClosed;
}

/**
 * Guard canary: make a direct request through the WRAPPED fetch to a routed
 * host. Expected outcome: the guard intercepts and blocks it.
 */
export async function runGuardCanary(url: string): Promise<{ detected: boolean; error?: string }> {
  canaryDepth++;
  try {
    await window.fetch(url, { method: 'GET' });
    return { detected: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { detected: message.includes('QuietKey leak guard'), error: message };
  } finally {
    canaryDepth--;
  }
}

/**
 * CSP canary: make one direct request to a routed host with the NATIVE fetch,
 * deliberately bypassing the guard. Expected outcome: the browser refuses it
 * because the host is absent from connect-src.
 */
export async function runCspCanary(url: string): Promise<{ blocked: boolean; error?: string }> {
  try {
    await nativeFetch(url, { method: 'GET', mode: 'cors', signal: AbortSignal.timeout(8000) });
    return { blocked: false };
  } catch (error) {
    return { blocked: true, error: error instanceof Error ? error.message : String(error) };
  }
}

export function installCspViolationListener(onViolation: (v: CspViolationEvent) => void): () => void {
  const handler = (event: SecurityPolicyViolationEvent): void => {
    onViolation({
      ts: new Date().toISOString(),
      blockedURI: event.blockedURI,
      violatedDirective: event.violatedDirective,
      effectiveDirective: event.effectiveDirective,
    });
  };
  document.addEventListener('securitypolicyviolation', handler);
  return () => document.removeEventListener('securitypolicyviolation', handler);
}
