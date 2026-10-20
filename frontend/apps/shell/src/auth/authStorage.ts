const TOKEN_KEY = 'finance-ready-auth-token';
const USER_KEY = 'finance-ready-auth-user';
const EXPIRES_AT_KEY = 'finance-ready-auth-expires-at';
const LOGGED_OUT_KEY = 'finance-ready-auth-logged-out';

export const authStorage = {
  clear(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(EXPIRES_AT_KEY);
  },

  wasLoggedOut(): boolean {
    return localStorage.getItem(LOGGED_OUT_KEY) === '1';
  },

  markLoggedOut(): void {
    localStorage.setItem(LOGGED_OUT_KEY, '1');
  },

  clearLogoutMarker(): void {
    localStorage.removeItem(LOGGED_OUT_KEY);
  },
};
