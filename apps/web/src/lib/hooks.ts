import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import type { TrafficSource, Wallet } from './types';

export interface Reference { countries: Array<{ code: string; name: string; isRestricted: boolean }>; currencies: Array<{ code: string; name: string; minorUnit: number }> }

export const useWallet = () => useQuery({ queryKey: ['wallet', 'me'], queryFn: () => api<Wallet>('/wallets/me') });
export const useTrafficSources = () => useQuery({ queryKey: ['traffic-sources'], queryFn: () => api<TrafficSource[]>('/traffic-sources'), staleTime: 300_000 });
export const useReference = () => useQuery({ queryKey: ['reference'], queryFn: () => api<Reference>('/reference'), staleTime: 3_600_000 });
