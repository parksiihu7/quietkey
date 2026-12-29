/**
 * Content Security Policy for QuietKey.
 *
 * The policy is part of the bypass check (Routing Report, part 3):
 * - Routed hosts (the BNB Chain RPC endpoints) are deliberately NOT listed in
 *   connect-src. The mixnet path never opens a connection to them from the page
 *   (TLS terminates inside the WASM and packets ride the gateway WebSocket), so
 *   excluding them blocks every direct path while mixnet keeps working.
 * - `wss:` has to stay broad: gateway hostnames come from the network topology
 *   at runtime and cannot be enumerated in advance.
 * - `https://validator.nymtech.net` is the nym-api: the client fetches the
 *   network topology over ordinary HTTPS before any mixnet traffic exists.
 * - Echo hosts are listed because the source-IP comparison (part 2) sends one
 *   direct request to the echo service on purpose.
 * - `worker-src 'self' blob:` is required because mix-tunnel starts its Web
 *   Worker from a blob: URL, and `'wasm-unsafe-eval'` lets the WASM client
 *   instantiate.
 */

export const NYM_API_ORIGIN = 'https://validator.nymtech.net';

/** Echo services used for the source-IP check (first that answers through the mixnet wins). */
export const ECHO_SERVICES = [
  'https://api.ipify.org',
  'https://icanhazip.com',
  'https://checkip.amazonaws.com',
] as const;

/** Every non-mixnet host that the wallet page is allowed to connect to directly. */
export const CLEARNET_CONNECT_ORIGINS: readonly string[] = [
  NYM_API_ORIGIN,
  ...ECHO_SERVICES,
];

/** Hostnames the wallet page may talk to over the clearnet (plus its own origin). */
export const CLEARNET_ALLOWED_HOSTS: readonly string[] = [
  'validator.nymtech.net',
  'api.ipify.org',
  'icanhazip.com',
  'checkip.amazonaws.com',
];

function join(list: readonly string[]): string {
  return list.join(' ');
}

/**
 * Production policy for index.html (the wallet).
 * NOTE: no RPC host appears anywhere here on purpose.
 */
export const PRODUCTION_CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self' ${join(CLEARNET_CONNECT_ORIGINS)} wss:`,
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
  "manifest-src 'self'",
].join('; ');

/**
 * Development policy: Vite's dev server injects styles inline and uses a
 * WebSocket for HMR, so dev widens style-src/connect-src only. Routed hosts are
 * still excluded.
 */
export const DEVELOPMENT_CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self' ws: wss: ${join(CLEARNET_CONNECT_ORIGINS)}`,
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

/**
 * Policy for the isolated direct-baseline bench page (bench.html).
 *
 * The bench exists only to measure the "without mixnet" column of the latency
 * table (report part 4) and holds no wallet code and no keys. It lists the RPC
 * hosts so its direct fetch works; the wallet page (index.html) does not.
 */
export const BENCH_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  `connect-src 'self' ${join(CLEARNET_CONNECT_ORIGINS)} https://bsc-testnet-rpc.publicnode.com https://bsc-testnet.drpc.org https://bsc-dataseed.bnbchain.org https://bsc-rpc.publicnode.com https://opbnb-mainnet-rpc.bnbchain.org https://opbnb-rpc.publicnode.com`,
  "base-uri 'self'",
  "form-action 'none'",
  "object-src 'none'",
].join('; ');
