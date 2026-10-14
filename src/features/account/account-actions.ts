import { changeEmail } from '@/features/auth/auth-actions';
import { resolveAuthRoute, type AuthRoute } from '@/features/auth/auth-routing';
import { dispatchAuth, getAuthState } from '@/features/auth/auth-store';
import { clearCart } from '@/features/cart/cart-actions';
import { resetCheckoutStore } from '@/features/checkout/checkout-store';
import { resetFavoritesStore } from '@/features/discovery/favorites-store';
import { resetHomeCategory } from '@/features/discovery/home-category-store';
import { api } from '@/services/api';
import { authService } from '@/services/auth';
import { AUTH_MESSAGES, isValidEmail, isValidName } from '@/utils/auth-validation';

const GENERIC_ERROR = 'Không lưu được thay đổi. Vui lòng thử lại.';

export type UpdateProfileResult =
  /** `verifyEmail`: the email changed; the account must confirm it with the code just sent (`route`). */
  | { ok: true; verifyEmail: false }
  | { ok: true; verifyEmail: true; route: AuthRoute }
  | { ok: false; field: 'name' | 'email' | 'area' | 'form'; message: string };

/**
 * Edit Profile (reference 10.2): saves the display name, default area and email
 * of the signed-in account; the session auth store (`useAuth().profile` / `.area`,
 * read by Home) is updated to match. A different email must be verified again
 * (D-25): a 4-digit code is emailed and the account is kept on the code screen
 * until it is confirmed. The phone is read-only.
 */
export async function updateProfile(input: { name: string; areaId: string; email?: string }): Promise<UpdateProfileResult> {
  const state = getAuthState();
  if (!state.account || state.name === null) return { ok: false, field: 'form', message: GENERIC_ERROR };
  const name = input.name.trim();
  if (!isValidName(name)) return { ok: false, field: 'name', message: (name.length === 0 ? AUTH_MESSAGES.nameRequired : AUTH_MESSAGES.nameTooShort) };
  if (input.email !== undefined && !isValidEmail(input.email)) return { ok: false, field: 'email', message: AUTH_MESSAGES.emailInvalid };
  const area = (await api.listAreas()).find((a) => a.id === input.areaId);
  if (!area) return { ok: false, field: 'area', message: AUTH_MESSAGES.areaRequired };
  try {
    await authService.updateName(state.account.id, name);
    await authService.saveArea(state.account.id, area.id);
  } catch {
    return { ok: false, field: 'form', message: GENERIC_ERROR };
  }
  dispatchAuth({ type: 'profile_updated', name });
  dispatchAuth({ type: 'area_selected', area });

  if (input.email !== undefined && input.email.trim().toLowerCase() !== state.account.email) {
    let changed;
    try {
      changed = await changeEmail(input.email);
    } catch {
      return { ok: false, field: 'form', message: GENERIC_ERROR };
    }
    if (!changed.ok) return { ok: false, field: changed.field === 'email' ? 'email' : 'form', message: changed.message };
    return { ok: true, verifyEmail: true, route: changed.route };
  }
  return { ok: true, verifyEmail: false };
}

/**
 * Logout (reference 10.9). Clears everything that belongs to the session: the
 * auth session, the cart, and the temporary checkout / payment sessions. Orders
 * are server-side data of the account (they stay in the mock API and come back
 * when the customer logs in again), and so are the account's saved cart and
 * favourites (D-32): only this device is emptied, the next login brings them back.
 * Returns the auth entry route to go to.
 */
export function signOut(): AuthRoute {
  authService.signOut(); // drops the backend access token
  dispatchAuth({ type: 'signed_out' });
  clearCart();
  resetCheckoutStore();
  resetFavoritesStore();
  resetHomeCategory();
  return resolveAuthRoute(getAuthState());
}
