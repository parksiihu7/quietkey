# BNB Chain E2E evidence — QuietKey on BSC Testnet (chainId 97)

Recorded 2026-12-30 01:00–01:02 KST from the deployed app https://quietkey-mixnet.surge.sh
(Windows Chrome, remote browser session). Every RPC call below went through the Nym mixnet
(`@nymproject/mix-fetch`); the wallet page's CSP does not allow direct connections to the RPC hosts.

## Achieved via QuietKey UI (all live, via mixnet)

1. **Testnet-only key** generated in the browser (localStorage):
   `0x2270727f8478A954D67203a02aA4c383EB96816a`
2. **Balances** — `eth_blockNumber`, `eth_getBalance`, `eth_getTransactionCount`,
   `eth_call balanceOf` (WBNB / BUSD / USDT / USDC):
   - testnet before funding: block `151328622`, 0 tBNB, nonce 0, all token balances 0
   - testnet after funding: **0.3 tBNB** (funded from a public BSC Testnet faucet: hackathon-faucet.vercel.app,
     HackQuest faucet returned "token dripped failed")
3. **Read-only mainnet** (chainId 56): block `142204378`, WBNB/USDT/USDC/BTCB `balanceOf` all 0, nonce 0
   — same mixnet transport.
4. **Send (testnet)**:
   - recipient `0x000000000000000000000000000000000000dEaD`
   - amount `0.0001 tBNB`
   - fee mode EIP-1559
   - `eth_estimateGas` → 21,000 (+20% buffer → gas limit 25,200)
   - `eth_gasPrice` / `eth_maxPriorityFeePerGas` / `eth_getBlockByNumber(baseFeePerGas)` → 0.1 gwei
   - signed locally (EIP-1559, nonce 0, chainId 97) → raw tx 115 bytes
   - `eth_sendRawTransaction` → accepted through the mixnet
   - receipt: **status `0x1` (Success)**, block **151329627**, gasUsed **21000**
5. **Explorer:** https://testnet.bscscan.com/tx/0xb573cd664eff89195f549ab235d4d116fd3eb82cba21c8bba7f10e395c22826e
   (BscScan Testnet shows Success, From 0x2270…816a → To 0x000…dEaD, Value 0.0001 BNB, Fee 0.0000021 BNB,
   Gas Price 0.1 Gwei.)

## Transaction

| Field | Value |
| --- | --- |
| Hash | `0xb573cd664eff89195f549ab235d4d116fd3eb82cba21c8bba7f10e395c22826e` |
| Chain | BNB Smart Chain Testnet (chainId 97) |
| Type | EIP-1559 (0x2) |
| From | `0x2270727f8478A954D67203a02aA4c383EB96816a` |
| To | `0x000000000000000000000000000000000000dEaD` |
| Value | 0.0001 tBNB |
| Nonce | 0 |
| Gas limit | 25,200 (estimate 21,000 + 20% buffer) |
| Gas used | 21,000 |
| Max fee / priority | 0.1 gwei / 0.1 gwei (chain base fee 0) |
| Status | Success (`0x1`) |
| Block | 151329627 |

## Routing report run after the transfer (funded wallet)

The routing verification was re-run in the same browser session after the transfer so that the
`eth_sendRawTransaction` latency flow contains **accepted** transactions:
`reports/ROUTING_REPORT-browser.md` / `reports/routing-report-browser.json`
(2026-12-29T16:01:10Z, 15/15 mixnet requests ok, 3/3 eth_sendRawTransaction accepted).

Notes:
- The key is a throwaway testnet-only key; no mainnet key or real funds were used anywhere.
- The wallet address is intentionally not included in the machine-readable routing report
  (the report notes state this); it appears in this evidence file only because it is a public
  testnet address on BscScan.
