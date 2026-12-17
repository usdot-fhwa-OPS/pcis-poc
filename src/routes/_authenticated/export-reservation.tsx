import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useAuthenticator } from '@aws-amplify/ui-react'
import { fetchAuthSession, fetchUserAttributes } from 'aws-amplify/auth'
import { requireRouteAccess } from '../../lib/auth'
import { BcoExportTabs, TcExportTabs, ToExportTabs } from '../../components/export_bookings/export-reservation-tabs.tsx'
import type { User } from '../../components/users/columns'

// Epic 3 (Dec 2026): the export side of Cargo Reservations. X-2: export bookings and their assignment to
// Transportation Coordinators. Drop-off requests (X-3) and booking entry and validation (X-1) come later.
export const Route = createFileRoute('/_authenticated/export-reservation')({
  beforeLoad: requireRouteAccess('/export-reservation'),
  component: RouteComponent,
})

const TC_ROLES = ['Trucking Operator', 'Rail Operator', 'Third Party Logistics Provider']

// Every Transportation Coordinator, for the Assign dialog (same list the import side uses).
async function fetchTransportationCoordinators(): Promise<User[] | undefined> {
  try {
    const session = await fetchAuthSession()
    const response = await fetch('https://xlj2x9eurh.execute-api.us-east-1.amazonaws.com/dev/', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${session.tokens?.accessToken?.toString()}`,
        'Content-Type': 'application/json',
        Accept: '*/*',
      },
    })
    return await response.json()
  } catch {
    return undefined
  }
}

function RouteComponent() {
  const { user } = useAuthenticator()
  const [role, setRole] = useState('')

  useEffect(() => {
    if (!user) return
    fetchUserAttributes()
      .then((attributes) => setRole(attributes['custom:role'] ?? 'No role assigned'))
      .catch((error) => console.error('Error fetching user attributes', error))
  }, [user])

  return (
    <div className="w-full px-6 py-6 md:px-10 md:py-8">
      <h1 className="mb-6 text-2xl leading-none font-semibold text-gray-900">Export Reservations</h1>
      {role === 'Beneficiary Cargo Owner' && <BcoExportTabs fetchTransportationCoordinators={fetchTransportationCoordinators} />}
      {TC_ROLES.includes(role) && <TcExportTabs />}
      {role === 'Terminal Operator' && <ToExportTabs />}
    </div>
  )
}
