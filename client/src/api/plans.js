import api from './client';

export async function getPlan(eventId) {
  const { data } = await api.get(`/events/${eventId}/plan`);
  return data;
}

export async function solveEvent(eventId, payload = {}) {
  const { data } = await api.post(`/events/${eventId}/solve`, payload);
  return data;
}
