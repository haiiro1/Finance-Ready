import { createContext } from 'react';
import type { AuthUser } from '@finance-ready/shared-types';

export type AuthContextType = {
  user: AuthUser | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (
    email: string,
    password: string,
    reactivateAccount?: boolean,
    rememberMe?: boolean,
  ) => Promise<void>;
  logout: () => void;
  updateUser: (user: AuthUser) => void;
};

export const AuthContext = createContext<AuthContextType | null>(null);
