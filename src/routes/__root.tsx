import { createRootRoute, Link, Outlet } from '@tanstack/react-router'
import { Toaster } from 'sonner'
import '../App.css'
import '../index.css'

export interface UserAttributes {
  given_name?: string
  family_name?: string
  email?: string
  'custom:role'?: string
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
  return (
    <>
      <Toaster position="top-center" richColors={true} expand={true} />
      <Outlet />
    </>
  )
}