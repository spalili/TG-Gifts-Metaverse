/**
 * Haptic feedback helpers.
 * Молчат без ошибок, если запущено не в Telegram.
 */
import { getTwa } from '../telegram/init';

export function hapticImpact(style: 'light' | 'medium' | 'heavy' = 'medium'): void {
  getTwa()?.HapticFeedback.impactOccurred(style);
}

export function hapticSuccess(): void {
  getTwa()?.HapticFeedback.notificationOccurred('success');
}

export function hapticError(): void {
  getTwa()?.HapticFeedback.notificationOccurred('error');
}

export function hapticSelection(): void {
  getTwa()?.HapticFeedback.selectionChanged();
}
