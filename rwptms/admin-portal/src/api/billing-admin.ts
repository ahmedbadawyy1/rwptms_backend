import { api } from './client';

export async function listCoupons(page = 1) {
  const { data } = await api.get(`/platform/coupons?page=${page}`);
  return data.data;
}

export async function createCoupon(body: Record<string, unknown>) {
  const { data } = await api.post('/platform/coupons', body);
  return data.data;
}

export async function getCoupon(id: string) {
  const { data } = await api.get(`/platform/coupons/${id}`);
  return data.data;
}

export async function updateCoupon(id: string, body: Record<string, unknown>) {
  const { data } = await api.patch(`/platform/coupons/${id}`, body);
  return data.data;
}

export async function listCouponOrgs(id: string, page = 1, limit = 50) {
  const { data } = await api.get(`/platform/coupons/${id}/orgs?page=${page}&limit=${limit}`);
  return data.data;
}

export async function listPlanSubscribers(planId: string, page = 1, limit = 50, status?: string) {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) params.set('status', status);
  const { data } = await api.get(`/platform/plans/${planId}/subscribers?${params}`);
  return data.data;
}

export async function listSupportTickets(status?: string) {
  const q = status ? `?status=${status}` : '';
  const { data } = await api.get(`/platform/support/tickets${q}`);
  return data.data;
}

export async function getAnalytics() {
  const { data } = await api.get('/platform/analytics');
  return data.data;
}
