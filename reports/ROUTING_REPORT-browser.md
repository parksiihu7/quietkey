# Routing Report: QuietKey — a mixnet-only BNB Chain wallet in the browser

- Generated: 2026-12-29T16:01:10.409Z
- Runtime: browser — Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36
- QuietKey version: 0.1.0
- Chain under test: BNB Smart Chain Testnet (chainId 97)
- RPC hosts (mixnet only, absent from the wallet CSP connect-src): bsc-testnet-rpc.publicnode.com, bsc-testnet.drpc.org
- Tunnel setup: 13098 ms (one-time per page load / process start)

## 1. Outbound flows

Every destination QuietKey can contact, marked mixnet or clearnet, with the reason for each clearnet flow.

| Flow | Destination | Route | Reason for clearnet |
| --- | --- | --- | --- |
| Nym API — network topology & exit discovery | nym-api (validator.nymtech.net) over HTTPS | clearnet | Tunnel bootstrap: the Nym client must fetch the network topology and pick a gateway before any mixnet packet can be sent. nym-api is a clearnet HTTPS call and the only non-tunnel host in connect-src besides echo services. (Listed in CSP connect-src: https://validator.nymtech.net) |
| Entry gateway WebSocket (tunnel transport) | entry gateway wss://<gateway>:9001 (chosen from topology at runtime) | clearnet | This WebSocket carries the Sphinx-encrypted mixnet packets. The gateway sees the client IP address but not the destinations inside the tunnel. Gateway hostnames come from the topology at runtime, so CSP keeps wss: broad. |
| System DNS — nym-api & gateway hostnames | OS/browser resolver for nym-api and gateway hostnames | clearnet | The browser must resolve the nym-api hostname and the gateway hostname with its own resolver before opening those two connections. DNS for every destination requested through the tunnel is resolved inside the tunnel (smolmix DNS at the IPR exit) and never touches this resolver. |
| BSC Testnet RPC (chainId 97) — JSON-RPC | BNB Smart Chain Testnet RPC (bsc-testnet-rpc.publicnode.com, bsc-testnet.drpc.org) | mixnet | — |
| BSC Mainnet RPC (chainId 56) — read-only JSON-RPC | BNB Smart Chain Mainnet RPC (bsc-dataseed.bnbchain.org, bsc-rpc.publicnode.com) | mixnet | — |
| opBNB Mainnet RPC (chainId 204) — read-only JSON-RPC | opBNB Mainnet RPC (opbnb-mainnet-rpc.bnbchain.org, opbnb-rpc.publicnode.com) | mixnet | — |
| Source-IP echo check — through the mixnet | api.ipify.org · icanhazip.com · checkip.amazonaws.com | mixnet | — |
| Source-IP echo check — direct baseline | same echo host as the mixnet check, requested with native fetch | clearnet | Measurement only (report part 2): comparing the address the echo service sees with and without the mixnet needs one direct request. Carries no wallet data. Echo hosts are listed in connect-src for this single comparison. |
| Latency baseline — direct RPC (isolated bench page) | same RPC hosts as the mixnet flows, requested directly from bench.html | clearnet | Measurement only (report part 4, 'without mixnet'). Runs in the separate bench.html page, which has no wallet code and no keys, and whose own CSP allows the RPC hosts; the wallet page's CSP does not. Never used for wallet operations. |
| App shell & static assets (HTML, JS/WASM chunk, CSS) | the static host serving QuietKey (same origin) | clearnet | The page, its script chunk (which embeds the mixnet WASM client) and styles are fetched from the static host before any JavaScript runs. Traffic a web runtime cannot route; the host sees the user IP but receives no wallet data. No third-party CDN, fonts, images or analytics: CSP script-src is self only. |
| BscScan explorer link (user-initiated navigation only) | bscscan.com / testnet.bscscan.com / opbnb.bscscan.com | clearnet | Only when the user clicks a tx-hash or address link; opens in a new tab with rel="noopener noreferrer". No prefetch/preconnect/dns-prefetch is emitted for it. |

What QuietKey does **not** contact: no analytics, no telemetry, no external fonts/images, no third-party CDN,
no cross-origin iframes, no wallet-connector SDKs and no WebSocket relays other than the Nym entry gateway.
There is no swap widget, no on-ramp vendor SDK and no hardware-wallet vendor page — nothing that a web runtime cannot route.

Observed in this run: 15 mixnet request(s) (15 ok, 0 JSON-RPC error responses) across 1 host(s):

| Host (mixnet) | Requests | Methods |
| --- | --- | --- |
| bsc-testnet-rpc.publicnode.com | 15 | eth_chainId ×1, eth_getTransactionCount ×1, eth_gasPrice ×1, eth_maxPriorityFeePerGas ×1, eth_getBlockByNumber ×1, eth_blockNumber ×4, eth_call ×3, eth_sendRawTransaction ×3 |


## 2. Source IP seen by an echo service

Echo service: https://api.ipify.org

| Path | IP |
| --- | --- |
| Mixnet | 185.100.86.130 |
| Direct | 203.0.113.7 (masked documentation address) |

Result: **PASS** — the IPs differ, so the request did not leave from the clearnet address.

## 3. Bypass check

| Mechanism | Result | Detail |
| --- | --- | --- |
| Leak guard — window.fetch / XMLHttpRequest.open wrapper (fail-closed detection) | PASS | installed: true; unexpected direct requests this session: 0; guard canary to https://bsc-testnet-rpc.publicnode.com: intercepted and blocked before send |
| Content Security Policy — connect-src excludes routed hosts (worker-src self blob:, wasm-unsafe-eval) | PASS | canary direct fetch to https://bsc-testnet-rpc.publicnode.com with the native fetch (guard bypassed): blocked by the browser — Failed to fetch; securitypolicyviolation events: 1 (directive connect-src, blockedURI https://bsc-testnet-rpc.publicnode.com/) |

**Limits — Leak guard — window.fetch / XMLHttpRequest.open wrapper (fail-closed detection):**
- The guard wraps window.fetch and XMLHttpRequest.open only. It does not see navigator.sendBeacon, EventSource, WebSocket, <img>/<script> sources, or requests inside a cross-origin iframe — connect-src covers the first three, img-src/script-src are self only, and QuietKey has no iframes.
- mixnet requests never touch window.fetch, so any direct request to a routed host is a bug in our own code — which is exactly what the guard catches.

Details — Leak guard — window.fetch / XMLHttpRequest.open wrapper (fail-closed detection):

- installed: true
- failClosed: true
- guardCanaryUrl: https://bsc-testnet-rpc.publicnode.com
- guardCanaryDetected: true
- guardCanaryError: QuietKey leak guard: blocked a direct fetch request to bsc-testnet-rpc.publicnode.com (fail-closed — routed hosts must use mixFetch).
- guardEvents: [{"ts":"2026-12-29T16:00:38.231Z","url":"https://bsc-testnet-rpc.publicnode.com/","host":"bsc-testnet-rpc.publicnode.com","via":"fetch","action":"blocked","canary":true}]

**Limits — Content Security Policy — connect-src excludes routed hosts (worker-src self blob:, wasm-unsafe-eval):**
- connect-src keeps wss: broad: gateway hostnames come from the network topology at runtime and cannot be enumerated in advance.
- https://validator.nymtech.net (nym-api topology bootstrap) and the echo hosts are allowed in connect-src — they are the clearnet flows listed in part 1 with their reasons.
- A <meta http-equiv> policy cannot carry frame-ancestors; QuietKey has no frames, and the static host header also sends the policy.
- The direct latency baseline runs in the separate bench.html page, whose own CSP allows the RPC hosts. That page contains no wallet code and no keys.

Details — Content Security Policy — connect-src excludes routed hosts (worker-src self blob:, wasm-unsafe-eval):

- policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://validator.nymtech.net https://api.ipify.org https://icanhazip.com https://checkip.amazonaws.com wss:; worker-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none'; manifest-src 'self'
- cspCanaryUrl: https://bsc-testnet-rpc.publicnode.com
- cspCanaryBlocked: true
- cspCanaryError: Failed to fetch
- violations: [{"ts":"2026-12-29T16:00:38.233Z","blockedURI":"https://bsc-testnet-rpc.publicnode.com/","violatedDirective":"connect-src","effectiveDirective":"connect-src"}]

## 4. Latency (median of 3 runs)

Tunnel setup: 13098 ms

| Flow | Mixnet ms | Direct ms | Notes |
| --- | --- | --- | --- |
| eth_blockNumber (BSC Testnet) | 1101 | 53 | mixnet warm-up before timing: 794 ms (first request to the host pays DNS+TCP+TLS inside the tunnel); direct warm-up: 167 ms |
| eth_call — BEP-20 balanceOf (BSC Testnet) | 893 | 58 | — |
| eth_sendRawTransaction — signed testnet self-transfer | 782 | 66 | — |

Runs per flow — mixnet: eth_blockNumber: [2493, 1101, 955] · eth_call:balanceOf: [1491, 767, 893] · eth_sendRawTransaction: [988, 782, 742]

Runs per flow — direct: eth_blockNumber: [56, 53, 52] · eth_call:balanceOf: [70, 52, 58] · eth_sendRawTransaction: [66, 54, 66]

## Checklist

| Part | Requirement | This report |
| --- | --- | --- |
| 1. Outbound flows | Names each destination incl. library/SDK requests; marks mixnet/clearnet; each other clearnet flow has a reason | 11 declared flows, 7 clearnet, all with reasons |
| 2. Source IP | One echo service saw two different addresses; the service is named | https://api.ipify.org: PASS |
| 3. Bypass check | Names the mechanism and its result and limits; in a browser, shows that CSP blocked a direct request | Leak: PASS, Content: PASS |
| 4. Latency | Tunnel setup time + median mixnet and direct for each timed flow | 3 flows timed |
| Before sharing | No real client IP, private key or personal data | Direct IP masked: yes; wallet keys never leave the browser; addresses in reports are testnet-only |

## Notes

- Generated in the browser on 2026-12-29T16:01:10.408Z.
- The direct (without-mixnet) latency column comes from the isolated bench.html page, which contains no wallet code and no keys; the wallet page CSP forbids direct connections to RPC hosts.
- The eth_sendRawTransaction flow broadcasts locally signed 0-value self-transfers on BSC Testnet (chainId 97) with an ephemeral testnet-only key; the wallet address is not included in this report.
- Node.js cross-check: run `npm run report:node` (scripts/node-report.ts). It uses the net.client.socket diagnostics channel and writes reports/routing-report-node.md|json. Requires Node 22.17+ or 24.2+ and outbound TCP 9001 to a Nym gateway.
- Direct (clearnet) IP addresses are masked to documentation addresses before sharing (maskDirectIp=true).
