# QuietKey — the mixnet-only BNB Chain wallet in the browser

> **A browser wallet for BNB Chain whose every RPC call goes through the Nym mixnet — with the direct path removed by Content Security Policy, a fail-closed leak guard, and a live, exportable Nym Routing Report built into the app.**

**Nym track — BNB Chain Privacy Hackathon.** No server. No analytics. No real funds. No personal data.

| Proof | Link |
| --- | --- |
| **Live app** (browser, testnet) | https://quietkey-mixnet.surge.sh · GitHub Pages mirror: https://parksiihu7.github.io/quietkey/ |
| **Source code** (MIT) | https://github.com/parksiihu7/quietkey |
| **Demo video** (v2, 2:44, 1080p — narrated walkthrough) | https://quietkey-mixnet.surge.sh/quietkey-demo-v2.mp4 |
| **X thread** (launch thread, @PulseBuyApp) | https://x.com/PulseBuyApp/status/2138232708178628729 |
| **Routing Report — in-browser run** (4 parts, live) | [`reports/ROUTING_REPORT-browser.md`](reports/ROUTING_REPORT-browser.md) · [`reports/routing-report-browser.json`](reports/routing-report-browser.json) |
| **Routing Report — Node harness** (`net.client.socket` cross-check) | [`reports/routing-report-node.md`](reports/routing-report-node.md) · [`reports/routing-report-node.json`](reports/routing-report-node.json) |
| **BNB Chain E2E transaction** (BSC Testnet, via mixnet) | [0xb573cd66…c22826e](https://testnet.bscscan.com/tx/0xb573cd664eff89195f549ab235d4d116fd3eb82cba21c8bba7f10e395c22826e) — Success, block 151329627 ([details](reports/e2e-bsc-testnet.md)) |

### Rubric at a glance (30-second judge summary)

| Criterion (weight) | What QuietKey shows | Where to verify in 30 seconds |
| --- | --- | --- |
| **Network flow coverage — 30%** | All **11 outbound flows** are declared (4 mixnet, 7 clearnet) and every clearnet exception carries its reason; no SDK/CDN/font/telemetry flow is hidden. | Live app → **Outbound Flows** tab → *Outbound flows (declared)* + *Runtime observations* (every request this session, e.g. 11/11 `ok` over mixnet). Source: `src/core/flows.ts`. Report Part 1. |
| **Routing Report — 25%** | All **4 required parts** measured live in the browser and cross-checked in Node: ① flows ② echo source IP ③ bypass checks (CSP + leak guard + `net.client.socket`) ④ latency of 3 real BSC Testnet flows. | Live app → **Routing Report** tab → *Report snapshot* (or **Run routing verification (live)** and download MD + JSON). Committed: [`ROUTING_REPORT-browser.md`](reports/ROUTING_REPORT-browser.md), [`routing-report-node.md`](reports/routing-report-node.md). |
| **BNB Chain E2E — 25%** | A real **EIP-1559 transaction on BSC Testnet** signed in the browser and broadcast via `eth_sendRawTransaction` **over the Nym mixnet**: 0.0001 tBNB, status **Success**, block **151329627**. | [BscScan Testnet tx 0xb573…826e](https://testnet.bscscan.com/tx/0xb573cd664eff89195f549ab235d4d116fd3eb82cba21c8bba7f10e395c22826e) · live wallet shows the funded testnet address, latest block and tBNB/BEP-20 balances · [`reports/e2e-bsc-testnet.md`](reports/e2e-bsc-testnet.md). |
| **BNB stack usage — 20%** | BEP-20 (`balanceOf`/`transfer`/`decimals`/`symbol`), EIP-1559 **and** legacy tx types, chainIds **97 / 56 / 204** (testnet signs, mainnet/opBNB read-only), BscScan explorer links, testnet WBNB/BUSD/USDT/USDC + mainnet WBNB/USDT/USDC/BTCB. | `src/core/chains.ts`, `src/core/abi.ts`, `src/core/wallet.ts`; live wallet network selector; README *BNB Chain details* below. |

**CLEARNET exceptions — 7 of the 11 declared flows, each justified in Part 1 below:** the Nym API topology (`validator.nymtech.net`), the entry-gateway WebSocket (`wss://<gateway>:9001`) and the system DNS lookups those two need (tunnel bootstrap); the direct echo baseline (Part 2) and the direct RPC baseline in the isolated `bench.html` page (Part 4 — no wallet code, no keys); the same-origin app-shell assets (HTML/JS/WASM/CSS, traffic a web runtime cannot route); and the BscScan explorer link on user click (`rel="noopener noreferrer"`, no prefetch). Everything else — every BSC Testnet, BSC mainnet, opBNB and mixnet echo request — goes through the Nym mixnet. There is no analytics, telemetry, error reporting, external font/image, third-party CDN, cross-origin iframe, wallet-connector SDK, swap widget or non-Nym WebSocket relay.

---

## 30-second summary

1. **What it is** — A single-page BNB Chain wallet. Create/import a **testnet-only** key, read tBNB + BEP-20 balances, estimate gas, sign locally (EIP-1559 or legacy) and broadcast a raw transaction — **every JSON-RPC call is sent with `@nymproject/mix-fetch` over the Nym mixnet**. The RPC host never sees the user's IP, and the user's network never sees the RPC destination.
2. **Enforcement, not just routing** — The wallet page's **CSP `connect-src` deliberately excludes every RPC host** (the mixnet path never opens a connection to them from the page). A **fail-closed leak guard** wraps `window.fetch` / `XMLHttpRequest.open`. Both are exercised live on every report run with canaries, and the report records the browser's `securitypolicyviolation` event.
3. **It proves its own routing** — One click runs all four parts of Nym's Routing Report **inside the browser** and exports `ROUTING_REPORT.md` + `routing-report.json`: outbound flow table → echo source-IP comparison → bypass check → latency of three real BSC Testnet flows, mixnet vs direct.
4. **It actually moves testnet value through the mixnet** — A real EIP-1559 transfer on BSC Testnet (chainId 97) was signed in the browser and broadcast via `eth_sendRawTransaction` through the mixnet: [tx 0xb573cd66…](https://testnet.bscscan.com/tx/0xb573cd664eff89195f549ab235d4d116fd3eb82cba21c8bba7f10e395c22826e).

### Measured results (2026-12-30 KST, same day, two independent runtimes)

| Routing Report part | Browser (live app, Windows Chrome) | Node harness (Node 24.22.3) |
| --- | --- | --- |
| Tunnel setup | 13,098 ms | 14,316 ms |
| **2. Source IP** (echo service) | **PASS** — `api.ipify.org`: mixnet `185.100.86.130` ≠ direct (masked `203.0.113.7`) | **PASS** — `api.ipify.org`: mixnet `103.73.67.106` ≠ direct (masked) |
| **3. Bypass check** | **PASS** — leak-guard canary intercepted & blocked; CSP canary direct fetch to `bsc-testnet-rpc.publicnode.com` blocked by the browser (`securitypolicyviolation: connect-src`, 1 event); 0 unexpected direct requests | **PASS** — `net.client.socket`: only tunnel hosts (`validator.nymtech.net:443`, `gw-uk-01.nym.aethergate.org:9001`) seen in setup; **0** app-phase connections to anything else |
| **4. Latency — `eth_blockNumber`** (median of 3) | **1,101 ms** mixnet vs **53 ms** direct | **937 ms** vs **68 ms** |
| **4. Latency — `eth_call` BEP-20 `balanceOf`** | **893 ms** vs **58 ms** | **852 ms** vs **29 ms** |
| **4. Latency — `eth_sendRawTransaction`** (signed self-transfer) | **782 ms** vs **66 ms** (3/3 accepted) | **1,068 ms** vs **29 ms** (dummy key has 0 tBNB → JSON-RPC `insufficient funds` response, still a full round trip) |
| **1. Outbound flows** | 11 declared flows, 7 clearnet — every clearnet flow has a reason | same table |

Run the browser verification yourself: open the live app → **Routing Report** → **Run routing verification (live)** → **Download ROUTING_REPORT.md / routing-report.json**.

---

## Why this is different from a CLI or proxy wrapper

Most Nym-track entries are a Node CLI, a local proxy or an MCP agent. QuietKey is the only piece that lives **inside the browser, where the wallet user actually is**, and it treats enforcement and self-proof as first-class product features:

| Differentiator | What it looks like in QuietKey |
| --- | --- |
| **CSP-enforced block, not just "we route it"** | The wallet page's `connect-src` has no RPC host. The report's CSP canary bypasses the leak guard with the *native* fetch and shows the browser refusing it, including the `securitypolicyviolation` directive. Any bypass is *impossible* from the page, not merely logged. |
| **A live leak guard that fails closed** | `window.fetch` / `XMLHttpRequest.open` wrappers block (not just log) a direct request to any routed host and record it in real time in the app (Outbound Flows → Leak-guard events). The guard logs regardless of any privacy flag. |
| **In-app, one-click, exportable Routing Report** | All four Nym-required parts run live in the browser and export as Markdown + JSON (IPs masked to documentation addresses by default). No separate script to trust. |
| **Two independent runtimes, same core code path** | The browser (leak guard + CSP) and a Node harness (`net.client.socket` diagnostics channel) call the **same** `RpcClient` + `measureTimedFlows` + echo-check modules — a cross-check by construction. |
| **Real BSC Testnet E2E with public evidence** | A signed EIP-1559 tx hash on BscScan testnet, produced by the deployed app, with the wallet's own `eth_call`/`eth_getBalance`/nonce/gas reads all over the mixnet. |
| **Explicit clearnet exceptions and limits** | Two tunnel-bootstrap flows, echo/direct baselines and the app shell are listed with reasons; the report states what each check cannot see (IPv6/UDP, keep-alive reuse, wss: breadth, meta-CSP without `frame-ancestors`, the isolated bench page). |

---

## Architecture

```
                         ┌──────────────────────────── browser page (index.html) ────────────────────────────┐
                         │  CSP: default-src 'none'; script-src 'self' 'wasm-unsafe-eval';                  │
                         │       connect-src 'self' https://validator.nymtech.net wss: <echo hosts>;         │
                         │       worker-src 'self' blob:; frame-src 'none'   ← RPC hosts ABSENT on purpose │
                         │                                                                                   │
  UI (Wallet · Send · Routing Report · Flows · About)                                               │
        │                        │                        │                       │                     │
        ▼                        ▼                        ▼                       ▼                     │
  walletService          leakGuard (fail-closed)     recorders            verify (report)            │
  prepareTransfer /      wraps fetch + XHR.open     observations         parts 1–4 + bench bridge     │
  broadcast / receipt    canary: guard & CSP        guard / CSP events                                  │
        │                        │                        │                       │                     │
        └────────────► RpcClient (core/rpc.ts) ──────────┘                       │                     │
                            │  JSON-RPC 2.0 over injected fetch                  │                     │
                            ▼                                                    ▼                     │
                    mixFetchFn (runtime/tunnel.ts) ── dynamic import ──► @nymproject/mix-fetch (WASM)  │
                            │                                                    │                     │
                            │  Sphinx packets over one WebSocket                 │                     │
                            ▼                                                    ▼                     │
                  wss://<entry-gateway>:9001 (clearnet transport)          bench.html (isolated,      │
                            │                                              no wallet code, no keys —  │
                            ▼                                              direct latency baseline)   │
                  Nym mixnet (3 mix layers) → IPR exit gateway → BSC RPC (TLS terminates in WASM)    │
                         └───────────────────────────────────────────────────────────────────────────┘
```

- **Fail-closed by construction:** `RpcClient` only ever receives the mixnet fetch. `TransportError` ends the call — there is no clearnet `fetch` fallback anywhere in the wallet path. A failed tunnel produces an explicit error in the UI.
- **One-shot memoised tunnel:** the WASM client (~18 MB JS chunk, 6.5 MB gzip, lazy-loaded) is initialised once per page load; concurrent callers await the same promise.
- **Wallet core:** testnet-only ephemeral key (localStorage, never leaves the page), local signing with viem (`eip1559` and `legacy`), BEP-20 `balanceOf` / `transfer` via `erc20Abi`. **Mainnet chains (56, 204) are read-only — signing is refused in code (`assertTestnetSigning`).**
- **Direct baseline isolation:** the "without mixnet" latency column comes from `bench.html`, a separate same-origin document that contains no wallet code and no keys; the wallet page's CSP forbids direct RPC. The browser window for it is opened synchronously in the click handler (pop-up-blocker safe) and closed afterwards.

---

## Scoring area → deliverable mapping

| Criterion (weight) | Where it is in the repo / app | State |
| --- | --- | --- |
| **Network flow coverage (30%)** — all outbound flows marked mixnet/clearnet, every clearnet exception justified | `src/core/flows.ts` → 11 declared flows; in-app **Outbound Flows** tab; report Part 1; README table below. No third-party SDKs, iframes, fonts, images, analytics, telemetry or extra WebSocket relays exist to hide flows. Runtime observation list shows every mixnet request. | Complete |
| **Routing Report (25%)** — 4 required parts | In-app **Routing Report** view runs it live and exports `ROUTING_REPORT.md` + JSON: ① flows ② echo source-IP (mixnet vs direct) ③ bypass checks (leak-guard canary + CSP canary + `securitypolicyviolation`) ④ latency of **3 real flows** mixnet vs direct (median of 3–5). Node harness adds the `net.client.socket` cross-check. Both reports committed in `reports/`. | Complete (live-verified in browser + Node) |
| **BNB Chain E2E (25%)** | Testnet key → tBNB + 4 BEP-20 balances → nonce → `eth_estimateGas` → EIP-1559 sign → `eth_sendRawTransaction` over mixnet → receipt → BscScan link. Live tx: [0xb573cd66…](https://testnet.bscscan.com/tx/0xb573cd664eff89195f549ab235d4d116fd3eb82cba21c8bba7f10e395c22826e). Read-only mainnet (56) and opBNB (204) reads also work over the mixnet (verified live: BSC mainnet block 142204378, WBNB/USDT/USDC/BTCB `balanceOf`). | Complete (testnet E2E done; mainnet/opBNB read-only verified; BEP-20 transfer is supported in UI but only tBNB transfer was broadcast live) |
| **BNB stack usage (20%)** | BEP-20 ABI (`balanceOf`/`transfer`/`decimals`/`symbol` via viem `erc20Abi`), EIP-1559 + legacy tx types, chain IDs **97 / 56 / 204**, BSC Testnet + mainnet + opBNB RPC endpoints (all through mixnet), BscScan explorer links, BSC Testnet tokens (WBNB/BUSD/USDT/USDC) and mainnet tokens (WBNB/USDT/USDC/BTCB) verified on-chain. | Complete |

---

## Outbound flows (Part 1 of the report)

| # | Flow | Route | Reason when clearnet |
| --- | --- | --- | --- |
| 1 | Nym API — network topology & exit discovery (`validator.nymtech.net`, HTTPS) | **clearnet** | Tunnel bootstrap: the Nym client must fetch topology before any mixnet packet can exist. Allowed in `connect-src`. |
| 2 | Entry gateway WebSocket `wss://<gateway>:9001` | **clearnet** | Carries the Sphinx packets. The gateway sees the IP but not destinations. `wss:` stays broad because gateway hostnames come from topology at runtime. |
| 3 | System DNS for nym-api & gateway hostnames | **clearnet** | Browser must resolve those two hostnames itself; all destination DNS happens inside the tunnel (smolmix resolver at the IPR exit). |
| 4 | BSC Testnet RPC (97) — `publicnode`, `drpc` | **mixnet** | — (absent from CSP `connect-src`) |
| 5 | BSC Mainnet RPC (56, read-only) — `bsc-dataseed.bnbchain.org`, `bsc-rpc.publicnode.com` | **mixnet** | — |
| 6 | opBNB Mainnet RPC (204, read-only) — `opbnb-mainnet-rpc.bnbchain.org`, `opbnb-rpc.publicnode.com` | **mixnet** | — |
| 7 | Echo check through the mixnet — `api.ipify.org`, `icanhazip.com`, `checkip.amazonaws.com` | **mixnet** | — |
| 8 | Echo check direct baseline (same host, native fetch) | **clearnet** | Measurement only (Part 2: comparing the address with and without the mixnet). Echo hosts are in `connect-src` for this single comparison. |
| 9 | Direct RPC latency baseline | **clearnet** | Measurement only (Part 4 "without mixnet"), in the isolated `bench.html` page (no wallet code, no keys; its own CSP lists the RPC hosts — the wallet page's does not). |
| 10 | App shell & static assets (HTML, JS/WASM chunk, CSS) | **clearnet** | Fetched from the static host before any JS runs; not routable from a web runtime; receives no wallet data. No third-party CDN/fonts. |
| 11 | BscScan explorer link | **clearnet** | Only on user click (`rel="noopener noreferrer"`, new tab). No prefetch/preconnect/dns-prefetch. |

**Not contacted at all:** analytics, telemetry, error reporting, external fonts/images, third-party CDN, cross-origin iframes, wallet-connector SDKs, swap widgets, on-ramp vendor SDKs, hardware-wallet vendor pages, WebSocket relays other than the Nym gateway.

---

## Bypass check (Part 3) — what is enforced and what it cannot see

| Mechanism | Result (live) | How to read it |
| --- | --- | --- |
| **Leak guard** — wraps `window.fetch` and `XMLHttpRequest.open` at startup, blocks (fail-closed) any direct request to a host that is not on the clearnet allowlist (i.e. any routed host) and logs it regardless of any privacy flag | **PASS** — 0 unexpected direct requests this session; guard canary to `https://bsc-testnet-rpc.publicnode.com` was intercepted and blocked *before send* | Guard canary goes through the wrapped `fetch`; `unexpected` count excludes canaries |
| **Content Security Policy** — `connect-src` excludes routed hosts; `script-src 'self' 'wasm-unsafe-eval'`; `worker-src 'self' blob:`; `frame-src 'none'`; `img-src 'self' data:`; `base-uri 'self'`; `form-action 'none'` | **PASS** — native-fetch canary (guard bypassed) to the routed RPC host was **blocked by the browser** (`TypeError: Failed to fetch`) and produced a `securitypolicyviolation` event (`effectiveDirective: connect-src`, `blockedURI: https://bsc-testnet-rpc.publicnode.com/`) | Also delivered as an HTTP header via `public/_headers` (Cloudflare Pages) with `frame-ancestors 'none'` |

**Limits stated in the report:** the guard does not see `sendBeacon`, `EventSource`, `WebSocket`, `<img>/<script>` sources or cross-origin iframes (connect-src covers the first three; `img-src`/`script-src` are self-only; QuietKey has no iframes). `wss:` is broad by design. A `<meta>` CSP cannot carry `frame-ancestors` (the header does). The direct baseline lives on the isolated bench page. Node.js cannot enforce in-process — its check detects only.

---

## BNB Chain details used (BNB stack, 20%)

- **Networks:** BNB Smart Chain Testnet (chainId **97**, signing + E2E), BNB Smart Chain Mainnet (**56**, read-only), opBNB Mainnet (**204**, read-only).
- **Transaction types:** EIP-1559 (`type 0x2`: `maxFeePerGas`/`maxPriorityFeePerGas` from `eth_gasPrice` + `eth_maxPriorityFeePerGas` + `baseFeePerGas`) and legacy (`gasPrice`), both signed locally with viem.
- **BEP-20:** `balanceOf`, `transfer`, `decimals`, `symbol` via `erc20Abi`; testnet tokens WBNB `0xae13…a7cd`, BUSD `0x7886…2A7`, USDT `0x3376…dDd`, USDC `0x6454…930`; mainnet WBNB/USDT/USDC/BTCB.
- **E2E transaction (BSC Testnet):** [`0xb573cd664eff89195f549ab235d4d116fd3eb82cba21c8bba7f10e395c22826e`](https://testnet.bscscan.com/tx/0xb573cd664eff89195f549ab235d4d116fd3eb82cba21c8bba7f10e395c22826e) — EIP-1559, nonce 0, `0x2270…816a` → `0x000…dEaD`, 0.0001 tBNB, gas 21,000, status **Success**, block **151329627**. Signed in the browser and broadcast through the mixnet. Details: [`reports/e2e-bsc-testnet.md`](reports/e2e-bsc-testnet.md).
- **Explorer links:** every tx hash and address in the app links to BscScan testnet/mainnet/opBNB with `rel="noopener noreferrer"`.
- **Why testnet-only keys:** the wallet refuses to sign for mainnet (`assertTestnetSigning`), and holds only an ephemeral testnet key in `localStorage`. No real funds, no real keys.

---

## Run it locally

```bash
npm install
npm run dev            # Vite dev server (dev CSP relaxes styles + ws for HMR only)
npm run build          # production build → dist/ (CSP meta injected per page)
npm run preview        # serve dist/ on http://127.0.0.1:4173
npm run typecheck      # tsc --noEmit
npm run lint           # eslint (flat config, typescript-eslint)
npm test               # node --test (Node 24 native TS) — 24 tests
npm run verify         # typecheck + lint + test
npm run report:node    # Node harness → reports/routing-report-node.md|json
```

**Node harness requirements:** Node **22.17+** (22.x) or **24.2+** (24.x) — needed for full `net.client.socket` coverage — and outbound TCP **9001** to a Nym gateway (plus 443 to `validator.nymtech.net`). In sandboxes that only allow 443 the tunnel cannot start; run it on an unrestricted network (the committed Node report was produced on a VPS with Node 24.22.3).

**Deploy:** `dist/` is a static site (GitHub Pages, Cloudflare Pages, surge.sh…). This repo is served from two static mirrors of the same build: https://quietkey-mixnet.surge.sh and https://parksiihu7.github.io/quietkey/ (built from the `gh-pages` branch, `base: './'`). `public/_headers` carries the same CSP as an HTTP header for hosts that support it; the `<meta>` CSP is always present in the built HTML.

**Adding a clean-room check for reviewers:** open DevTools → Network before connecting; after the tunnel is ready, mixnet requests add **no rows** to the Network tab (they ride one gateway WebSocket). Then run the routing verification and read the canary rows: the direct RPC attempts should appear as `(blocked: CSP)` / `(blocked: other)`.

---

## Repository layout

```
index.html, bench.html         wallet page + isolated direct-baseline page (CSP placeholder injected at build)
src/core/                      runtime-agnostic: chains, flows, rpc, abi, wallet, echo, latency, measure,
                               csp policy, report (Markdown/JSON builder), types
src/runtime/                   browser glue: tunnel (dynamic import of mix-fetch), leakGuard, recorder,
                               mixnetRpc, benchBridge, verify (parts 1–4), walletService
src/main.ts, src/bench.ts      UI (vanilla TS, no framework) + bench page
scripts/node-report.ts         Node harness: net.client.socket bypass check + same timed flows
tests/*.test.ts                24 unit tests (CSP/flows invariants, RPC fail-closed, signing, report, IP masking incl. JSON export)
reports/                       committed live reports (browser + Node) and E2E receipt notes
public/_headers                CSP + security headers for header-capable static hosts
docs/screens/                  live screenshots (2026-12-30, Windows Chrome: wallet, routing report, flows, BscScan tx)
                               + local sandbox smoke shots (dev evidence)
```

---

## Honest limits

- **Latency is the protection:** tunnel setup 13–14 s (one-time per page load / process), warm JSON-RPC 0.8–1.1 s median through the mixnet vs 50–70 ms direct, cold first request several seconds. QuietKey is explicitly **not** for MEV-sensitive swaps, bulk uploads or latency-critical trading.
- **What the mixnet does not hide:** the exit gateway (IPR) sees the destination host/port (TLS payload stays encrypted); the entry gateway sees the user's IP (not destinations); nym-api and gateway hostnames are resolved by the system resolver; the static host sees the IP that loads the app.
- **Scope out (per track):** on-chain address privacy — QuietKey protects *network* metadata, not transaction graph privacy.
- **Direct baseline page:** `bench.html` exists only to produce the "without mixnet" column and lists the RPC hosts in its own CSP; it contains no wallet code and no keys.
- **Node harness detection only:** Node.js has no in-process CSP equivalent; a detected bypass fails the run (exit 1) but cannot prevent the packet.

## License

MIT — see [LICENSE](LICENSE).
