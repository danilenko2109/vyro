import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { axe } from 'vitest-axe';
import PublicLayout from './PublicLayout';
import HomePage from './HomePage';
import NetworksPage from './NetworksPage';
import { CookiesPage } from './LegalPages';
import { useAuth } from '@/lib/auth';

function at(path: string, el: React.ReactNode) {
  return render(<MemoryRouter initialEntries={[path]}><Routes><Route element={<PublicLayout />}><Route path={path} element={el} /></Route></Routes></MemoryRouter>);
}

describe('public site', () => {
  it('home: spec headline and calls to action, no accessibility violations', async () => {
    useAuth.setState({ status: 'anonymous', me: null });
    const { container } = at('/', <HomePage />);
    expect(screen.getByRole('heading', { level: 1, name: 'Take Control of Your Traffic.' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Get Started' })).toHaveAttribute('href', '/register');
    expect(screen.getByRole('link', { name: 'Explore the Platform' })).toHaveAttribute('href', '/features');
    expect((await axe(container)).violations).toEqual([]);
  });

  it('signed-in visitors are sent to the app instead of registration', () => {
    useAuth.setState({ status: 'authenticated' });
    at('/', <HomePage />);
    expect(screen.getAllByRole('link', { name: 'Open app' })[0]).toHaveAttribute('href', '/app');
  });

  it('networks page lists only built integrations, and the cookie policy matches the one cookie we set', async () => {
    useAuth.setState({ status: 'anonymous', me: null });
    at('/networks', <NetworksPage />);
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByText('Available')).toBeInTheDocument();
  });

  it('cookie policy names the refresh cookie', () => {
    useAuth.setState({ status: 'anonymous', me: null });
    at('/legal/cookies', <CookiesPage />);
    expect(screen.getByText('vyra_rt')).toBeInTheDocument();
    expect(screen.getByText('Draft pending legal review')).toBeInTheDocument();
  });
});
