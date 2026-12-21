import { useQuery } from '@tanstack/react-query';
import { getEvent } from '../api/events';

export function useEvent(eventId) {
  return useQuery({
    queryKey: ['event', eventId],
    queryFn: () => getEvent(eventId),
    enabled: Boolean(eventId),
  });
}
