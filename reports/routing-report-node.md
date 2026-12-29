# Routing Report: QuietKey — a mixnet-only BNB Chain wallet in the browser

- Generated: 2026-12-29T15:47:00.933Z
- Runtime: node — Node 24.22.3
- QuietKey version: 0.1.0
- Chain under test: BNB Smart Chain Testnet (chainId 97)
- RPC hosts (mixnet only, absent from the wallet CSP connect-src): bsc-testnet-rpc.publicnode.com, bsc-testnet.drpc.org
- Tunnel setup: 14316 ms (one-time per page load / process start)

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


## 2. Source IP seen by an echo service

Echo service: https://api.ipify.org

| Path | IP |
| --- | --- |
| Mixnet | 103.73.67.106 |
| Direct | 203.0.113.7 (masked documentation address) |

Result: **PASS** — the IPs differ, so the request did not leave from the clearnet address.

## 3. Bypass check

| Mechanism | Result | Detail |
| --- | --- | --- |
| Node.js net.client.socket diagnostics channel (detection only, no enforcement) | PASS | PASS — no new TCP connection to a host other than the tunnel hosts (validator.nymtech.net, gw-uk-01.nym.aethergate.org) opened in the app phase (0 app-phase connection attempt(s)); 3 baseline-phase connection(s) ignored |

**Limits — Node.js net.client.socket diagnostics channel (detection only, no enforcement):**
- Sees new TCP connections only: a reused keep-alive socket is not seen (direct baseline runs after the app flows, and only to hosts the app does not route).
- Sees no UDP: QUIC and operating-system DNS lookups do not show. The OS DNS lookups of nym-api/gateway hostnames are listed in part 1 by hand.
- Allows the tunnel hosts after setup (nym-api refresh connections are not bypasses); a direct app request to those hosts would not be counted.
- Sees one thread only: worker threads or child processes have their own channels.
- Detects but does not stop: the request has already left when it is recorded; the run fails (exit code 1) when a bypass is found.

Details — Node.js net.client.socket diagnostics channel (detection only, no enforcement):

- nodeVersion: 24.22.3
- tunnelHosts: ["validator.nymtech.net","gw-uk-01.nym.aethergate.org"]
- appPhaseConnections: []
- baselinePhaseConnections: 3
- bypassHosts: []
- allConnections: [{"host":"validator.nymtech.net","port":443,"phase":"setup","count":3},{"host":"gw-uk-01.nym.aethergate.org","port":9001,"phase":"setup","count":2},{"host":"api.ipify.org","port":443,"phase":"baseline","count":1},{"host":"bsc-testnet-rpc.publicnode.com","port":443,"phase":"baseline","count":2}]

## 4. Latency (median of 3 runs)

Tunnel setup: 14316 ms

| Flow | Mixnet ms | Direct ms | Notes |
| --- | --- | --- | --- |
| eth_blockNumber (BSC Testnet) | 937 | 68 | mixnet warm-up before timing: 2750 ms; direct warm-up: 87 ms |
| eth_call — BEP-20 balanceOf (BSC Testnet) | 852 | 29 | — |
| eth_sendRawTransaction — signed testnet self-transfer | 1068 | 29 | mixnet: 0/3 accepted; error: JSON-RPC error from eth_sendRawTransaction: [-32003] insufficient funds for gas * price + value: have 0 want 2100000000000; direct: 0/3 accepted; error: JSON-RPC error from eth_sendRawTransaction: [-32003] insufficient funds for gas * price + value: have 0 want 2100000000000 |

Runs per flow — mixnet: eth_blockNumber: [2852, 721, 937] · eth_call:balanceOf: [1148, 684, 852] · eth_sendRawTransaction: [987, 2683, 1068]

Runs per flow — direct: eth_blockNumber: [99, 28, 68] · eth_call:balanceOf: [44, 29, 25] · eth_sendRawTransaction: [35, 23, 29]

## Checklist

| Part | Requirement | This report |
| --- | --- | --- |
| 1. Outbound flows | Names each destination incl. library/SDK requests; marks mixnet/clearnet; each other clearnet flow has a reason | 11 declared flows, 7 clearnet, all with reasons |
| 2. Source IP | One echo service saw two different addresses; the service is named | https://api.ipify.org: PASS |
| 3. Bypass check | Names the mechanism and its result and limits; in a browser, shows that CSP blocked a direct request | Node.js: PASS |
| 4. Latency | Tunnel setup time + median mixnet and direct for each timed flow | 3 flows timed |
| Before sharing | No real client IP, private key or personal data | Direct IP masked: yes; wallet keys never leave the browser; addresses in reports are testnet-only |

## Notes

- Node harness run on Node 24.22.3.
- The mixnet path uses the same core modules as the browser app (RpcClient + measureTimedFlows over mixFetch); the direct baseline uses native fetch in the baseline phase.
- The eth_sendRawTransaction flow broadcasts locally signed 0-value self-transfers on BSC Testnet (chainId 97) with an ephemeral testnet-only key; the address is not included in this report.
- The bypass check detects but cannot enforce; the browser app adds CSP enforcement (connect-src excludes routed hosts).
- Direct (clearnet) IP addresses are masked to documentation addresses before sharing.
