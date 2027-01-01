import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { mergeSongs } from './recordings';
import { useConnection } from './connection-provider';
import { getSongs, pageSize } from './navidrome';

export function useSongs() {
  const { connection } = useConnection();
  const query = useInfiniteQuery({
    queryKey: ['navidrome', connection?.salt, 'songs'],
    queryFn: ({ pageParam, signal }) => getSongs(connection!, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (lastPage, _pages, offset) => lastPage.more ? offset + pageSize : undefined,
    enabled: !!connection,
    staleTime: 30_000,
    structuralSharing: false,
    retry: false,
  });

  const items = useMemo(() => {
    return mergeSongs(query.data?.pages.flat() ?? []);
  }, [query.data]);

  return { query, items };
}
