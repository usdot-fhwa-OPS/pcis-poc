import { fetchUserAttributes } from 'aws-amplify/auth'
import { redirect } from '@tanstack/react-router'
import { isRouteAllowedForRole } from './roleRoutes'

export interface AuthState {
  isAuthenticated: boolean
  role: string | null
}

export async function getUserRole(): Promise<string | null> {
  try {
    const attributes = await fetchUserAttributes()
    return attributes['custom:role'] ?? null
  } catch {
    return null
  }
}

export async function getAuthState(): Promise<AuthState> {
  try {
    const attributes = await fetchUserAttributes()
    return {
      isAuthenticated: true,
      role: attributes['custom:role'] ?? null,
    }
  } catch {
    return {
      isAuthenticated: false,
      role: null,
    }
  }
}

/**
 * Reusable TanStack Router beforeLoad guard for role-restricted routes.
 */
export function requireRouteAccess(routePath: string) {
  return async ({ context }: { context: { auth?: AuthState } }) => {
    const auth = context.auth ?? (await getAuthState())

    if (!auth.isAuthenticated) {
      return
    }

    if (!isRouteAllowedForRole(auth.role, routePath)) {
      throw redirect({ to: '/', replace: true })
    }
  }
}