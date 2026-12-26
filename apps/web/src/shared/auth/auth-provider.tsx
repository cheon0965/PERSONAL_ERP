'use client';

import * as React from 'react';
import { QueryProvider } from '@/shared/providers/query-provider';
import { readSessionCacheScope, readWorkspaceAccess } from './workspace-access';
import type {
  AuthenticatedUser,
  CreateWorkspaceRequest,
  LoginRequest
} from '@personal-erp/contracts';
import {
  deleteWorkspace as deleteWorkspaceRequest,
  createWorkspace as createWorkspaceRequest,
  getCurrentUser,
  loginWithPassword,
  logoutSession,
  refreshSession,
  switchCurrentWorkspace
} from '@/features/auth/api/auth.api';
import {
  advanceSessionRevision,
  getSessionRevision,
  getStoredAccessToken,
  clearStoredAccessToken,
  setRefreshSessionHandler,
  setStoredAccessToken,
  setUnauthorizedSessionHandler,
  type UnauthorizedSessionReason
} from './auth-session-store';

type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

type AuthSessionContextValue = {
  status: AuthStatus;
  user: AuthenticatedUser | null;
  login: (input: LoginRequest) => Promise<AuthenticatedUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<AuthenticatedUser | null>;
  createWorkspace: (
    input: CreateWorkspaceRequest
  ) => Promise<AuthenticatedUser>;
  deleteWorkspace: (tenantId: string) => Promise<AuthenticatedUser>;
  switchWorkspace: (
    tenantId: string,
    ledgerId?: string
  ) => Promise<AuthenticatedUser>;
};

const AuthSessionContext = React.createContext<AuthSessionContextValue | null>(
  null
);

export function AuthProvider({ children }: React.PropsWithChildren) {
  const [status, setStatus] = React.useState<AuthStatus>('loading');
  const [user, setUser] = React.useState<AuthenticatedUser | null>(null);
  const didBootstrapRef = React.useRef(false);
  const sessionCacheScopeRef = React.useRef<string | null>(null);

  const applyUnauthenticatedState = React.useCallback(() => {
    clearStoredAccessToken();
    sessionCacheScopeRef.current = null;
    setUser(null);
    setStatus('unauthenticated');
  }, []);

  const applyAuthenticatedState = React.useCallback(
    (nextUser: AuthenticatedUser) => {
      const nextSessionCacheScope = readSessionCacheScope(nextUser);
      if (sessionCacheScopeRef.current !== nextSessionCacheScope) {
        advanceSessionRevision();
        sessionCacheScopeRef.current = nextSessionCacheScope;
      }

      setUser(nextUser);
      setStatus('authenticated');
    },
    []
  );

  React.useEffect(() => {
    setUnauthorizedSessionHandler((_reason: UnauthorizedSessionReason) => {
      applyUnauthenticatedState();
    });

    return () => {
      setUnauthorizedSessionHandler(null);
    };
  }, [applyUnauthenticatedState]);

  const restoreSession = React.useCallback(async () => {
    const revision = getSessionRevision();
    try {
      const result = await refreshSession();
      if (revision !== getSessionRevision()) {
        return null;
      }
      setStoredAccessToken(result.accessToken);
      applyAuthenticatedState(result.user);
      return result.accessToken;
    } catch {
      if (revision === getSessionRevision()) {
        applyUnauthenticatedState();
      }
      return null;
    }
  }, [applyAuthenticatedState, applyUnauthenticatedState]);

  React.useEffect(() => {
    setRefreshSessionHandler(() => restoreSession());

    return () => {
      setRefreshSessionHandler(null);
    };
  }, [restoreSession]);

  React.useEffect(() => {
    if (didBootstrapRef.current) {
      return;
    }

    didBootstrapRef.current = true;

    void restoreSession();
  }, [restoreSession]);

  const login = React.useCallback(
    async (input: LoginRequest) => {
      advanceSessionRevision();
      React.startTransition(() => {
        setStatus('loading');
      });

      try {
        const result = await loginWithPassword(input);
        setStoredAccessToken(result.accessToken);
        applyAuthenticatedState(result.user);

        return result.user;
      } catch (error) {
        applyUnauthenticatedState();
        throw error;
      }
    },
    [applyAuthenticatedState, applyUnauthenticatedState]
  );

  const logout = React.useCallback(async () => {
    try {
      await logoutSession();
    } finally {
      applyUnauthenticatedState();
    }
  }, [applyUnauthenticatedState]);

  const refreshUser = React.useCallback(async () => {
    const revision = getSessionRevision();
    const accessToken = getStoredAccessToken();
    if (!accessToken) {
      applyUnauthenticatedState();
      return null;
    }

    try {
      const nextUser = await getCurrentUser(accessToken);
      if (revision !== getSessionRevision()) {
        return null;
      }
      applyAuthenticatedState(nextUser);
      return nextUser;
    } catch {
      if (revision === getSessionRevision()) {
        applyUnauthenticatedState();
      }
      return null;
    }
  }, [applyAuthenticatedState, applyUnauthenticatedState]);

  const switchWorkspace = React.useCallback(
    async (tenantId: string, ledgerId?: string) => {
      const result = await switchCurrentWorkspace({
        tenantId,
        ...(ledgerId ? { ledgerId } : {})
      });

      applyAuthenticatedState(result.user);

      return result.user;
    },
    [applyAuthenticatedState]
  );

  const createWorkspace = React.useCallback(
    async (input: CreateWorkspaceRequest) => {
      const result = await createWorkspaceRequest(input);

      applyAuthenticatedState(result.user);

      return result.user;
    },
    [applyAuthenticatedState]
  );

  const deleteWorkspace = React.useCallback(
    async (tenantId: string) => {
      const result = await deleteWorkspaceRequest(tenantId);

      applyAuthenticatedState(result.user);

      return result.user;
    },
    [applyAuthenticatedState]
  );

  const value = React.useMemo<AuthSessionContextValue>(
    () => ({
      status,
      user,
      login,
      logout,
      refreshUser,
      createWorkspace,
      deleteWorkspace,
      switchWorkspace
    }),
    [
      createWorkspace,
      deleteWorkspace,
      login,
      logout,
      refreshUser,
      status,
      switchWorkspace,
      user
    ]
  );

  return (
    <AuthSessionContext.Provider value={value}>
      <QueryProvider key={readSessionCacheScope(user)}>
        {children}
      </QueryProvider>
    </AuthSessionContext.Provider>
  );
}

export function useAuthSession(): AuthSessionContextValue {
  const context = React.useContext(AuthSessionContext);
  if (!context) {
    throw new Error('useAuthSession must be used within an AuthProvider.');
  }

  return context;
}

export function useWorkspaceAccess() {
  const { user } = useAuthSession();
  return readWorkspaceAccess(user);
}
