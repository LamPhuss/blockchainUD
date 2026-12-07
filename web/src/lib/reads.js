// Contract reads without Multicall3 (the local Hardhat chain has none): parallel readContract calls through
// react-query. After a transaction, refreshReads() reloads every read on the page.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePublicClient } from 'wagmi';
import { useCallback } from 'react';

/** calls: [{ address, abi, functionName, args }]. Returns { data: results[] | undefined, ... }. */
export function useReads(key, calls, { enabled = true, refetchInterval = 12_000 } = {}) {
  const client = usePublicClient();
  return useQuery({
    queryKey: ['reads', ...key],
    queryFn: () => Promise.all(calls.map((c) => client.readContract(c))),
    enabled: enabled && !!client && calls.length > 0,
    refetchInterval,
  });
}

const LOG_CHUNK = 5000n; // public BSC RPCs cap eth_getLogs ranges; read in slices

/** Contract events from req.fromBlock to the latest block, read in chunks. Errors surface as isError. */
export function useEvents(key, req, { enabled = true } = {}) {
  const client = usePublicClient();
  return useQuery({
    queryKey: ['reads', 'events', ...key],
    queryFn: async () => {
      const head = await client.getBlockNumber();
      const out = [];
      for (let from = BigInt(req.fromBlock ?? 0n); from <= head; from += LOG_CHUNK) {
        const to = from + LOG_CHUNK - 1n < head ? from + LOG_CHUNK - 1n : head;
        out.push(...(await client.getContractEvents({ ...req, fromBlock: from, toBlock: to })));
      }
      return out;
    },
    enabled: enabled && !!client,
    refetchInterval: 30_000,
  });
}

export function useRefresh() {
  const qc = useQueryClient();
  // everything: our reads, the server's project and proof, and wagmi's own (balances)
  return useCallback(() => qc.invalidateQueries(), [qc]);
}
