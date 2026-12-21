import api from './client';

export async function listTables(eventId) {
  const { data } = await api.get(`/events/${eventId}/tables`);
  return data.tables;
}

export async function createTable(eventId, payload) {
  const { data } = await api.post(`/events/${eventId}/tables`, payload);
  return data;
}

export async function updateTable(tableId, payload) {
  const { data } = await api.patch(`/tables/${tableId}`, payload);
  return data;
}

export async function deleteTable(tableId) {
  const { data } = await api.delete(`/tables/${tableId}`);
  return data;
}
