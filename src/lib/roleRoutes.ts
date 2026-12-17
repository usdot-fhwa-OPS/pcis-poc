import type React from 'react'
import {
  Anchor,
  BarChart,
  CalendarArrowDown,
  CalendarArrowUp,
  Container,
  FileUp,
  Gauge,
  Home,
  Ship,
  ShipWheel,
  TriangleAlert,
  Truck,
  User,
} from 'lucide-react'

export type UserRole =
  | 'Terminal Operator'
  | 'Beneficiary Cargo Owner'
  | 'Vessel Agent'
  | 'Trucking Operator'
  | 'Rail Operator'
  | 'Third Party Logistics Provider'

export type NavItem = {
  title: string
  url: string
  icon: React.ElementType
}

export type RoleRouteConfig = {
  /** Shown in AppSidebar and allowed by route guards */
  navItems: NavItem[]
  /** Allowed by route guards, but hidden from AppSidebar */
  additionalRoutes?: string[]
}

export const ROLE_ROUTES: Record<UserRole, RoleRouteConfig> = {
  'Terminal Operator': {
    navItems: [
      { title: 'Home', url: '/', icon: Home },
      { title: 'Capacity Planning', url: '/capacity', icon: Gauge },
      { title: 'Berth Reservations', url: '/berth-manager', icon: Anchor },
      { title: 'Hazardous Cargo', url: '/hazardous-cargo', icon: TriangleAlert },
      { title: 'Vessel Activity', url: '/vessel-activity', icon: Ship },
      { title: 'Available Users', url: '/operators', icon: User },
      { title: 'Upload Manifest', url: '/import', icon: FileUp },
      { title: 'Upcoming Cargo', url: '/cargo', icon: Container },
      { title: 'Import Reservations', url: '/reservation', icon: CalendarArrowDown },
      { title: 'Export Reservations', url: '/export-reservation', icon: CalendarArrowUp },
      { title: 'Analytics', url: '/analytics', icon: BarChart },
    ],
    additionalRoutes: ['/notifications', '/berth-requests'],
  },
  'Beneficiary Cargo Owner': {
    navItems: [
      { title: 'Home', url: '/', icon: Home },
      { title: 'Hazardous Cargo', url: '/hazardous-cargo', icon: TriangleAlert },
      { title: 'Import Reservations', url: '/reservation', icon: CalendarArrowDown },
      { title: 'Export Reservations', url: '/export-reservation', icon: CalendarArrowUp },
      { title: 'Analytics', url: '/analytics', icon: BarChart },
    ],
    additionalRoutes: ['/notifications'],
  },
  'Vessel Agent': {
    navItems: [
      { title: 'Home', url: '/', icon: Home },
      { title: 'Request Berth', url: '/berth-request-add', icon: ShipWheel },
      { title: 'Berth Reservations', url: '/berth-vessel', icon: Anchor },
      { title: 'Vessel Activity', url: '/vessel-activity', icon: Ship },
      { title: 'Hazardous Cargo', url: '/hazardous-cargo', icon: TriangleAlert },
    ],
    additionalRoutes: [
      '/notifications',
      '/berth-requests',
      '/berth-request-confirmation',
      '/berth-request-modify',
      '/berth-request-modify-confirmation',
    ],
  },
  'Trucking Operator': {
    navItems: [
      { title: 'Home', url: '/', icon: Home },
      { title: 'Import Reservations', url: '/reservation', icon: CalendarArrowDown },
      { title: 'Export Reservations', url: '/export-reservation', icon: CalendarArrowUp },
      { title: 'Analytics', url: '/analytics', icon: BarChart },
    ],
    additionalRoutes: ['/notifications'],
  },
  'Rail Operator': {
    navItems: [
      { title: 'Home', url: '/', icon: Home },
      { title: 'Import Reservations', url: '/reservation', icon: CalendarArrowDown },
      { title: 'Export Reservations', url: '/export-reservation', icon: CalendarArrowUp },
      { title: 'Analytics', url: '/analytics', icon: BarChart },
    ],
    additionalRoutes: ['/notifications'],
  },
  'Third Party Logistics Provider': {
    navItems: [
      { title: 'Home', url: '/', icon: Home },
      { title: 'Import Reservations', url: '/reservation', icon: CalendarArrowDown },
      { title: 'Export Reservations', url: '/export-reservation', icon: CalendarArrowUp },
      { title: 'Available Operators', url: '/available-operators', icon: Truck },
    ],
    additionalRoutes: ['/notifications'],
  },
}

export function getSidebarItemsForRole(role: string | null): NavItem[] {
  if (!role || !(role in ROLE_ROUTES)) return []
  return ROLE_ROUTES[role as UserRole].navItems
}

export function isRouteAllowedForRole(
  role: string | null,
  routePath: string
): boolean {
  if (routePath === '/') return true
  if (!role || !(role in ROLE_ROUTES)) return false

  const config = ROLE_ROUTES[role as UserRole]
  const allowedPaths = [
    ...config.navItems.map((item) => item.url),
    ...(config.additionalRoutes ?? []),
  ]

  return allowedPaths.some(
    (allowed) =>
      routePath === allowed ||
      (allowed !== '/' && routePath.startsWith(`${allowed}/`))
  )
}