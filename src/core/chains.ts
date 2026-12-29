/**
 * BNB Chain networks and BEP-20 tokens used by QuietKey.
 *
 * Every RPC URL here is reached through the Nym mixnet only (see flows.ts).
 * None of these hosts appear in the wallet page's CSP connect-src.
 */

export interface TokenConfig {
  symbol: string;
  name: string;
  address: `0x${string}`;
  decimals: number;
}

export interface ChainConfig {
  key: 'bsc-testnet' | 'bsc-mainnet' | 'opbnb-mainnet';
  id: number;
  name: string;
  shortName: string;
  nativeSymbol: string;
  /** RPC endpoints, tried in order. All are dialled through mixFetch only. */
  rpcUrls: readonly string[];
  explorer: string;
  /** True for mainnet networks: QuietKey never signs or broadcasts there. */
  readOnly: boolean;
  testnet: boolean;
  tokens: readonly TokenConfig[];
}

export const BSC_TESTNET: ChainConfig = {
  key: 'bsc-testnet',
  id: 97,
  name: 'BNB Smart Chain Testnet',
  shortName: 'BSC Testnet',
  nativeSymbol: 'tBNB',
  rpcUrls: ['https://bsc-testnet-rpc.publicnode.com', 'https://bsc-testnet.drpc.org'],
  explorer: 'https://testnet.bscscan.com',
  readOnly: false,
  testnet: true,
  tokens: [
    { symbol: 'WBNB', name: 'Wrapped BNB (testnet)', address: '0xae13d989daC2f0dEbFf460aC112a837C89BAa7cd', decimals: 18 },
    { symbol: 'BUSD', name: 'BUSD (testnet)', address: '0x78867BbEeF44f2326bF8DDd1941a4439382EF2A7', decimals: 18 },
    { symbol: 'USDT', name: 'USDT (testnet)', address: '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd', decimals: 18 },
    { symbol: 'USDC', name: 'USDC (testnet)', address: '0x64544969ed7EBf5f083679233325356EbE738930', decimals: 18 },
  ],
};

export const BSC_MAINNET: ChainConfig = {
  key: 'bsc-mainnet',
  id: 56,
  name: 'BNB Smart Chain Mainnet',
  shortName: 'BSC Mainnet',
  nativeSymbol: 'BNB',
  rpcUrls: ['https://bsc-dataseed.bnbchain.org', 'https://bsc-rpc.publicnode.com'],
  explorer: 'https://bscscan.com',
  readOnly: true,
  testnet: false,
  tokens: [
    { symbol: 'WBNB', name: 'Wrapped BNB', address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', decimals: 18 },
    { symbol: 'USDT', name: 'Tether USD (BSC)', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
    { symbol: 'USDC', name: 'USD Coin (BSC)', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
    { symbol: 'BTCB', name: 'Bitcoin BEP-20', address: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', decimals: 18 },
  ],
};

export const OPBNB_MAINNET: ChainConfig = {
  key: 'opbnb-mainnet',
  id: 204,
  name: 'opBNB Mainnet',
  shortName: 'opBNB',
  nativeSymbol: 'BNB',
  rpcUrls: ['https://opbnb-mainnet-rpc.bnbchain.org', 'https://opbnb-rpc.publicnode.com'],
  explorer: 'https://opbnb.bscscan.com',
  readOnly: true,
  testnet: false,
  tokens: [],
};

export const CHAINS: readonly ChainConfig[] = [BSC_TESTNET, BSC_MAINNET, OPBNB_MAINNET];

export function chainById(id: number): ChainConfig | undefined {
  return CHAINS.find((c) => c.id === id);
}

export function explorerTxUrl(chain: ChainConfig, hash: string): string {
  return `${chain.explorer}/tx/${hash}`;
}

export function explorerAddressUrl(chain: ChainConfig, address: string): string {
  return `${chain.explorer}/address/${address}`;
}
