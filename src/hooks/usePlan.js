import { useQuery } from '@tanstack/react-query';
import { getPlan } from '../api/plans';

export function usePlan(eventId) {
  return useQuery({
    queryKey: ['plan', eventId],
    queryFn: () => getPlan(eventId),
    enabled: Boolean(eventId),
  });
}
