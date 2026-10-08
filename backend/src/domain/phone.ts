/** Same rules as the app's `utils/auth-validation.ts`. */

/** Digits only, `+84`/`84` prefix turned into `0`: "0912 345 678" -> "0912345678". */
export const normalizePhone = (input: string): string => {
  const digits = input.replace(/[^\d+]/g, '').replace(/^\+?84/, '0');
  return digits.replace(/\D/g, '');
};

/** Vietnamese mobile number: 10 digits starting with 03, 05, 07, 08 or 09. */
export const isValidPhone = (input: string): boolean => /^0[35789]\d{8}$/.test(normalizePhone(input));

/** Emails are stored and compared trimmed and lower-case. */
export const normalizeEmail = (input: string): string => input.trim().toLowerCase();

export const isValidEmail = (input: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(input.trim());

/** At least 8 characters with letters and digits. */
export const isValidPassword = (input: string): boolean =>
  input.length >= 8 && /[A-Za-z]/.test(input) && /\d/.test(input);
