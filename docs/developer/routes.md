# Routing Architecture

This application uses **TanStack Router** (file-based routing) with **AWS Amplify** for authentication and **Redux** for global state. Routes are compiled into `./routeTree.gen`, which provides end-to-end TypeScript safety for route paths, params, and context.

## Route Hierarchy

| File | Route ID | Resolved URL | Responsibility |
| :--- | :--- | :--- | :--- |
| `main.tsx` | — | Entry point | Configures AWS Amplify (`amplify_outputs.json`), initializes `createRouter({ routeTree })`, registers global router types (`Register`), and mounts `<Provider store={store}>` and `<RouterProvider>`. |
| `__root.tsx` | Root | All URLs | Imports global CSS, mounts `<Toaster>` (`sonner`), defines the global `notFoundComponent` (404 fallback), and renders `<Outlet />`. Exports the `UserAttributes` interface. |
| `_authenticated.tsx` | `/_authenticated` | Pathless (no URL segment) | Enforces authentication via `beforeLoad` + `<Auth>`, synchronizes Amplify auth state with router context, provides `UserContext`, and renders the persistent app shell (`AppSidebar`, `UserHeader`, `<Outlet />`, `Selfhelp`). |
| `_authenticated/index.tsx` | `/_authenticated/` | `/` | Main dashboard view. Conditionally renders role-specific analytics and booking tables based on the user's Cognito `custom:role` attribute. |

---

## Request & Authentication Lifecycle

1. **Bootstrap (`main.tsx`)**: Amplify is configured and `RouterProvider` mounts the generated `routeTree`.
2. **Root Layout (`__root.tsx`)**: `RootComponent` renders global toast notifications and delegates to `<Outlet />`. Unmatched routes render `notFoundComponent` with a `<Link to="/">` reset.
3. **Pre-load Auth Check (`_authenticated.tsx`)**:
   - `beforeLoad` awaits `getAuthState()` and injects `{ auth }` into the route context.
4. **Auth Gate & Context Sync (`_authenticated.tsx`)**:
   - `AuthenticatedLayout` wraps `AuthenticatedShell` inside `<Auth>`.
   - `AuthenticatedShell` reads `user` from `useAuthenticator()` and `auth` from `Route.useRouteContext()`.
   - A `useEffect` watches for `user && !auth.isAuthenticated` and calls `router.invalidate()` so `beforeLoad` re-runs after sign-in.
   - While `!auth.isAuthenticated`, `AuthenticatedShell` returns `null` to prevent protected child routes from mounting.
5. **Shell & User Context (`_authenticated.tsx`)**:
   - Once authenticated, `fetchUserAttributes()` populates `UserHeader` (`fullName`, `role`) and passes raw attributes into `UserContext.Provider`.
   - Child routes render inside `<Outlet />`.

---

## Role-Based View Resolution (`/`)

`_authenticated/index.tsx` serves all authenticated personas at `/` by branching on `userAttributes.role` (`custom:role`):

- **Unloaded (`!userAttributes.role`)**: Renders a minimal `Welcome` heading.
- **`Vessel Agent`**: `BerthRequestComponent` + `VesselAgentBerthRequestsTable`.
- **`Terminal Operator`**: `TerminalAnalyticsDashboard` + 4 tabs (`Requested` via `ReservationReviewQueue`, `Modification Requested`, `Ongoing`, `Completed`).
- **`Trucking Operator` | `Rail Operator` | `Third Party Logistics Provider`**: `TransOpAnalyticsDashboard` + 3 tabs (`Upcoming`, `Ongoing`, `Completed`).
- **`Beneficiary Cargo Owner`**: `BcoAnalyticsDashboard` + 3 tabs (`Upcoming`, `Ongoing`, `Completed`).

---

## Adding New Routes

- **Protected Route (with auth & app shell)**: Add a file under `routes/_authenticated/` (e.g., `routes/_authenticated/reports.tsx`) with `createFileRoute('/_authenticated/reports')`. Because `_authenticated` is pathless, the URL resolves to `/reports` and automatically inherits `beforeLoad` auth context, `UserContext`, and the app shell.
- **Public Route (no auth or app shell)**: Add a file directly under `routes/` outside `_authenticated/` (e.g., `routes/about.tsx`). It inherits only `__root.tsx`.
- **Type Regeneration**: Run the TanStack Router Vite/build plugin after creating or renaming route files to update `./routeTree.gen`.
