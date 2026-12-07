// Server data through react-query: lists, a project page, the wallet's whitelist proof.
import { useQuery } from '@tanstack/react-query';
import { api } from './api.js';

export function useProjects({ kind = null, q = '', page = 1, mine = false } = {}) {
  const qs = new URLSearchParams({ ...(kind ? { kind } : {}), ...(q ? { q } : {}), page: String(page), ...(mine ? { mine: '1' } : {}) });
  return useQuery({ queryKey: ['projects', kind, q, page, mine], queryFn: () => api(`/projects?${qs}`) });
}

export function useProject(address) {
  return useQuery({
    queryKey: ['project', address],
    queryFn: () => api(`/projects/${address}`),
    refetchInterval: 15_000,
    // a project created a moment ago appears once the indexer reads its block: keep asking for ~30 s
    retry: (n, e) => (e?.code === 'not_found' ? n < 15 : n < 1),
    retryDelay: 2000,
  });
}

export function useProof(address, wallet) {
  return useQuery({
    queryKey: ['proof', address, wallet],
    queryFn: () => api(`/projects/${address}/proof/${wallet}`),
    enabled: !!wallet,
    refetchInterval: 30_000,
  });
}

/** A wallet's tokens in a collection, and the collection's live listings (both from the server index). */
export function useOwnedNfts(address, owner) {
  return useQuery({ queryKey: ['nfts', address, owner], queryFn: () => api(`/projects/${address}/nfts?owner=${owner}`), enabled: !!owner, refetchInterval: 8000 });
}
export function useListings(address) {
  return useQuery({ queryKey: ['listings', address], queryFn: () => api(`/projects/${address}/listings`), refetchInterval: 8000 });
}
