import { LogOut } from 'lucide-react'
import { useAuthenticator } from '@aws-amplify/ui-react'
import {
  Link,
  useNavigate,
  useRouteContext,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '../../components/ui/sidebar'
import { cn } from '../../lib/utils'
import { getSidebarItemsForRole } from '../../lib/roleRoutes'

export function AppSidebar() {
  const { signOut } = useAuthenticator()
  const navigate = useNavigate()
  const router = useRouter()
  const routerState = useRouterState()
  const currentPath = routerState.location.pathname
  const { auth } = useRouteContext({ from: '/_authenticated' })

  const filteredItems = getSidebarItemsForRole(auth.role)

  const handleSignOut = async () => {
    signOut()
    await router.invalidate()
    navigate({ to: '/' })
  }

  return (
    <Sidebar collapsible="offcanvas">
      <SidebarContent className="bg-white">
        <SidebarGroup>
          <SidebarGroupLabel className="text-xs font-semibold text-gray-400 uppercase tracking-wider px-2 py-4">
            PCIS POC
          </SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1 px-2">
              {filteredItems.map((item) => {
                const isActive =
                  item.url === '/'
                    ? currentPath === '/'
                    : currentPath.startsWith(item.url)
                return (
                  <SidebarMenuItem key={item.title}>
                    <SidebarMenuButton
                      asChild
                      className={cn(
                        'h-10 rounded-lg text-sm font-medium transition-colors',
                        isActive
                          ? 'bg-gray-900 text-white hover:bg-gray-900 hover:text-white'
                          : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                      )}
                    >
                      <Link to={item.url}>
                        <item.icon className="h-4 w-4 shrink-0" />
                        <span>{item.title}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="bg-white border-t border-gray-100 p-3">
        <button
          onClick={handleSignOut}
          className="flex w-full items-center gap-3 h-10 px-2 rounded-lg text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900 transition-colors"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          <span>Logout</span>
        </button>
      </SidebarFooter>
    </Sidebar>
  )
}