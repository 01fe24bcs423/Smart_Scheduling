// The Vite proxy keeps API calls on the frontend origin during development,
// so Flask's session cookie is sent and received as a normal same-origin cookie.
const API_BASE = (import.meta.env?.VITE_API_BASE_URL || '').replace(/\/$/, '');
let expectedIdentity = null;

export function setExpectedIdentity(role, username) {
  expectedIdentity = role && username ? { role, username: String(username).toLowerCase() } : null;
}

export async function apiRequest(path, options = {}) {
  const { responseType, ...fetchOptions } = options;
  const headers = new Headers(options.headers || {});
  headers.set('Accept', 'application/json');
  if (options.body != null && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...fetchOptions,
    headers,
    // Flask stores the signed login session in this cookie. Explicitly include
    // it for configurable cross-origin deployments as well as same-origin use.
    credentials: 'include',
  });
  const body = response.status === 204 ? null
    : responseType === 'blob' && response.ok ? await response.blob()
      : await response.json().catch(() => null);
  if (!['/login', '/api/session'].includes(path) && expectedIdentity) {
    const responseRole = response.headers.get('X-Campusflow-Role');
    const responseUsername = response.headers.get('X-Campusflow-Username');
    if (responseRole && responseUsername
        && (responseRole !== expectedIdentity.role || responseUsername.toLowerCase() !== expectedIdentity.username)) {
      const error = new Error('The signed-in account changed in another tab. Sign in again here, or use separate browser profiles for simultaneous accounts.');
      error.status = 401;
      error.code = 'SESSION_CHANGED';
      error.body = { error: error.message };
      throw error;
    }
  }
  if (!response.ok) {
    const validationErrors = body?.errors && Object.entries(body.errors)
      .map(([field, message]) => `${field}: ${message}`).join('; ');
    const error = new Error(body?.message || body?.error || body?.reason || validationErrors || `Request failed (${response.status})`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  if (responseType === 'blob') {
    const disposition = response.headers.get('Content-Disposition') || '';
    const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || 'campusflow-timetable.xlsx';
    return { blob: body, filename };
  }
  return body;
}

const post = (path, data) => apiRequest(path, {
  method: 'POST',
  body: JSON.stringify(data),
});

// Paths and payload names match the Flask routes in e1-web/app.py.
export const api = {
  session: () => apiRequest('/api/session'),
  login: (credentials) => post('/login', credentials),
  registerStudent: (details) => post('/register', details),
  logout: () => post('/api/logout', {}),
  createRequest: (event) => post('/api/requests', event),
  checkConflicts: (requestId) => post('/api/check', { requestId }),
  alternatives: (requestId) => post('/api/alternatives', { requestId }),
  confirm: (requestId, choice) => post('/api/confirm', {
    request_id: requestId,
    ...(choice ? { choice } : {}),
  }),
  cancel: (bookingId) => post('/api/cancel', { booking_id: bookingId }),
  editBooking: (bookingId, details) => post(`/api/bookings/${encodeURIComponent(bookingId)}/edit`, details),
  editMyBooking: (bookingId, details) => post(`/api/my-bookings/${encodeURIComponent(bookingId)}/edit`, details),
  cancelMyBooking: (bookingId) => post(`/api/my-bookings/${encodeURIComponent(bookingId)}/cancel`, {}),
  resources: () => apiRequest('/api/resources'),
  adminResources: () => apiRequest('/api/admin/resources'),
  updateResource: (resourceId, details) => apiRequest(`/api/resources/${encodeURIComponent(resourceId)}`, {
    method: 'PUT', body: JSON.stringify(details),
  }),
  equipment: ({ date, start, end } = {}) => {
    const query = new URLSearchParams();
    if (date) query.set('date', date);
    if (start) query.set('start', start);
    if (end) query.set('end', end);
    return apiRequest(`/api/equipment${query.size ? `?${query}` : ''}`);
  },
  adminEquipment: ({ date, start, end } = {}) => {
    const query = new URLSearchParams();
    if (date) query.set('date', date);
    if (start) query.set('start', start);
    if (end) query.set('end', end);
    return apiRequest(`/api/admin/equipment${query.size ? `?${query}` : ''}`);
  },
  addEquipment: (details) => post('/api/equipment', details),
  updateEquipment: (equipmentId, details) => apiRequest(`/api/equipment/${encodeURIComponent(equipmentId)}`, {
    method: 'PUT', body: JSON.stringify(details),
  }),
  equipmentRequests: () => apiRequest('/api/equipment-requests'),
  createEquipmentRequest: (details) => post('/api/equipment-requests', details),
  approveEquipmentRequest: (requestId) => post(`/api/equipment-requests/${encodeURIComponent(requestId)}/approve`, {}),
  rejectEquipmentRequest: (requestId, reason) => post(`/api/equipment-requests/${encodeURIComponent(requestId)}/reject`, { reason }),
  completeEquipmentRequest: (requestId) => post(`/api/equipment-requests/${encodeURIComponent(requestId)}/complete`, {}),
  cancelEquipmentRequest: (requestId) => post(`/api/equipment-requests/${encodeURIComponent(requestId)}/cancel`, {}),
  resourceAvailability: (resourceId, { date, start, end }) => {
    const query = new URLSearchParams({ date, start, end });
    return apiRequest(`/api/resources/${encodeURIComponent(resourceId)}/availability?${query}`);
  },
  conflicts: () => apiRequest('/api/conflicts'),
  resolveConflict: (conflictId, resolution) => post(`/api/conflicts/${encodeURIComponent(conflictId)}/resolve`, resolution),
  schedulingAnalytics: ({ start_date: startDate, end_date: endDate }) => {
    const query = new URLSearchParams({ start_date: startDate, end_date: endDate });
    return apiRequest(`/api/analytics/scheduling?${query}`);
  },
  bookingHistory: (filters = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
    return apiRequest(`/api/booking-history${query.size ? `?${query}` : ''}`);
  },
  timetableExport: ({ start_date: startDate, end_date: endDate, format = 'json' }) => {
    const query = new URLSearchParams({ start_date: startDate, end_date: endDate, format });
    return apiRequest(`/api/timetable/export?${query}`, format === 'xlsx' ? { responseType: 'blob' } : {});
  },
  organizerManagement: () => apiRequest('/api/organizer-management'),
  activityHeartbeat: () => post('/api/activity/heartbeat', {}),
  addResource: (resource) => post('/api/resources', resource),
  registrations: () => apiRequest('/api/registrations'),
  approveRegistration: (userId) => post(`/api/registrations/${encodeURIComponent(userId)}/approve`, {}),
  rejectRegistration: (userId) => post(`/api/registrations/${encodeURIComponent(userId)}/reject`, {}),
  schedule: ({ date, resource_id: resourceId } = {}) => {
    const query = new URLSearchParams();
    if (date) query.set('date', date);
    if (resourceId) query.set('resource_id', resourceId);
    const suffix = query.size ? `?${query}` : '';
    return apiRequest(`/api/schedule${suffix}`);
  },
  myBookings: () => apiRequest('/api/my-bookings'),
};

export const apiConfigured = true;
