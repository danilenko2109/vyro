import { createBrowserRouter, Link, type RouteObject } from 'react-router';
import { Button, EmptyState } from '@/components/ui';

const lazy = (load: () => Promise<{ default: React.ComponentType }>) => async () => ({ Component: (await load()).default });
const named = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) => async () => ({ Component: (await load())[name] });

function NotFound() {
  return <div className="grid min-h-dvh place-items-center"><EmptyState title="Page not found" description="The page you are looking for does not exist." action={<Button asChild><Link to="/app">Go to dashboard</Link></Button>} /></div>;
}

const routes: RouteObject[] = [
  {
    lazy: lazy(() => import('./routes/public/PublicLayout')),
    children: [
      { path: '/', lazy: lazy(() => import('./routes/public/HomePage')) },
      { path: '/features', lazy: lazy(() => import('./routes/public/FeaturesPage')) },
      { path: '/how-it-works', lazy: lazy(() => import('./routes/public/HowItWorksPage')) },
      { path: '/networks', lazy: lazy(() => import('./routes/public/NetworksPage')) },
      { path: '/legal/privacy', lazy: named(() => import('./routes/public/LegalPages'), 'PrivacyPage') },
      { path: '/legal/terms', lazy: named(() => import('./routes/public/LegalPages'), 'TermsPage') },
      { path: '/legal/cookies', lazy: named(() => import('./routes/public/LegalPages'), 'CookiesPage') },
    ],
  },
  { path: '/login', lazy: lazy(() => import('./routes/auth/LoginPage')) },
  { path: '/register', lazy: lazy(() => import('./routes/auth/RegisterPage')) },
  { path: '/verify-email', lazy: named(() => import('./routes/auth/TokenPages'), 'VerifyEmailPage') },
  { path: '/forgot-password', lazy: named(() => import('./routes/auth/TokenPages'), 'ForgotPasswordPage') },
  { path: '/reset-password', lazy: named(() => import('./routes/auth/TokenPages'), 'ResetPasswordPage') },
  {
    path: '/app',
    lazy: lazy(() => import('./routes/app/AppLayout')),
    children: [
      { index: true, lazy: lazy(() => import('./routes/app/DashboardPage')) },
      { path: 'offers', lazy: lazy(() => import('./routes/app/OffersPage')) },
      { path: 'offers/:id', lazy: lazy(() => import('./routes/app/OfferDetailPage')) },
      { path: 'campaigns', lazy: lazy(() => import('./routes/app/CampaignsPage')) },
      { path: 'campaigns/:id', lazy: lazy(() => import('./routes/app/CampaignDetailPage')) },
      { path: 'campaigns/:id/setup', lazy: lazy(() => import('./routes/app/CampaignSetupPage')) },
      { path: 'creatives', lazy: lazy(() => import('./routes/app/CreativesPage')) },
      { path: 'reports', lazy: lazy(() => import('./routes/app/ReportsPage')) },
      { path: 'conversions', lazy: lazy(() => import('./routes/app/ConversionsPage')) },
      { path: 'finance', lazy: lazy(() => import('./routes/app/FinancePage')) },
      { path: 'settings', lazy: lazy(() => import('./routes/app/SettingsPage')) },
      { path: 'notifications', lazy: lazy(() => import('./routes/app/NotificationsPage')) },
      { path: 'support', lazy: lazy(() => import('./routes/app/SupportPage')) },
      { path: 'support/:id', lazy: lazy(() => import('./routes/app/SupportTicketPage')) },
    ],
  },
];

// Internal design-system reference. Only included in development builds.
if (import.meta.env.DEV) {
  routes.push({ path: '/design', lazy: lazy(() => import('./routes/design/DesignSystemPage')) });
}
routes.push({ path: '*', Component: NotFound });

export const router = createBrowserRouter(routes);
