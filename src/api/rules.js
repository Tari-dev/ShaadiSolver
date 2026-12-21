import api from './client';

export async function listRules(eventId) {
  const { data } = await api.get(`/events/${eventId}/rules`);
  return data.rules;
}

export async function createRule(eventId, payload) {
  const { data } = await api.post(`/events/${eventId}/rules`, payload);
  return data;
}

export async function deleteRule(eventId, ruleId) {
  const { data } = await api.delete(`/events/${eventId}/rules/${ruleId}`);
  return data;
}
