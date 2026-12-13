import { create } from 'zustand';
import { api, refreshSession, session } from './api';
import type { Me, Scope } from './types';

interface AuthState {
  status: 'loading' | 'anonymous' | 'authenticated';
  me: Me | null;
  bootstrap: () => Promise<void>;
  signedIn: (accessToken: string) => Promise<void>;
  reloadMe: () => Promise<void>;
  signOut: () => Promise<void>;
}

export const useAuth = create<AuthState>((set, get) => ({
  status: 'loading',
  me: null,
  async bootstrap() {
    if (!(await refreshSession())) return set({ status: 'anonymous', me: null });
    try { set({ status: 'authenticated', me: await api<Me>('/me') }); } catch { set({ status: 'anonymous', me: null }); }
  },
  async signedIn(token) {
    session.set(token);
    set({ status: 'authenticated', me: await api<Me>('/me') });
  },
  async reloadMe() { set({ me: await api<Me>('/me') }); },
  async signOut() {
    await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
    session.set(null);
    set({ status: 'anonymous', me: null });
    void get;
  },
}));

session.onExpired(() => useAuth.setState({ status: 'anonymous', me: null }));

const RANK: Record<Scope, number> = { own: 1, assigned: 2, team: 3, org: 4, platform: 5 };
/** UI gating only (hides controls the server would refuse); never a security boundary. */
export function can(me: Me | null, permission: string, atLeast: Scope = 'own') {
  const s = me?.permissions[permission];
  return !!s && RANK[s] >= RANK[atLeast];
}
export const isStaff = (me: Me | null) => !!me && Object.keys(me.permissions).some((p) => p === 'campaigns.review' || p === 'users.read');
