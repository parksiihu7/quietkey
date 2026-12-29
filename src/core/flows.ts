import type { OutboundFlow } from './types.ts';

/**
 * Part 1 of the Routing Report: every outbound flow QuietKey can make, and
 * whether it travels over the mixnet or the clearnet.
 *
 * Rule: each clearnet flow must state why it stays on the clearnet. Two of them
 * belong to the Nym tunnel itself (the nym-api topology bootstrap and the entry
 * gateway WebSocket) and exist in every integration; the rest are measurement
 * paths (echo / direct baseline) or things a web runtime cannot route.
 */
export const OUTBOUND_FLOWS: readonly OutboundFlow[] = [
  {
    id: 'tunnel-nym-api',
    label: 'Nym API — network topology & exit discovery',
    destination: 'nym-api (validator.nymtech.net) over HTTPS',
    hosts: ['validator.nymtech.net'],
    route: 'clearnet',
    category: 'tunnel',
    clearnetReason:
      'Tunnel bootstrap: the Nym client must fetch the network topology and pick a gateway before any mixnet packet can be sent. nym-api is a clearnet HTTPS call and the only non-tunnel host in connect-src besides echo services. (Listed in CSP connect-src: https://validator.nymtech.net)',
    notes: 'Also refreshed periodically by the client to update topology.',
  },
  {
    id: 'tunnel-gateway',
    label: 'Entry gateway WebSocket (tunnel transport)',
    destination: 'entry gateway wss://<gateway>:9001 (chosen from topology at runtime)',
    hosts: ['<entry-gateway>'],
    route: 'clearnet',
    category: 'tunnel',
    clearnetReason:
      'This WebSocket carries the Sphinx-encrypted mixnet packets. The gateway sees the client IP address but not the destinations inside the tunnel. Gateway hostnames come from the topology at runtime, so CSP keeps wss: broad.',
    notes: 'TLS to the final destination terminates inside the WASM client, not at the gateway.',
  },
  {
    id: 'tunnel-dns',
    label: 'System DNS — nym-api & gateway hostnames',
    destination: 'OS/browser resolver for nym-api and gateway hostnames',
    hosts: ['<system-resolver>'],
    route: 'clearnet',
    category: 'tunnel',
    clearnetReason:
      'The browser must resolve the nym-api hostname and the gateway hostname with its own resolver before opening those two connections. DNS for every destination requested through the tunnel is resolved inside the tunnel (smolmix DNS at the IPR exit) and never touches this resolver.',
  },
  {
    id: 'rpc-bsc-testnet',
    label: 'BSC Testnet RPC (chainId 97) — JSON-RPC',
    destination: 'BNB Smart Chain Testnet RPC (bsc-testnet-rpc.publicnode.com, bsc-testnet.drpc.org)',
    hosts: ['bsc-testnet-rpc.publicnode.com', 'bsc-testnet.drpc.org'],
    route: 'mixnet',
    category: 'rpc',
    notes:
      'eth_blockNumber, eth_getBalance, eth_getTransactionCount, eth_estimateGas, eth_gasPrice, eth_maxPriorityFeePerGas, eth_call (BEP-20 balanceOf/decimals/symbol), eth_sendRawTransaction, eth_getTransactionReceipt. Deliberately absent from CSP connect-src: any direct call is blocked.',
  },
  {
    id: 'rpc-bsc-mainnet',
    label: 'BSC Mainnet RPC (chainId 56) — read-only JSON-RPC',
    destination: 'BNB Smart Chain Mainnet RPC (bsc-dataseed.bnbchain.org, bsc-rpc.publicnode.com)',
    hosts: ['bsc-dataseed.bnbchain.org', 'bsc-rpc.publicnode.com'],
    route: 'mixnet',
    category: 'rpc',
    notes: 'Read-only demo: eth_blockNumber, eth_getBalance, eth_call (BEP-20 balanceOf). QuietKey never signs for mainnet.',
  },
  {
    id: 'rpc-opbnb-mainnet',
    label: 'opBNB Mainnet RPC (chainId 204) — read-only JSON-RPC',
    destination: 'opBNB Mainnet RPC (opbnb-mainnet-rpc.bnbchain.org, opbnb-rpc.publicnode.com)',
    hosts: ['opbnb-mainnet-rpc.bnbchain.org', 'opbnb-rpc.publicnode.com'],
    route: 'mixnet',
    category: 'rpc',
    notes: 'Read-only: eth_blockNumber and eth_getBalance — shows the same transport covers the BNB Chain L2 stack.',
  },
  {
    id: 'echo-mixnet',
    label: 'Source-IP echo check — through the mixnet',
    destination: 'api.ipify.org · icanhazip.com · checkip.amazonaws.com',
    hosts: ['api.ipify.org', 'icanhazip.com', 'checkip.amazonaws.com'],
    route: 'mixnet',
    category: 'echo',
    notes: 'Positive proof (report part 2): the first echo service that answers through the mixnet is also asked directly.',
  },
  {
    id: 'echo-direct',
    label: 'Source-IP echo check — direct baseline',
    destination: 'same echo host as the mixnet check, requested with native fetch',
    hosts: ['api.ipify.org', 'icanhazip.com', 'checkip.amazonaws.com'],
    route: 'clearnet',
    category: 'echo',
    clearnetReason:
      'Measurement only (report part 2): comparing the address the echo service sees with and without the mixnet needs one direct request. Carries no wallet data. Echo hosts are listed in connect-src for this single comparison.',
  },
  {
    id: 'baseline-rpc-direct',
    label: 'Latency baseline — direct RPC (isolated bench page)',
    destination: 'same RPC hosts as the mixnet flows, requested directly from bench.html',
    hosts: ['bsc-testnet-rpc.publicnode.com', 'bsc-testnet.drpc.org'],
    route: 'clearnet',
    category: 'baseline',
    clearnetReason:
      "Measurement only (report part 4, 'without mixnet'). Runs in the separate bench.html page, which has no wallet code and no keys, and whose own CSP allows the RPC hosts; the wallet page's CSP does not. Never used for wallet operations.",
  },
  {
    id: 'app-assets',
    label: 'App shell & static assets (HTML, JS/WASM chunk, CSS)',
    destination: 'the static host serving QuietKey (same origin)',
    hosts: ['<app-origin>'],
    route: 'clearnet',
    category: 'app-asset',
    clearnetReason:
      'The page, its script chunk (which embeds the mixnet WASM client) and styles are fetched from the static host before any JavaScript runs. Traffic a web runtime cannot route; the host sees the user IP but receives no wallet data. No third-party CDN, fonts, images or analytics: CSP script-src is self only.',
  },
  {
    id: 'navigation-explorer',
    label: 'BscScan explorer link (user-initiated navigation only)',
    destination: 'bscscan.com / testnet.bscscan.com / opbnb.bscscan.com',
    hosts: ['bscscan.com', 'testnet.bscscan.com', 'opbnb.bscscan.com'],
    route: 'clearnet',
    category: 'navigation',
    clearnetReason:
      'Only when the user clicks a tx-hash or address link; opens in a new tab with rel="noopener noreferrer". No prefetch/preconnect/dns-prefetch is emitted for it.',
  },
];

/** Hosts that QuietKey routes: any direct connection attempt to these is a leak. */
export function routedHosts(): string[] {
  const hosts = new Set<string>();
  for (const f of OUTBOUND_FLOWS) {
    if (f.route !== 'mixnet') continue;
    for (const h of f.hosts) if (!h.startsWith('<')) hosts.add(h);
  }
  return [...hosts];
}

/** Hosts that are allowed on the clearnet from the wallet page (CSP allowlist + self). */
export function clearnetHosts(): string[] {
  const hosts = new Set<string>();
  for (const f of OUTBOUND_FLOWS) {
    if (f.route !== 'clearnet') continue;
    for (const h of f.hosts) if (!h.startsWith('<')) hosts.add(h);
  }
  return [...hosts];
}

export function flowById(id: string): OutboundFlow | undefined {
  return OUTBOUND_FLOWS.find((f) => f.id === id);
}
