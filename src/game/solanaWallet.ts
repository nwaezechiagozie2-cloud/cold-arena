/**
 * Client-side Solana Wallet detection, Devnet RPC balance reader,
 * and honest stack-status definitions for Cold-Room Arbitration.
 *
 * Supports real injected Solana browser wallets (Phantom, Solflare, Backpack)
 * via the standard window provider API, with an explicit Devnet Demo Wallet
 * fallback when no browser extension is installed.
 */

export type WalletProviderId = 'phantom' | 'solflare' | 'backpack' | 'solana' | 'demo';

export interface WalletProviderInfo {
  id: WalletProviderId;
  name: string;
  installed: boolean;
}

export interface ConnectedWalletState {
  connected: boolean;
  address: string;
  providerId: WalletProviderId;
  providerName: string;
  isDemo: boolean;
  balanceSol: number | null;
  network: 'devnet';
  error: string | null;
}

interface RawSolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  isBackpack?: boolean;
  publicKey?: { toBase58?: () => string; toString: () => string } | null;
  connect: (opts?: { onlyIfTrusted?: boolean }) => Promise<{
    publicKey: { toBase58?: () => string; toString: () => string };
  }>;
  disconnect?: () => Promise<void>;
  signMessage?: (message: Uint8Array, encoding?: string) => Promise<{ signature: Uint8Array }>;
  on?: (event: string, cb: (...args: unknown[]) => void) => void;
  off?: (event: string, cb: (...args: unknown[]) => void) => void;
}

declare global {
  interface Window {
    phantom?: { solana?: RawSolanaProvider };
    solflare?: RawSolanaProvider;
    backpack?: { solana?: RawSolanaProvider };
    solana?: RawSolanaProvider;
  }
}

export const SOLANA_DEVNET_RPC = 'https://api.devnet.solana.com';
export const BLOCKCHAIN_STACK_STATUS = {
  wallet: 'Live browser wallet (Phantom / Solflare / Backpack · Devnet RPC)',
  coordinator: 'Local deterministic Swiss simulation (Anchor & MagicBlock ER ready)',
  treasury: 'Local 60/30/10 ledger (no real SOL transferred until Anchor Program ID is deployed)',
} as const;

function getRawProvider(id: WalletProviderId): RawSolanaProvider | null {
  if (typeof window === 'undefined') return null;
  if (id === 'phantom') {
    if (window.phantom?.solana?.isPhantom) return window.phantom.solana;
    if (window.solana?.isPhantom) return window.solana;
    return null;
  }
  if (id === 'solflare') {
    if (window.solflare?.isSolflare) return window.solflare;
    if (window.solana?.isSolflare) return window.solana;
    return null;
  }
  if (id === 'backpack') {
    if (window.backpack?.solana) return window.backpack.solana;
    if (window.solana?.isBackpack) return window.solana;
    return null;
  }
  if (id === 'solana') {
    return window.solana ?? null;
  }
  return null;
}

export function detectInstalledWallets(): WalletProviderInfo[] {
  const list: WalletProviderInfo[] = [
    { id: 'phantom', name: 'Phantom', installed: !!getRawProvider('phantom') },
    { id: 'solflare', name: 'Solflare', installed: !!getRawProvider('solflare') },
    { id: 'backpack', name: 'Backpack', installed: !!getRawProvider('backpack') },
  ];
  // If a generic non-matching Solana provider exists, expose it
  if (
    typeof window !== 'undefined' &&
    window.solana &&
    !window.solana.isPhantom &&
    !window.solana.isSolflare &&
    !window.solana.isBackpack
  ) {
    list.push({ id: 'solana', name: 'Browser Wallet', installed: true });
  }
  return list;
}

export async function fetchDevnetBalanceSol(address: string): Promise<number | null> {
  if (!address || typeof fetch === 'undefined') return null;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(SOLANA_DEVNET_RPC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getBalance',
        params: [address, { commitment: 'confirmed' }],
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: { value?: number } };
    if (typeof data.result?.value === 'number') {
      return Number((data.result.value / 1_000_000_000).toFixed(4));
    }
    return null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function connectInjectedWallet(
  id: WalletProviderId,
): Promise<{ ok: true; address: string; name: string; balanceSol: number | null } | { ok: false; error: string }> {
  const provider = getRawProvider(id);
  const label =
    id === 'phantom'
      ? 'Phantom'
      : id === 'solflare'
        ? 'Solflare'
        : id === 'backpack'
          ? 'Backpack'
          : 'Solana Wallet';

  if (!provider) {
    return {
      ok: false,
      error: `${label} extension not detected in this browser. Install it or use the Devnet Demo Wallet.`,
    };
  }

  try {
    const resp = await provider.connect();
    const pk = resp?.publicKey ?? provider.publicKey;
    const address = pk?.toBase58 ? pk.toBase58() : pk?.toString ? pk.toString() : '';
    if (!address) {
      return { ok: false, error: `${label} returned no public key.` };
    }
    const balanceSol = await fetchDevnetBalanceSol(address);
    return { ok: true, address, name: label, balanceSol };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Connection rejected by wallet.';
    return { ok: false, error: msg };
  }
}

export async function disconnectInjectedWallet(id: WalletProviderId): Promise<void> {
  const provider = getRawProvider(id);
  if (!provider?.disconnect) return;
  try {
    await provider.disconnect();
  } catch {
    /* ignore */
  }
}
