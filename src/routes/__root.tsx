import { createRootRoute, Link, Outlet, useRouterState } from '@tanstack/react-router'
import '../App.css';
import { useAuthenticator } from '@aws-amplify/ui-react';
import { fetchUserAttributes } from 'aws-amplify/auth';
import  { useEffect, useState } from 'react';
import { SidebarProvider } from "../components/ui/sidebar";
import { AppSidebar } from "../components/app-sidebar/app-sidebar"
import UserHeader from '../components/user-header/userHeader';
import '../index.css';
import { Toaster } from 'sonner';
import { UserContext } from '../AppContext';
import { Selfhelp } from '../components/self-help/self-help';
import Auth from '../components/authenticator/authenticator';

// Routes guests can open without signing in. They render without the sidebar, header or Authenticator.
const PUBLIC_PATHS = ['/track'];
const isPublicPath = (pathname: string) =>
  PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

export interface UserAttributes {
  given_name?: string;
  family_name?: string;
  email?:string;
  'custom:role'?: string;
}

export const Route = createRootRoute({
  component: RootComponent,
  notFoundComponent: () => {
    return (
      <div>
        <p>This is the notFoundComponent configured on root route</p>
        <Link to="/">Start Over</Link>
      </div>
    )
  },
})

function RootComponent() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  if (isPublicPath(pathname)) {
    return <Outlet />
  }
  return (
    <Auth>
      <AuthenticatedLayout />
    </Auth>
  )
}

function AuthenticatedLayout() {
  const { user } = useAuthenticator()
  const [userAttributes, setUserAttributes] = useState<{ fullName: string; role: string, email:string|undefined }>({ fullName: "", role: "" , email:""})

  const [userSecurityAttrubutes, setUserSecurityAttrubutes] = useState<UserAttributes>({});
  
  useEffect(() => {
    const getUserAttributes = async () => {
      try {
        const attributes: UserAttributes = await fetchUserAttributes()

        const fullName =
          attributes.given_name && attributes.family_name
            ? `${attributes.given_name} ${attributes.family_name}`
            : "Unknown"

        setUserAttributes({
          fullName,
          role: attributes["custom:role"] ?? "No role assigned",
          email: attributes.email,
        })
        setUserSecurityAttrubutes({...attributes});
      } catch (error) {
        console.error("Error fetching user attributes:", error)
      }
    }

    if (user) {
      getUserAttributes()
    }
  }, [user])

  return (
    <div className="flex min-h-screen bg-background">
      <SidebarProvider>
        <AppSidebar />
        <UserContext.Provider value={userSecurityAttrubutes}>
        <div className="flex-1 min-w-0 bg-gray-50">
          <Toaster position="top-center" richColors={true} expand={true} />
          <UserHeader fullName={userAttributes.fullName} role={userAttributes.role} />
          <Outlet />
        </div>
        <Selfhelp />
        </UserContext.Provider>
      </SidebarProvider>
    </div>
  )
}