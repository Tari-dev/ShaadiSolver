import axios from 'axios';

const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
});

export function getErrorMessage(error) {
  const apiError = error?.response?.data?.error;
  if (apiError?.message) return apiError.message;
  if (error?.code === 'ERR_NETWORK') {
    return 'Could not reach the server. Check that the API is running and try again.';
  }
  if (error?.message) return error.message;
  return 'Something went wrong. Please try again.';
}

export function getErrorDetails(error) {
  return error?.response?.data?.error?.details ?? null;
}

export default api;
