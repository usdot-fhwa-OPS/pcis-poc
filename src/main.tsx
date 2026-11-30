import ReactDOM from 'react-dom/client'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { StrictMode } from 'react'

// Import the generated route tree
import { routeTree } from './routeTree.gen'

import './index.css'

import { Amplify } from 'aws-amplify';
import { Authenticator } from '@aws-amplify/ui-react';
import outputs from '../amplify_outputs.json';
import { Provider } from 'react-redux'
import { store } from './store.tsx'

Amplify.configure(outputs);


// Create a new router instance
const router = createRouter({ routeTree })

// Register the router instance for type safety
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
const rootElement = document.getElementById('root')!
if (!rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement)
  root.render(
    <StrictMode>
       <Provider store={store}>
        <Authenticator.Provider>
          <RouterProvider router={router} />
        </Authenticator.Provider>
       </Provider>
    </StrictMode>,
  )
}
