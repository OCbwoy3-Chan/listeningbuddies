import { useQuery, type QueryFunctionContext, type QueryKey } from '@tanstack/react-query';
import { useMemo } from 'react';
import { createMMKV, type MMKV } from 'react-native-mmkv';

const staleTime = 60_000;
let storage: MMKV | undefined;

function getStorage() {
  return storage ??= createMMKV({ id: 'listeningbuddies.teal-stats' });
}

type CachedStats<T> = { data: T; updatedAt: number };

function readStats<T>(key: string): CachedStats<T> | undefined {
  try {
    const raw = getStorage().getString(key);
    if (!raw) return;
    const saved: CachedStats<T> = JSON.parse(raw);
    if (saved?.data && Number.isFinite(saved.updatedAt)) return saved;
  } catch { /* Storage is optional when unavailable. */ }
}

export function useCachedTealStats<T extends { stale?: boolean }>({ queryKey, queryFn, enabled = true, retry }: {
  queryKey: QueryKey;
  queryFn: (context: QueryFunctionContext) => Promise<T>;
  enabled?: boolean;
  retry?: boolean;
}) {
  const key = JSON.stringify(queryKey);
  const cached = useMemo(() => readStats<T>(key), [key]);
  return useQuery({
    queryKey,
    queryFn: async context => {
      const data = await queryFn(context);
      if (!context.signal.aborted) {
        try {
          getStorage().set(key, JSON.stringify({ data, updatedAt: Date.now() }));
        } catch { /* Keep network results usable even if storage fails. */ }
      }
      return data;
    },
    initialData: cached?.data,
    initialDataUpdatedAt: cached?.updatedAt,
    enabled,
    retry,
    staleTime: query => query.state.data?.stale ? 0 : staleTime,
  });
}

export type TealStatsStatus = {
  data?: { stale?: boolean };
  isStale: boolean;
  isError: boolean;
  isFetching: boolean;
  refetch: () => Promise<unknown>;
};

export function needsStatsRefresh(stats: TealStatsStatus) {
  return !!stats.data && (stats.isStale || stats.isError || !!stats.data.stale);
}
