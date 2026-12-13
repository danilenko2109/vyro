import { createBrowserRouter, type RouteObject } from 'react-router';

const routes: RouteObject[] = [];

// Internal design-system reference. Only included in development builds.
if (import.meta.env.DEV) {
  routes.push({ path: '/design', lazy: async () => ({ Component: (await import('./routes/design/DesignSystemPage')).default }) });
}

export const router = createBrowserRouter(routes);
