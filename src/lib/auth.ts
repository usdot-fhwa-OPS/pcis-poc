import { fetchUserAttributes } from 'aws-amplify/auth'
import { redirect } from '@tanstack/react-router'
import { isRouteAllowedForRole } from './roleRoutes'

export interface AuthState {
  isAuthenticated: boolean
  role: string | null
}

/**
 * Reads the signed-in user's custom:role from Cognito.
 * Returns null if unauthenticated or if no role is assigned.
 */
export async function getUserRole(): Promise<string | null> {
  try {
    const attributes = await fetchUserAttributes()
    return attributes['custom:role'] ?? null
  } catch {
    return null
  }
}

/**
 * Distinguishes unauthenticated guests from authenticated users who
 * simply lack a custom:role attribute.
 */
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

    // If the user is not signed in yet, do not redirect here;
    // _authenticated.tsx will render <Auth> (Amplify login) instead of <Outlet />.
    // Once signed in, _authenticated calls router.invalidate() to re-run this guard.
    if (!auth.isAuthenticated) {
      return
    }

    if (!isRouteAllowedForRole(auth.role, routePath)) {
      throw redirect({ to: '/', replace: true })
    }
  }
}