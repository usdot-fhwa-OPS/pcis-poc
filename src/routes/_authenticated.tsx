import { createFileRoute, Outlet, useRouter } from '@tanstack/react-router'
import { useAuthenticator } from '@aws-amplify/ui-react'
import { fetchUserAttributes } from 'aws-amplify/auth'
import { useEffect, useState } from 'react'

import Auth from '../components/authenticator/authenticator.tsx'
import { SidebarProvider } from '../components/ui/sidebar'
import { AppSidebar } from '../components/app-sidebar/app-sidebar'
import UserHeader from '../components/user-header/userHeader'
import { Selfhelp } from '../components/self-help/self-help'
import { UserContext } from '../AppContext'
import { getAuthState } from '../lib/auth'
import type { UserAttributes } from './__root'

export const Route = createFileRoute('/_authenticated')({
  beforeLoad: async () => {
    const auth = await getAuthState()
    return { auth }
  },
  component: AuthenticatedLayout,
})

function AuthenticatedLayout() {
  return (
    <Auth>
      <AuthenticatedShell />
    </Auth>
  )
}

function AuthenticatedShell() {
  const { user } = useAuthenticator()
  const { auth } = Route.useRouteContext()
  const router = useRouter()

  const [userAttributes, setUserAttributes] = useState<{
    fullName: string
    role: string
    email: string | undefined
  }>({ fullName: '', role: '', email: '' })

  const [userSecurityAttributes, setUserSecurityAttributes] =
    useState<UserAttributes>({})

  // Re-run route guards after interactive login on a protected URL
  useEffect(() => {
    if (user && !auth.isAuthenticated) {
      router.invalidate()
    }
  }, [user, auth.isAuthenticated, router])

  useEffect(() => {
    const loadUserAttributes = async () => {
      try {
        const attributes: UserAttributes = await fetchUserAttributes()
        const fullName =
          attributes.given_name && attributes.family_name
            ? `${attributes.given_name} ${attributes.family_name}`
            : 'Unknown'

        setUserAttributes({
          fullName,
          role: attributes['custom:role'] ?? 'No role assigned',
          email: attributes.email,
        })
        setUserSecurityAttributes({ ...attributes })
      } catch (error) {
        console.error('Error fetching user attributes:', error)
      }
    }

    if (user) {
      loadUserAttributes()
    }
  }, [user])

  // Wait for router.invalidate() so unauthorized child routes never flash
  if (!auth.isAuthenticated) {
    return null
  }

  return (
    <div className="flex min-h-screen bg-background">
      <SidebarProvider>
        <AppSidebar />
        <UserContext.Provider value={userSecurityAttributes}>
          <div className="flex-1 min-w-0 bg-gray-50">
            <UserHeader
              fullName={userAttributes.fullName}
              role={userAttributes.role}
            />
            <Outlet />
          </div>
          <Selfhelp />
        </UserContext.Provider>
      </SidebarProvider>
    </div>
  )
}