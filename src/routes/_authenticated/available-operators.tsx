import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from "react"
import { User, columns } from "../../components/users/columns"
import { DataTable } from "../../components/users/users-table"
import { listAvailableOperators } from "../../components/user-management/user-management-api-client"
import { requireRouteAccess } from "../../lib/auth"

export const Route = createFileRoute('/_authenticated/available-operators')({
  beforeLoad: requireRouteAccess('/available-operators'),
  component: AvailableOperators,
})

// Every operator returned is enabled, so Status adds nothing here
const operatorColumns = columns.filter(
  (col) => !("accessorKey" in col && col.accessorKey === "verification_status")
)

export default function AvailableOperators() {
  const [data, setData] = useState<User[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function fetchData() {
      try {
        const result = await listAvailableOperators()
        setData(result as unknown as User[])} catch (err) {
        console.error(err)
        setError("Unable to load available operators. Please try again.")
      } finally {
        setLoading(false)
      }
    }
    fetchData()
  }, [])

  return (
    <div className="w-full px-6 py-6 md:px-10 md:py-8">
      <h1 className="mb-2 text-2xl leading-none font-semibold text-gray-900">Available Operators</h1>
      <p className="mb-4 text-sm text-gray-700">Trucking and Rail Operators registered with your organization.</p>
      {loading ? (
        <div className="flex items-center justify-center h-64 text-gray-500">Loading operators…</div>
      ) : error ? (
        <div className="flex items-center justify-center h-64 text-red-600">{error}</div>
      ) : (
        <DataTable columns={operatorColumns} data={data} />
      )}
    </div>
  )
}





      