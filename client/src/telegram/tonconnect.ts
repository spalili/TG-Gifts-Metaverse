/**
 * telegram/tonconnect.ts — обёртка над @tonconnect/ui
 *
 * Инициализирует TonConnectUI один раз (singleton).
 * Экспортирует connectWallet(): запрашивает ton_proof у кошелька,
 * возвращает подписанные данные для /api/wallet-auth.
 */
import { TonConnectUI } from '@tonconnect/ui';

// ── Singleton ─────────────────────────────────────────────────────────────────
let _ui: TonConnectUI | null = null;

function getUI(): TonConnectUI {
  if (!_ui) {
    _ui = new TonConnectUI({
      manifestUrl: `${window.location.origin}/tonconnect-manifest.json`,
    });
  }
  return _ui;
}

// ── Payload ───────────────────────────────────────────────────────────────────
/** 32 случайных байта → hex. Защищает от replay-атак. */
function randomPayload(): string {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return Array.from(buf).map(b => b.toString(16).padStart(2, '0')).join('');
}

// ── Types ─────────────────────────────────────────────────────────────────────
export interface WalletProof {
  address:   string; // raw TON address "wc:hexHash"
  publicKey: string; // hex, 32 bytes
  stateInit: string; // base64, wallet state init (нужен для верификации)
  proof: {
    timestamp: number;
    domain:    { lengthBytes: number; value: string };
    signature: string; // base64
    payload:   string; // наш random payload
  };
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Открывает TonConnect-модал с запросом ton_proof.
 * Resolve → WalletProof для передачи на сервер.
 * Reject  → пользователь отменил / ошибка кошелька.
 */
export function connectWallet(): Promise<WalletProof> {
  return new Promise((resolve, reject) => {
    const tc      = getUI();
    const payload = randomPayload();

    // Устанавливаем ton_proof до открытия модала
    tc.setConnectRequestParameters({ state: 'ready', value: { tonProof: payload } });

    const unsub = tc.onStatusChange(wallet => {
      if (!wallet) {
        // Пользователь закрыл модал без подключения
        unsub();
        reject(new Error('Кошелёк не подключён'));
        return;
      }

      const item = wallet.connectItems?.tonProof;

      if (!item) {
        unsub();
        tc.disconnect();
        reject(new Error('ton_proof не получен от кошелька'));
        return;
      }

      if ('error' in item) {
        unsub();
        tc.disconnect();
        reject(new Error(`Ошибка ton_proof: ${item.error.message ?? item.error}`));
        return;
      }

      unsub();
      resolve({
        address:   wallet.account.address,
        publicKey: wallet.account.publicKey ?? '',
        stateInit: wallet.account.walletStateInit ?? '',
        proof: {
          timestamp: item.proof.timestamp,
          domain:    item.proof.domain,
          signature: item.proof.signature,
          payload:   item.proof.payload,
        },
      });
    });

    tc.openModal();
  });
}

export function disconnectWallet(): Promise<void> {
  return getUI().disconnect();
}
