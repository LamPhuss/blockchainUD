// "Now" as the contracts see it: the latest block's timestamp, advanced by the time since it was read.
// The visitor's clock can be minutes off; deciding "open / closed" from it would show buttons that revert.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { usePublicClient } from 'wagmi';

export function useChainNow() {
  const client = usePublicClient();
  const { data } = useQuery({
    queryKey: ['reads', 'block-time'],
    queryFn: async () => ({ ts: Number((await client.getBlock()).timestamp), at: Date.now() }),
    enabled: !!client,
    refetchInterval: 15_000,
  });
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  if (!data) return Math.floor(Date.now() / 1000);
  return data.ts + Math.floor((Date.now() - data.at) / 1000);
}
