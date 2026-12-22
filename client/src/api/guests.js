import api from './client';

export async function listGuests(eventId) {
  const { data } = await api.get(`/events/${eventId}/guests`);
  return data;
}

export async function createGuest(eventId, payload) {
  const { data } = await api.post(`/events/${eventId}/guests`, payload);
  return data;
}

export async function updateGuest(guestId, payload) {
  const { data } = await api.patch(`/guests/${guestId}`, payload);
  return data;
}

export async function deleteGuest(guestId) {
  const { data } = await api.delete(`/guests/${guestId}`);
  return data;
}

export async function seatGuest(guestId, tableId) {
  const { data } = await api.patch(`/guests/${guestId}/seat`, { tableId });
  return data;
}

export async function importGuests(eventId, csv) {
  const { data } = await api.post(`/events/${eventId}/guests/import`, csv, {
    headers: { 'Content-Type': 'text/csv' },
  });
  return data;
}

export async function recordRsvp(eventId, payload) {
  const { data } = await api.post(`/events/${eventId}/rsvp`, payload);
  return data;
}
