import api from './client';

export async function listEvents() {
  const { data } = await api.get('/events');
  return data.events;
}

export async function getEvent(eventId) {
  const { data } = await api.get(`/events/${eventId}`);
  return data;
}

export async function createEvent(payload) {
  const { data } = await api.post('/events', payload);
  return data;
}
