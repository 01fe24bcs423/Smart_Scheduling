import { api, setExpectedIdentity } from './api.js';
import { canManageAllBooking, canManageMyBooking, canShowBookingActions, canViewMyBookings, visibleMyBookings } from './my-bookings.js';
import { canViewOrganizerManagement, filterOrganizers } from './organizer-management.js';
import { availabilityLabel, resourceFacilities, selectedResourceDetails } from './resource-details.js';
import { canViewEquipmentRequests, equipmentAvailabilityText, equipmentRequestStatusMessage } from './equipment-requests.js';
import { logoutAfterServerConfirmation, logoutFailureMessage } from './logout.js';
import { createHeartbeatController } from './session-heartbeat.js';
import { canViewSchedulingAnalytics, monthlyTrendBars } from './scheduling-analytics.js';
import { auditChangeRows, canViewBookingHistory } from './booking-history.js';
import { canViewConflictManagement, conflictCounts, filterConflicts } from './conflict-management.js';
import { canExportTimetable, timetablePrintDocument } from './timetable-export.js';

const $ = (selector, root = document) => root.querySelector(selector);
const appShell = $('#app-shell');
const loginScreen = $('#login-screen');
const content = $('#page-content');
const today = new Date();
const dateISO = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const monthStartISO = dateISO(new Date(today.getFullYear(), today.getMonth(), 1));
const monthEndISO = dateISO(new Date(today.getFullYear(), today.getMonth() + 1, 0));
const parseDate = (value) => new Date(`${String(value || '').slice(0, 10)}T00:00:00`);
const formatDate = (value, options = { month: 'short', day: 'numeric', year: 'numeric' }) => {
  const date = parseDate(value);
  return Number.isNaN(date.getTime()) ? String(value || '—') : new Intl.DateTimeFormat('en', options).format(date);
};
const esc = (value = '') => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const startOfWeek = (date) => {
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  result.setDate(result.getDate() - ((result.getDay() + 6) % 7));
  return result;
};
const addDays = (date, days) => { const result = new Date(date); result.setDate(result.getDate() + days); return result; };
const timeText = (value) => String(value || '').slice(0, 5);

const icons = {
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  room: '<path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6M9 9h.01M15 9h.01"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  bookings: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  settings: '<path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"/><path d="m19.4 15 .1.1a1.7 1.7 0 0 1-2.4 2.4l-.1-.1a1.7 1.7 0 0 0-2.9 1.2v.2a1.7 1.7 0 0 1-3.4 0v-.2a1.7 1.7 0 0 0-2.9-1.2l-.1.1a1.7 1.7 0 0 1-2.4-2.4l.1-.1a1.7 1.7 0 0 0-1.2-2.9H4a1.7 1.7 0 0 1 0-3.4h.2a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a1.7 1.7 0 0 1 2.4-2.4l.1.1a1.7 1.7 0 0 0 2.9-1.2V2a1.7 1.7 0 0 1 3.4 0v.2a1.7 1.7 0 0 0 2.9 1.2l.1-.1a1.7 1.7 0 0 1 2.4 2.4l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.2a1.7 1.7 0 0 1 0 3.4h-.2a1.7 1.7 0 0 0-1.2 2.9Z"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 8v6M23 11h-6"/>',
  inbox: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 13h5l2 3h4l2-3h5"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2"/>',
  logout: '<path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h6a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3h-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 8v6M23 11h-6"/>',
  spark: '<path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3ZM19 16l1 2.5 2.5 1-2.5 1L19 23l-1-2.5-2.5-1 2.5-1L19 16Z"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.8 2.7 17a2 2 0 0 0 1.7 3h15.2a2 2 0 0 0 1.7-3L13.7 3.8a2 2 0 0 0-3.4 0Z"/>',
};
const icon = (name, size = 18) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icons[name] || icons.calendar}</svg>`;
document.querySelectorAll('[data-icon]').forEach((element) => { element.innerHTML = icon(element.dataset.icon, 17); });

const state = {
  view: 'dashboard',
  authenticated: false,
  role: null,
  email: '',
  username: '',
  authGeneration: 0,
  loginRole: null,
  authMessage: '',
  registrationMessage: '',
  loading: false,
  bookingsLoaded: false,
  resourcesLoaded: false,
  bookings: [],
  myBookings: [],
  myBookingsLoading: false,
  myBookingsError: '',
  resources: [],
  conflicts: [],
  conflictsLoaded: false,
  conflictsError: '',
  conflictStatusFilter: 'Open',
  conflictResolvingId: null,
  error: '',
  scheduleRows: [],
  scheduleLoading: false,
  scheduleError: '',
  scheduleRequestId: 0,
  scheduleFilters: { date: '', resource_id: '' },
  bookingsSearch: '',
  bookingsStatus: '',
  editingBooking: null,
  editingBookingError: '',
  editingBookingSubmitting: false,
  availabilityDate: dateISO(today),
  availabilityBookings: [],
  availabilityLoading: false,
  weekStart: startOfWeek(today),
  calendarDate: dateISO(today),
  selectedCalendarDate: dateISO(today),
  calendarMode: 'week',
  timetableExportStartDate: monthStartISO,
  timetableExportEndDate: monthEndISO,
  timetableExportLoading: '',
  timetableExportError: '',
  timetableResource: '',
  bookingForm: {},
  resourceAvailability: null,
  resourceAvailabilityRequestId: 0,
  bookingError: '',
  bookingSubmitting: false,
  bookingResult: null,
  pendingRequestId: null,
  selectedAlternative: null,
  resourceError: '',
  resourceSubmitting: false,
  adminResources: [],
  adminEquipment: [],
  adminEquipmentRequests: [],
  adminEquipmentPeriod: {},
  resourceManagementLoading: false,
  resourceManagementError: '',
  editingResourceId: null,
  editingEquipmentId: null,
  equipmentFormError: '',
  equipmentFormSubmitting: false,
  organizerEquipment: [],
  organizerEquipmentRequests: [],
  organizerEquipmentLoading: false,
  organizerEquipmentError: '',
  equipmentRequestForm: {},
  equipmentRequestSubmitting: false,
  equipmentRequestMessage: '',
  registrations: [],
  registrationsLoading: false,
  registrationsError: '',
  organizerActivity: null,
  organizerActivityLoading: false,
  organizerActivityError: '',
  organizerSearch: '',
  organizerStatusFilter: '',
  analyticsData: null,
  analyticsLoading: false,
  analyticsError: '',
  analyticsStartDate: monthStartISO,
  analyticsEndDate: dateISO(today),
  bookingHistory: [],
  bookingHistoryLoading: false,
  bookingHistoryError: '',
  bookingHistoryRequestId: 0,
  bookingHistoryFilters: { event: '', organizer: '', action: '', start_date: '', end_date: '' },
  organizerSearch: '',
  organizerStatusFilter: '',
};

let organizerHeartbeatController = null;
let organizerHeartbeatResumeHandler = null;

$('#today-label').textContent = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' }).format(today);
$('#year').textContent = today.getFullYear();

function errorMessage(error) {
  if (error?.code === 'SESSION_CHANGED') return error.message;
  if (error?.status === 401) return error?.body?.error || 'Your session expired. Please sign in again.';
  if (error?.status === 403) return error?.body?.error || error?.message || 'Your account does not have permission to perform this action.';
  return error?.message || 'The scheduling service could not be reached.';
}

function authFailureMessage(error) {
  return error?.code === 'SESSION_CHANGED'
    ? error.message
    : 'Your session expired. Please sign in again.';
}

function setLoggedOut(message = '') {
  state.authGeneration += 1;
  setExpectedIdentity(null, null);
  state.scheduleRequestId += 1;
  state.scheduleRows = [];
  state.scheduleLoading = false;
  state.scheduleError = '';
  state.authenticated = false;
  state.role = null;
  state.email = '';
  state.username = '';
  state.loginRole = null;
  state.authMessage = message;
  state.loading = false;
  state.bookings = [];
  state.myBookings = [];
  state.myBookingsLoading = false;
  state.myBookingsError = '';
  stopOrganizerHeartbeat();
  state.resources = [];
  state.conflicts = [];
  state.conflictsLoaded = false;
  state.conflictsError = '';
  state.conflictResolvingId = null;
  state.bookingHistory = [];
  state.bookingHistoryLoading = false;
  state.bookingHistoryError = '';
  state.bookingHistoryRequestId += 1;
  state.bookingsLoaded = false;
  state.resourcesLoaded = false;
  state.error = '';
  if ($('#booking-dialog')?.open) $('#booking-dialog').close();
  render();
}

async function loadAll() {
  if (!state.authenticated) return;
  const authGeneration = state.authGeneration;
  state.loading = true;
  state.error = '';
  render();
  const conflictRequest = state.role === 'Admin' ? api.conflicts() : Promise.resolve([]);
  const results = await Promise.allSettled([api.resources(), api.schedule(), conflictRequest]);
  if (authGeneration !== state.authGeneration) return;
  const authFailure = results.find((result) => result.status === 'rejected' && result.reason?.status === 401);
  if (authFailure) {
    setLoggedOut(authFailureMessage(authFailure.reason));
    return;
  }
  const [resources, schedule, conflicts] = results;
  state.resourcesLoaded = resources.status === 'fulfilled';
  state.bookingsLoaded = schedule.status === 'fulfilled';
  if (state.resourcesLoaded) state.resources = resources.value;
  if (state.bookingsLoaded) state.bookings = schedule.value;
  state.conflictsLoaded = state.role !== 'Admin' || conflicts.status === 'fulfilled';
  state.conflicts = conflicts.status === 'fulfilled' ? conflicts.value : [];
  state.conflictsError = conflicts.status === 'rejected' ? errorMessage(conflicts.reason) : '';
  const errors = [];
  if (resources.status === 'rejected') errors.push(`Resources: ${errorMessage(resources.reason)}`);
  if (schedule.status === 'rejected') errors.push(`Schedule: ${errorMessage(schedule.reason)}`);
  state.error = errors.join(' · ');
  state.loading = false;
  render();
  if (state.view === 'availability') loadAvailability(state.availabilityDate);
  if (state.view === 'bookings') loadSchedule(state.scheduleFilters);
  if (state.view === 'my-bookings') loadMyBookings();
  if (state.view === 'resource-management' && state.role === 'Admin') loadAdminResourceData();
  if (state.view === 'equipment-requests' && state.role === 'Organizer') loadOrganizerEquipmentData();
  if (state.view === 'approvals') loadRegistrations();
  if (state.role === 'Admin' && state.view === 'organizer-management') loadOrganizerActivity();
  if (state.role === 'Admin' && state.view === 'scheduling-analytics') loadSchedulingAnalytics();
  if (state.role === 'Admin' && state.view === 'booking-history') loadBookingHistory();
}

async function loadConflictHistory() {
  if (!state.authenticated || state.role !== 'Admin') return;
  const authGeneration = state.authGeneration;
  state.conflictsLoaded = false;
  state.conflictsError = '';
  render();
  try {
    state.conflicts = await api.conflicts();
    if (authGeneration !== state.authGeneration) return;
    state.conflictsLoaded = true;
  } catch (error) {
    if (authGeneration !== state.authGeneration) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.conflictsError = errorMessage(error);
  } finally {
    if (authGeneration === state.authGeneration && state.authenticated
        && ['dashboard', 'conflict-management'].includes(state.view)) render();
  }
}

async function loadSchedule(filters = state.scheduleFilters) {
  if (!state.authenticated) return;
  const authGeneration = state.authGeneration;
  const requestId = ++state.scheduleRequestId;
  const requestedFilters = {
    date: filters.date || '',
    resource_id: filters.resource_id || '',
  };
  state.scheduleFilters = requestedFilters;
  state.scheduleRows = [];
  state.scheduleLoading = true;
  state.scheduleError = '';
  render();
  try {
    const rows = await api.schedule(requestedFilters);
    if (authGeneration !== state.authGeneration) return;
    if (requestId !== state.scheduleRequestId) return;
    state.scheduleRows = rows;
  } catch (error) {
    if (authGeneration !== state.authGeneration) return;
    if (requestId !== state.scheduleRequestId) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.scheduleError = errorMessage(error);
  } finally {
    if (requestId !== state.scheduleRequestId || authGeneration !== state.authGeneration) return;
    state.scheduleLoading = false;
    if (state.authenticated && state.view === 'bookings') render();
  }
}

async function loadMyBookings() {
  if (!state.authenticated || !canViewMyBookings(state.role)) return;
  const authGeneration = state.authGeneration;
  state.myBookingsLoading = true;
  state.myBookingsError = '';
  render();
  try {
    const rows = await api.myBookings();
    if (authGeneration !== state.authGeneration) return;
    state.myBookings = visibleMyBookings(state.role, rows);
  } catch (error) {
    if (authGeneration !== state.authGeneration) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.myBookingsError = errorMessage(error);
  } finally {
    if (authGeneration !== state.authGeneration) return;
    state.myBookingsLoading = false;
    if (state.authenticated && state.view === 'my-bookings') render();
  }
}

async function loadAvailability(date = state.availabilityDate) {
  if (!state.authenticated) return;
  const authGeneration = state.authGeneration;
  state.availabilityDate = date;
  state.availabilityBookings = [];
  state.availabilityLoading = true;
  state.scheduleError = '';
  render();
  try {
    state.availabilityBookings = await api.schedule({ date });
    if (authGeneration !== state.authGeneration) return;
  } catch (error) {
    if (authGeneration !== state.authGeneration) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.scheduleError = errorMessage(error);
  } finally {
    if (authGeneration !== state.authGeneration) return;
    state.availabilityLoading = false;
    if (state.authenticated && state.view === 'availability') render();
  }
}

function goTo(view) {
  if (view === 'create' && !['Organizer', 'Admin'].includes(state.role)) return;
  if (view === 'resource-management' && state.role !== 'Admin') return;
  if (view === 'equipment-requests' && state.role !== 'Organizer') return;
  if (view === 'approvals' && state.role !== 'Admin') return;
  if (view === 'organizer-management' && !canViewOrganizerManagement(state.role)) return;
  if (view === 'scheduling-analytics' && !canViewSchedulingAnalytics(state.role)) return;
  if (view === 'booking-history' && !canViewBookingHistory(state.role)) return;
  if (view === 'conflict-management' && !canViewConflictManagement(state.role)) return;
  if (view === 'my-bookings' && !canViewMyBookings(state.role)) return;
  state.view = view;
  history.replaceState(null, '', `#${view}`);
  $('#app-shell').classList.remove('sidebar-open');
  render();
  if (['dashboard', 'conflict-management'].includes(view) && state.role === 'Admin') loadConflictHistory();
  if (view === 'bookings') loadSchedule(state.scheduleFilters);
  if (view === 'my-bookings') loadMyBookings();
  if (view === 'availability') loadAvailability(state.availabilityDate);
  if (view === 'approvals') loadRegistrations();
  if (view === 'organizer-management') loadOrganizerActivity();
  if (view === 'scheduling-analytics') loadSchedulingAnalytics();
  if (view === 'booking-history') loadBookingHistory();
  if (view === 'resource-management') loadAdminResourceData();
  if (view === 'equipment-requests') loadOrganizerEquipmentData();
}

async function loadRegistrations() {
  if (state.role !== 'Admin') return;
  const authGeneration = state.authGeneration;
  state.registrationsLoading = true;
  state.registrationsError = '';
  render();
  try {
    state.registrations = await api.registrations();
    if (authGeneration !== state.authGeneration) return;
  } catch (error) {
    if (authGeneration !== state.authGeneration) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.registrationsError = errorMessage(error);
  } finally {
    if (authGeneration !== state.authGeneration) return;
    state.registrationsLoading = false;
    if (state.authenticated && state.view === 'approvals') render();
  }
}

async function loadOrganizerActivity() {
  if (!state.authenticated || state.role !== 'Admin') return;
  const authGeneration = state.authGeneration;
  state.organizerActivityLoading = true;
  state.organizerActivityError = '';
  render();
  try {
    state.organizerActivity = await api.organizerManagement();
    if (authGeneration !== state.authGeneration) return;
  } catch (error) {
    if (authGeneration !== state.authGeneration) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.organizerActivityError = errorMessage(error);
  } finally {
    if (authGeneration !== state.authGeneration) return;
    state.organizerActivityLoading = false;
    if (state.authenticated && state.view === 'organizer-management') render();
  }
}

async function loadSchedulingAnalytics(startDate = state.analyticsStartDate, endDate = state.analyticsEndDate) {
  if (!state.authenticated || !canViewSchedulingAnalytics(state.role)) return;
  state.analyticsStartDate = startDate;
  state.analyticsEndDate = endDate;
  const authGeneration = state.authGeneration;
  state.analyticsLoading = true;
  state.analyticsError = '';
  render();
  try {
    state.analyticsData = await api.schedulingAnalytics({ start_date: startDate, end_date: endDate });
    if (authGeneration !== state.authGeneration) return;
  } catch (error) {
    if (authGeneration !== state.authGeneration) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.analyticsError = errorMessage(error);
  } finally {
    if (authGeneration !== state.authGeneration) return;
    state.analyticsLoading = false;
    if (state.authenticated && state.view === 'scheduling-analytics') render();
  }
}

async function loadBookingHistory(filters = state.bookingHistoryFilters) {
  if (!state.authenticated || !canViewBookingHistory(state.role)) return;
  state.bookingHistoryFilters = { ...state.bookingHistoryFilters, ...filters };
  const authGeneration = state.authGeneration;
  const requestId = ++state.bookingHistoryRequestId;
  state.bookingHistoryLoading = true;
  state.bookingHistoryError = '';
  render();
  try {
    const rows = await api.bookingHistory(state.bookingHistoryFilters);
    if (authGeneration !== state.authGeneration || requestId !== state.bookingHistoryRequestId) return;
    state.bookingHistory = rows;
  } catch (error) {
    if (authGeneration !== state.authGeneration || requestId !== state.bookingHistoryRequestId) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.bookingHistoryError = errorMessage(error);
  } finally {
    if (authGeneration !== state.authGeneration || requestId !== state.bookingHistoryRequestId) return;
    state.bookingHistoryLoading = false;
    if (state.authenticated && state.view === 'booking-history') render();
  }
}

async function loadAdminResourceData() {
  if (!state.authenticated || state.role !== 'Admin') return;
  const authGeneration = state.authGeneration;
  state.resourceManagementLoading = true;
  state.resourceManagementError = '';
  render();
  try {
    const [resources, equipment, requests] = await Promise.all([
      api.adminResources(), api.adminEquipment(state.adminEquipmentPeriod), api.equipmentRequests(),
    ]);
    if (authGeneration !== state.authGeneration) return;
    state.adminResources = resources;
    state.adminEquipment = equipment;
    state.adminEquipmentRequests = requests;
  } catch (error) {
    if (authGeneration !== state.authGeneration) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.resourceManagementError = errorMessage(error);
  } finally {
    if (authGeneration !== state.authGeneration) return;
    state.resourceManagementLoading = false;
    if (state.authenticated && state.view === 'resource-management') render();
  }
}

async function loadOrganizerEquipmentData() {
  if (!state.authenticated || state.role !== 'Organizer') return;
  const authGeneration = state.authGeneration;
  const form = state.equipmentRequestForm;
  const interval = form.date && form.start && form.end
    ? { date: form.date, start: form.start, end: form.end } : {};
  state.organizerEquipmentLoading = true;
  state.organizerEquipmentError = '';
  render();
  try {
    const [equipment, requests] = await Promise.all([
      api.equipment(interval), api.equipmentRequests(),
    ]);
    if (authGeneration !== state.authGeneration) return;
    state.organizerEquipment = equipment;
    state.organizerEquipmentRequests = requests;
  } catch (error) {
    if (authGeneration !== state.authGeneration) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.organizerEquipmentError = errorMessage(error);
  } finally {
    if (authGeneration !== state.authGeneration) return;
    state.organizerEquipmentLoading = false;
    if (state.authenticated && state.view === 'equipment-requests') render();
  }
}

function startOrganizerHeartbeat() {
  stopOrganizerHeartbeat();
  if (state.role !== 'Organizer') return;
  const generation = state.authGeneration;
  const username = state.username;
  const controller = createHeartbeatController({
    heartbeat: () => api.activityHeartbeat(),
    isCurrent: () => state.authenticated && state.authGeneration === generation
      && state.role === 'Organizer' && state.username === username,
    onExpired: (error) => setLoggedOut(authFailureMessage(error)),
    intervalMs: 60_000,
  });
  organizerHeartbeatController = controller;
  organizerHeartbeatResumeHandler = () => {
    if (document.visibilityState === 'visible') void controller.resume();
  };
  document.addEventListener('visibilitychange', organizerHeartbeatResumeHandler);
  window.addEventListener('pageshow', organizerHeartbeatResumeHandler);
  window.addEventListener('focus', organizerHeartbeatResumeHandler);
  void controller.start();
}

function stopOrganizerHeartbeat() {
  organizerHeartbeatController?.stop();
  organizerHeartbeatController = null;
  if (organizerHeartbeatResumeHandler) {
    document.removeEventListener('visibilitychange', organizerHeartbeatResumeHandler);
    window.removeEventListener('pageshow', organizerHeartbeatResumeHandler);
    window.removeEventListener('focus', organizerHeartbeatResumeHandler);
  }
  organizerHeartbeatResumeHandler = null;
}

function showToast(message, kind = 'info') {
  const toast = document.createElement('div');
  toast.className = `toast toast-${kind}`;
  toast.setAttribute('role', 'status');
  toast.innerHTML = `${icon(kind === 'success' ? 'check' : kind === 'warning' ? 'alert' : 'spark', 17)}<span>${esc(message)}</span>`;
  $('#toast-region').append(toast);
  window.setTimeout(() => toast.remove(), 4800);
}

function emptyState(symbol, title, message, action = '') {
  return `<div class="empty-state"><span class="empty-state-icon">${icon(symbol, 22)}</span><h3>${title}</h3><p>${message}</p>${action}</div>`;
}

function pageTitle(eyebrow, title, description, action = '') {
  return `<div class="page-heading"><div><p class="eyebrow">${eyebrow}</p><h1>${title}</h1><p class="page-description">${description}</p></div>${action}</div>`;
}

function notice() {
  if (!state.error) return '';
  return `<div class="notice notice-error" role="alert"><span class="notice-icon">${icon('alert', 18)}</span><div><strong>Some data could not be loaded</strong><p>${esc(state.error)}</p></div><button class="button button-small button-quiet" data-action="refresh">Retry</button></div>`;
}

function bookingDateSort(a, b) {
  return `${a.date}T${a.start}`.localeCompare(`${b.date}T${b.start}`);
}

function isConfirmed(booking) {
  return String(booking.status || '').toLowerCase() === 'confirmed';
}

function statusPill(status) {
  const normalized = String(status || 'unknown').toLowerCase();
  const tone = ['confirmed', 'approved', 'completed'].includes(normalized) ? 'positive' : normalized === 'cancelled' || normalized === 'rejected' ? 'negative' : 'pending';
  return `<span class="status-pill status-${tone}"><i></i>${esc(status || 'Unknown')}</span>`;
}

function resourceName(resourceId) {
  const resource = state.resources.find((item) => item.resource_id === resourceId);
  return resource ? resource.name : resourceId;
}

function bookingCard(booking, compact = false) {
  return `<article class="booking-card ${compact ? 'booking-card-compact' : ''}"><div class="booking-card-date"><span>${esc(formatDate(booking.date, { weekday: 'short' }))}</span><strong>${esc(formatDate(booking.date, { day: 'numeric' }))}</strong></div><div class="booking-card-main"><div class="booking-card-title-row"><h3>${esc(booking.event)}</h3>${statusPill(booking.status)}</div><div class="booking-meta"><span>${icon('clock', 14)} ${esc(timeText(booking.start))}–${esc(timeText(booking.end))}</span><span>${icon('room', 14)} ${esc(resourceName(booking.resource_id))}</span></div></div>${compact ? '' : `<div class="booking-card-attendees">${icon('users', 15)} ${esc(booking.attendees)} <span>attendees</span></div>`}</article>`;
}

function summaryCard({ iconName, label, value, caption, tone = 'indigo', unavailable = false }) {
  return `<article class="summary-card ${unavailable ? 'summary-unavailable' : ''}"><span class="summary-icon tone-${tone}">${icon(iconName, 20)}</span><div class="summary-copy"><p>${label}</p><strong>${value}</strong><small>${caption}</small></div></article>`;
}

function dashboardWeekStart() {
  const currentStart = startOfWeek(today);
  const currentEnd = addDays(currentStart, 7);
  const hasThisWeek = state.bookings.some((booking) => {
    if (!isConfirmed(booking)) return false;
    const date = parseDate(booking.date);
    return date >= today && date >= currentStart && date < currentEnd;
  });
  if (hasThisWeek) return currentStart;
  const next = state.bookings.filter((booking) => isConfirmed(booking) && parseDate(booking.date) >= today).sort(bookingDateSort)[0];
  return next ? startOfWeek(parseDate(next.date)) : currentStart;
}

function dashboardWeekPreview() {
  const start = dashboardWeekStart();
  const end = addDays(start, 6);
  const weekBookings = state.bookings.filter((booking) => {
    if (!isConfirmed(booking)) return false;
    const date = parseDate(booking.date);
    return date >= start && date <= end;
  }).sort(bookingDateSort);
  const weekContent = !state.bookingsLoaded
    ? emptyState('calendar', 'Weekly schedule unavailable', 'The schedule could not be loaded.')
    : weekBookings.length
      ? weekBookings.map((booking) => `<article class="dashboard-week-event"><span class="dashboard-week-event-date">${esc(formatDate(booking.date, { weekday: 'short', month: 'short', day: 'numeric' }))}</span><strong>${esc(booking.event)}</strong><span>${icon('clock', 14)} ${esc(timeText(booking.start))}–${esc(timeText(booking.end))}</span><span>${icon('room', 14)} ${esc(resourceName(booking.resource_id))}</span></article>`).join('')
      : emptyState('calendar', 'No confirmed events this week', 'Confirmed bookings for this week will appear here.');
  return `<section class="surface dashboard-weekly-panel"><div class="section-heading"><div><p class="eyebrow">SCHEDULE OVERVIEW</p><h2>This week, ${esc(formatDate(dateISO(start), { month: 'long', day: 'numeric' }))} – ${esc(formatDate(dateISO(end), { month: 'long', day: 'numeric' }))}</h2></div><button class="text-button" data-action="open-week" data-week="${dateISO(start)}">Open timetable ${icon('arrow', 15)}</button></div><div class="week-preview-grid">${Array.from({ length: 7 }, (_, index) => {
    const date = addDays(start, index);
    const dayBookings = weekBookings.filter((booking) => booking.date === dateISO(date));
    const current = dateISO(date) === dateISO(today);
    return `<button class="week-preview-day ${current ? 'is-today' : ''} ${dayBookings.length ? 'has-bookings' : ''}" data-action="open-week" data-week="${dateISO(start)}" aria-label="Open timetable for ${esc(formatDate(dateISO(date), { weekday: 'long', month: 'long', day: 'numeric' }))}; ${dayBookings.length} confirmed bookings"><span>${esc(formatDate(dateISO(date), { weekday: 'short' }))}</span><strong>${date.getDate()}</strong><small>${dayBookings.length ? `${dayBookings.length} event${dayBookings.length === 1 ? '' : 's'}` : 'No events'}</small>${dayBookings.length ? `<i class="day-indicator"></i>` : ''}</button>`;
  }).join('')}</div><div class="dashboard-week-events">${weekContent}</div></section>`;
}

function dashboardConflictHistory() {
  const openCount = state.conflicts.filter((item) => item.resolution_status === 'Open').length;
  const content = state.conflictsError
    ? inlineError(state.conflictsError)
    : !state.conflictsLoaded
      ? loadingCards(2)
      : state.conflicts.length
        ? `<div class="dashboard-conflict-list">${state.conflicts.map((item) => {
          const reasons = Array.isArray(item.reasons) ? item.reasons : [];
          const resolved = item.resolution_status === 'Resolved';
          return `<article class="dashboard-conflict-row ${resolved ? 'is-resolved' : 'is-open'}"><div class="dashboard-conflict-event"><strong>${esc(item.event_name || 'Untitled event')}</strong><span>${esc(item.resource_name || item.resource_id)} <small>(${esc(item.resource_id)})</small></span></div><div class="dashboard-conflict-time"><span>${esc(formatDate(item.date, { month: 'short', day: 'numeric', year: 'numeric' }))}</span><strong>${esc(timeText(item.start))}&ndash;${esc(timeText(item.end))}</strong></div><div class="dashboard-conflict-reason"><span>Conflict reason</span><ul>${reasons.map((reason) => `<li><strong>${esc(reason.type || 'Conflict')}:</strong> ${esc(reason.detail || 'Details unavailable')}</li>`).join('')}</ul></div><div class="dashboard-conflict-resolution"><span class="status-pill status-${resolved ? 'positive' : 'pending'}"><i></i>${esc(item.resolution_status || 'Open')}</span>${item.resolution_action ? `<small>${esc(item.resolution_action)}</small>` : ''}${item.resolution_note ? `<small>${esc(item.resolution_note)}</small>` : ''}</div></article>`;
        }).join('')}</div>`
        : emptyState('check', 'No conflicts detected', 'Conflicts found by the scheduling checks will appear here.');
  return `<section class="surface dashboard-panel dashboard-conflict-panel"><div class="section-heading"><div><p class="eyebrow">SCHEDULING HISTORY</p><h2>Conflicts detected</h2></div><div class="dashboard-conflict-heading-actions"><span class="dashboard-conflict-count">${state.conflictsLoaded ? `${state.conflicts.length} recorded · ${openCount} open` : 'Loading history…'}</span><button class="text-button" data-action="manage-conflicts">Manage conflicts ${icon('arrow', 15)}</button></div></div>${content}</section>`;
}

function conflictManagementView() {
  if (!canViewConflictManagement(state.role)) {
    return `${pageTitle('ADMINISTRATION', 'Conflict management', 'This section is restricted to Admin accounts.')}${emptyState('alert', 'Admin access required', 'Sign in with an Admin account to review and resolve conflicts.')}`;
  }
  const counts = conflictCounts(state.conflicts);
  const filtered = filterConflicts(state.conflicts, state.conflictStatusFilter);
  const rows = filtered.map((item) => {
    const reasons = Array.isArray(item.reasons) ? item.reasons : [];
    const resolved = item.resolution_status === 'Resolved';
    const hasResolution = item.resolution_details || item.resolution_note || item.resolution_action;
    const resolution = hasResolution
      ? `<div class="conflict-resolution-history"><p class="eyebrow">${resolved ? 'CORRECTIVE ACTION RECORDED' : 'PREVIOUS RESOLUTION'}</p>${item.resolution_action ? `<strong>${esc(item.resolution_action)}</strong>` : ''}<p>${esc(item.resolution_details || item.resolution_note || 'No details recorded.')}</p><small>${item.resolved_by ? `Recorded by ${esc(item.resolved_by)}` : 'Legacy resolution record'} · ${esc(item.resolution_recorded_at || item.resolved_at || 'Timestamp unavailable')}</small></div>` : '';
    const resolving = state.conflictResolvingId === String(item.conflict_id);
    const form = resolved ? '' : `<form class="conflict-resolution-form" data-conflict-id="${esc(item.conflict_id)}"><p class="conflict-form-guidance">Record a corrective action that has already been completed. This form documents the action; it does not change bookings or room data.</p><label class="field-label">Corrective action taken<input name="action_taken" required minlength="8" maxlength="200" placeholder="e.g. Moved the event to an available room"></label><label class="field-label">Resolution details<textarea name="resolution_details" required minlength="20" maxlength="2000" rows="3" placeholder="Describe what was changed and how it addressed this conflict."></textarea></label><label class="conflict-attestation"><input type="checkbox" name="confirm_corrective_action" value="true" required><span>I confirm this corrective action has been completed and addresses the recorded conflict.</span></label><button class="button button-primary" type="submit" ${resolving ? 'disabled' : ''}>${resolving ? 'Saving resolution…' : 'Record resolution'}</button></form>`;
    return `<article class="conflict-management-card ${resolved ? 'is-resolved' : 'is-open'}"><div class="conflict-management-main"><div class="conflict-management-event"><div><p class="eyebrow">${esc(item.resource_name || item.resource_id)} · ${esc(item.resource_id)}</p><h2>${esc(item.event_name || 'Untitled event')}</h2></div><span class="status-pill status-${resolved ? 'positive' : 'pending'}"><i></i>${esc(item.resolution_status || 'Open')}</span></div><div class="conflict-management-facts"><span><small>Date</small><strong>${esc(formatDate(item.date, { month: 'short', day: 'numeric', year: 'numeric' }))}</strong></span><span><small>Time</small><strong>${esc(timeText(item.start))}–${esc(timeText(item.end))}</strong></span><span><small>Conflict type</small><strong>${reasons.map((reason) => esc(reason.type || 'Conflict')).join(', ') || 'Unspecified'}</strong></span></div><ul class="conflict-management-reasons">${reasons.map((reason) => `<li><strong>${esc(reason.type || 'Conflict')}:</strong> ${esc(reason.detail || 'Details unavailable')}</li>`).join('') || '<li>Conflict description unavailable.</li>'}</ul>${resolution}${form}</div></article>`;
  }).join('');
  const body = !state.conflictsLoaded && !state.conflictsError
    ? loadingCards(3)
    : state.conflictsError ? inlineError(state.conflictsError)
      : rows || emptyState('check', state.conflictStatusFilter === 'Open' ? 'No open conflicts' : 'No conflicts found', state.conflictStatusFilter === 'Open' ? 'New conflicts that need review will appear here.' : 'Try another status filter to view conflict history.');
  return `${pageTitle('ADMINISTRATION', 'Conflict management', 'Review the recorded issue and document completed corrective actions before resolving it.', `<button class="button button-quiet" data-action="refresh-conflicts">${icon('refresh', 16)} Refresh</button>`)}<section class="summary-grid conflict-summary-grid" aria-label="Conflict totals">${summaryCard({ iconName: 'alert', label: 'Total conflicts', value: state.conflictsLoaded ? counts.total : '—', caption: 'Recorded conflict history', tone: 'blue', unavailable: !state.conflictsLoaded })}${summaryCard({ iconName: 'alert', label: 'Open conflicts', value: state.conflictsLoaded ? counts.open : '—', caption: 'Awaiting corrective action review', tone: 'rose', unavailable: !state.conflictsLoaded })}${summaryCard({ iconName: 'check', label: 'Resolved conflicts', value: state.conflictsLoaded ? counts.resolved : '—', caption: 'Resolution details recorded', tone: 'green', unavailable: !state.conflictsLoaded })}</section><section class="surface conflict-management-list"><div class="conflict-management-toolbar"><div><p class="eyebrow">CONFLICT HISTORY</p><h2>Review and resolve</h2></div><label class="field-label" for="conflict-status-filter">Status<select id="conflict-status-filter"><option ${state.conflictStatusFilter === 'Open' ? 'selected' : ''}>Open</option><option ${state.conflictStatusFilter === 'Resolved' ? 'selected' : ''}>Resolved</option><option ${state.conflictStatusFilter === 'All' ? 'selected' : ''}>All</option></select></label></div>${body}</section>`;
}

function dashboardView() {
  const now = new Date();
  const todayKey = dateISO(now);
  const nowTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const scheduleReady = state.bookingsLoaded;
  const resourcesReady = state.resourcesLoaded;
  const dashboardDataReady = scheduleReady && resourcesReady;
  const upcoming = scheduleReady ? state.bookings.filter((booking) => isConfirmed(booking)
    && (booking.date > todayKey || (booking.date === todayKey && timeText(booking.start) >= nowTime)))
    .sort(bookingDateSort) : [];
  const confirmedCount = scheduleReady ? state.bookings.filter(isConfirmed).length : null;
  const availableCount = dashboardDataReady ? state.resources.filter((resource) => !state.bookings.some((booking) =>
    isConfirmed(booking) && booking.resource_id === resource.resource_id && booking.date === todayKey
      && timeText(booking.start) <= nowTime && timeText(booking.end) > nowTime)).length : null;
  const resourceCards = resourcesReady ? state.resources.map((resource) => {
    const inUse = scheduleReady && state.bookings.some((booking) => isConfirmed(booking)
      && booking.resource_id === resource.resource_id && booking.date === todayKey
      && timeText(booking.start) <= nowTime && timeText(booking.end) > nowTime);
    const currentStatus = !dashboardDataReady ? 'Schedule unavailable' : inUse ? 'In use now' : 'Free now';
    const facilities = resourceFacilities(resource.facilities);
    return `<article class="dashboard-room-card"><div class="dashboard-room-heading"><span class="resource-avatar">${icon('room', 18)}</span><span class="dashboard-room-state ${dashboardDataReady ? inUse ? 'is-busy' : 'is-clear' : 'is-unknown'}"><i></i>${currentStatus}</span></div><p class="dashboard-room-type">${esc(resource.type || 'Department space')}</p><h3>${esc(resource.name)}</h3><p class="dashboard-room-capacity">${esc(resource.capacity)} seats <span>·</span> ${esc(resource.resource_id)}</p><div class="facility-tags">${facilities.length ? facilities.map((facility) => `<span>${esc(facility)}</span>`).join('') : '<span>No facilities listed</span>'}</div></article>`;
  }).join('') : '';
  const upcomingContent = !scheduleReady && state.loading ? loadingCards(3)
    : !scheduleReady ? emptyState('calendar', 'Upcoming events unavailable', 'The schedule could not be loaded.')
      : upcoming.length ? `<div class="dashboard-event-list"><div class="dashboard-event-head"><span>Event</span><span>Date &amp; time</span><span>Room</span><span>Status</span></div>${upcoming.map((booking) => `<article class="dashboard-event-row"><strong>${esc(booking.event)}</strong><span>${esc(formatDate(booking.date, { month: 'short', day: 'numeric', year: 'numeric' }))} · ${esc(timeText(booking.start))}–${esc(timeText(booking.end))}</span><span>${esc(resourceName(booking.resource_id))}</span>${statusPill(booking.status)}</article>`).join('')}</div>`
        : emptyState('calendar', 'No upcoming events', 'Confirmed bookings scheduled from now onward will appear here.');
  const roomContent = !resourcesReady && state.loading ? loadingCards(3)
    : !resourcesReady ? emptyState('room', 'Room information unavailable', 'The department resource list could not be loaded.')
      : state.resources.length ? `<div class="dashboard-room-grid">${resourceCards}</div>`
        : emptyState('room', 'No rooms in the inventory', 'Active department rooms will appear here when available.');
  const conflictSummary = state.role === 'Admin'
    ? summaryCard({ iconName: 'alert', label: 'Conflicts detected', value: state.conflictsLoaded ? state.conflicts.length : '&mdash;', caption: state.conflictsError ? 'History unavailable' : state.conflictsLoaded ? `${state.conflicts.filter((item) => item.resolution_status === 'Open').length} unresolved` : 'Loading history', tone: 'rose', unavailable: !state.conflictsLoaded })
    : '';
  const conflictHistory = state.role === 'Admin' ? dashboardConflictHistory() : '';
  const welcomeName = state.role === 'Admin' ? 'Admin' : state.email ? state.email.split('@')[0] : '';
  return `<section class="dashboard-welcome"><div><p class="eyebrow">CS DEPARTMENT SCHEDULING</p><h2>Welcome back${welcomeName ? `, ${esc(welcomeName)}` : ''}</h2><p>Manage department events, room availability and scheduling from one place.</p></div><button class="button button-primary" data-action="create-booking">${icon('add', 17)} Create Event</button></section>${notice()}<section class="summary-grid dashboard-stats" aria-label="Department scheduling statistics">${summaryCard({ iconName: 'bookings', label: 'Total bookings', value: scheduleReady ? state.bookings.length : '—', caption: scheduleReady ? 'All schedule records' : 'Schedule unavailable', tone: 'blue', unavailable: !scheduleReady })}${summaryCard({ iconName: 'room', label: 'Available rooms', value: dashboardDataReady ? availableCount : '—', caption: dashboardDataReady ? 'Free at this moment' : 'Availability unavailable', tone: 'violet', unavailable: !dashboardDataReady })}${summaryCard({ iconName: 'check', label: 'Confirmed bookings', value: confirmedCount == null ? '—' : confirmedCount, caption: scheduleReady ? 'In the current schedule' : 'Schedule unavailable', tone: 'green', unavailable: !scheduleReady })}${conflictSummary}</section>${conflictHistory}<div class="dashboard-primary-grid"><section class="surface dashboard-panel dashboard-upcoming"><div class="section-heading"><div><p class="eyebrow">WHAT’S NEXT</p><h2>Upcoming events</h2></div><button class="text-button" data-action="go-bookings">All bookings ${icon('arrow', 15)}</button></div>${upcomingContent}</section><section class="surface dashboard-panel dashboard-rooms"><div class="section-heading"><div><p class="eyebrow">DEPARTMENT SPACES</p><h2>Room availability</h2></div><button class="text-button" data-action="go-availability">View rooms ${icon('arrow', 15)}</button></div><p class="dashboard-room-note">Current status is calculated from confirmed bookings and the loaded schedule.</p>${roomContent}</section></div>${dashboardWeekPreview()}`;
}
function loadingCards(count = 3) {
  return `<div class="loading-stack" aria-label="Loading">${Array.from({ length: count }, () => '<div class="skeleton-card"></div>').join('')}</div>`;
}

function availabilityView() {
  const dateBookings = state.availabilityBookings;
  const resources = state.resourcesLoaded ? state.resources : [];
  const resourceCards = resources.map((resource) => {
    const bookings = dateBookings.filter((booking) => booking.resource_id === resource.resource_id).sort(bookingDateSort);
    const facilities = resourceFacilities(resource.facilities);
    const statusTone = String(resource.status || '').toLowerCase() === 'active' ? 'is-active' : resource.status ? 'is-other' : 'status-unavailable';
    const scheduleContent = state.scheduleError
      ? `<p class="availability-schedule-error">Schedule entries could not be loaded.</p>`
      : bookings.length
        ? `<div class="availability-booking-list">${bookings.map((booking) => `<article class="availability-booking-row"><span class="availability-booking-time">${esc(timeText(booking.start))}–${esc(timeText(booking.end))}</span><div class="availability-booking-copy"><strong>${esc(booking.event || 'Untitled event')}</strong>${booking.attendees != null ? `<small>${esc(booking.attendees)} attendees</small>` : ''}</div>${booking.status ? statusPill(booking.status) : '<span class="availability-booking-status-missing">Status unavailable</span>'}</article>`).join('')}</div>`
        : '<p class="availability-no-bookings">No bookings were returned for this resource on the selected date.</p>';
    return `<article class="surface availability-room-card"><div class="availability-room-top"><span class="availability-room-icon">${icon('room', 19)}</span><span class="availability-resource-status ${statusTone}"><i></i>${esc(resource.status || 'Status unavailable')}</span></div><p class="availability-room-type">${esc(resource.type || 'Resource')}</p><h2>${esc(resource.name || resource.resource_id)}</h2><p class="availability-room-id">${esc(resource.resource_id)}</p><div class="availability-room-facts"><div><span>Capacity</span><strong>${resource.capacity != null ? `${esc(resource.capacity)} seats` : 'Not provided'}</strong></div><div><span>Bookings on date</span><strong>${state.scheduleError ? '—' : bookings.length}</strong></div></div><div class="availability-room-facilities"><span class="availability-detail-label">Equipment &amp; facilities</span><div class="facility-tags">${facilities.length ? facilities.map((facility) => `<span>${esc(facility)}</span>`).join('') : '<span>No facilities listed</span>'}</div></div><div class="availability-room-schedule"><div class="availability-schedule-heading"><strong>Schedule for selected date</strong><span>${state.scheduleError ? 'Unavailable' : `${bookings.length} item${bookings.length === 1 ? '' : 's'}`}</span></div>${scheduleContent}</div><button class="button button-secondary button-full availability-book-action" data-action="book-resource" data-resource-id="${esc(resource.resource_id)}">Book this resource ${icon('arrow', 15)}</button></article>`;
  }).join('');
  const roomContent = state.availabilityLoading
    ? loadingCards(3)
    : !state.resourcesLoaded
      ? emptyState('room', 'Room information unavailable', 'The resource list could not be loaded.')
      : resources.length
        ? `<div class="availability-room-grid">${resourceCards}</div>`
        : emptyState('room', 'No active resources found', 'No rooms were returned by the department resource list.');
  return `${pageTitle('ROOM INVENTORY', 'Room availability', 'Review active department resources and their schedule entries for a selected date.')}<section class="availability-date-panel"><label class="field-label" for="availability-date">Schedule date<input id="availability-date" type="date" value="${esc(state.availabilityDate)}"></label><div class="availability-date-note"><span class="availability-note-icon">${icon('alert', 16)}</span><p>This view lists bookings recorded on the selected date. It does not verify availability for a requested time slot; use <strong>Create Event</strong> to run the scheduler’s availability and conflict checks.</p></div></section>${notice()}${state.scheduleError ? inlineError(state.scheduleError) : ''}${roomContent}`;
}
function resourceSelect(id, current = '') {
  return `<select id="${id}" name="${id}" aria-label="Filter by resource"><option value="">All resources</option>${state.resources.map((resource) => `<option value="${esc(resource.resource_id)}" ${current === resource.resource_id ? 'selected' : ''}>${esc(resource.resource_id)} · ${esc(resource.name)}</option>`).join('')}</select>`;
}

function inlineError(message) {
  return `<div class="inline-error" role="alert">${icon('alert', 17)}<span>${esc(message)}</span></div>`;
}

function bookingTable(rows, loading = false, loaded = true, emptyTitle = 'No bookings found', emptyMessage = 'Try another date or resource filter.', organizerOnly = false) {
  if (loading) return loadingCards(4);
  if (!loaded) return emptyState('calendar', 'Schedule not loaded', 'Refresh the schedule to try again.');
  if (!rows.length) return emptyState('calendar', emptyTitle, emptyMessage);
  const canCancel = canShowBookingActions(state.role, organizerOnly);
  return `<div class="table-scroll bookings-table-scroll"><table class="data-table bookings-table"><thead><tr><th>Event</th><th>Date</th><th>Time</th><th>Resource</th><th>Attendees</th><th>Status</th>${canCancel ? '<th><span class="sr-only">Actions</span></th>' : ''}</tr></thead><tbody>${rows.map((booking) => { const canManage = organizerOnly ? canManageMyBooking(state.role, booking) : canManageAllBooking(state.role, booking); return `<tr><td data-label="Event"><div class="table-event"><strong>${esc(booking.event)}</strong><small>Booking #${esc(booking.booking_id)}</small></div></td><td data-label="Date">${esc(formatDate(booking.date))}</td><td data-label="Time">${esc(timeText(booking.start))}–${esc(timeText(booking.end))}</td><td data-label="Resource"><span class="table-resource">${icon('room', 15)}<span>${esc(resourceName(booking.resource_id))}<small>${esc(booking.resource_id)}</small></span></span></td><td data-label="Attendees">${booking.attendees != null ? esc(booking.attendees) : '—'}</td><td data-label="Status">${booking.status ? statusPill(booking.status) : '<span class="status-pill">Status unavailable</span>'}</td>${canCancel ? `<td data-label="Action">${isConfirmed(booking) && canManage ? `<div class="booking-actions"><button class="button button-small button-secondary edit-booking" data-booking-id="${esc(booking.booking_id)}">Edit</button><button class="button button-small button-danger-ghost cancel-booking" data-booking-id="${esc(booking.booking_id)}" aria-label="Cancel ${esc(booking.event)}">Cancel</button></div>` : '<span class="bookings-no-action">—</span>'}</td>` : ''}</tr>`; }).join('')}</tbody></table></div>`;
}

function myBookingsView() {
  const rows = visibleMyBookings(state.role, state.myBookings);
  return `${pageTitle('SCHEDULING', 'My bookings', 'View and manage bookings you created.')}<section class="surface bookings-register"><div class="bookings-register-header"><div><p class="eyebrow">YOUR BOOKINGS</p><h2>${state.myBookingsLoading ? 'Loading your bookings…' : `${rows.length} booking${rows.length === 1 ? '' : 's'}`}</h2></div><button class="button button-quiet" data-action="refresh">${icon('refresh', 16)} Refresh</button></div>${state.myBookingsError ? inlineError(state.myBookingsError) : ''}<div class="bookings-table-region">${bookingTable(rows, state.myBookingsLoading, true, 'No bookings yet', 'Bookings you create will appear here.', true)}</div>${state.editingBooking ? editBookingForm(state.editingBooking) : ''}</section>`;
}

function allBookingsView() {
  const query = state.bookingsSearch.trim().toLowerCase();
  const filteredRows = state.scheduleRows.filter((booking) => {
    const matchesQuery = !query || String(booking.event || '').toLowerCase().includes(query);
    const matchesStatus = !state.bookingsStatus || String(booking.status || '').toLowerCase() === state.bookingsStatus.toLowerCase();
    return matchesQuery && matchesStatus;
  });
  const statuses = [...new Set([...state.scheduleRows.map((booking) => String(booking.status || '').trim()).filter(Boolean), ...(state.bookingsStatus ? [state.bookingsStatus] : [])])].sort((a, b) => a.localeCompare(b));
  const countText = state.scheduleLoading ? 'Loading schedule…' : state.scheduleError ? 'Schedule unavailable' : `${filteredRows.length}${filteredRows.length !== state.scheduleRows.length ? ` of ${state.scheduleRows.length}` : ''} booking${filteredRows.length === 1 ? '' : 's'}`;
  const tableEmptyTitle = state.scheduleRows.length && !filteredRows.length ? 'No matching bookings' : 'No bookings found';
  const tableEmptyMessage = state.scheduleRows.length && !filteredRows.length
    ? 'Try another event search or status, or clear the filters.'
    : 'No schedule records match the selected date and resource.';
  return `${pageTitle('SCHEDULE REGISTER', 'All bookings', 'Review department bookings and narrow the schedule with filters.', `<button class="button button-primary" data-action="create-booking">${icon('add', 17)} Create booking</button>`)}${notice()}<section class="surface bookings-register"><div class="bookings-register-header"><div><p class="eyebrow">DEPARTMENT SCHEDULE</p><h2>${countText}</h2></div><button class="button button-quiet" data-action="refresh">${icon('refresh', 16)} Refresh</button></div><div class="bookings-filter-panel"><div class="bookings-filter-grid"><label class="field-label">Date<input id="bookings-date" type="date" value="${esc(state.scheduleFilters.date)}"></label><label class="field-label">Resource${resourceSelect('bookings-resource', state.scheduleFilters.resource_id)}</label><form id="bookings-search-form" class="bookings-search-form"><label class="field-label" for="bookings-search">Search event<input id="bookings-search" type="search" placeholder="Event name" value="${esc(state.bookingsSearch)}"></label><button class="button button-secondary" type="submit">${icon('spark', 15)} Search</button></form><label class="field-label">Status<select id="bookings-status"><option value="">All statuses</option>${statuses.map((status) => `<option value="${esc(status)}" ${state.bookingsStatus === status ? 'selected' : ''}>${esc(status)}</option>`).join('')}</select></label></div><button class="text-button bookings-clear-filters" data-action="clear-booking-filters">Clear all filters</button></div>${state.scheduleError ? inlineError(state.scheduleError) : ''}<div class="bookings-table-region">${bookingTable(filteredRows, state.scheduleLoading, !state.scheduleError, tableEmptyTitle, tableEmptyMessage)}</div>${state.editingBooking ? editBookingForm(state.editingBooking) : ''}</section>`;
}

function editBookingForm(booking) {
  const alternatives = state.editingBookingError;
  return `<form id="edit-booking-form" class="surface edit-booking-form"><div class="bookings-register-header"><div><p class="eyebrow">BOOKING #${esc(booking.booking_id)}</p><h2>Edit confirmed booking</h2></div><button type="button" class="button button-quiet" data-action="close-edit">Close</button></div>${alternatives ? inlineError(alternatives) : ''}<div class="booking-form-grid"><label class="field-label">Event name<input name="eventName" required maxlength="120" value="${esc(booking.event)}"></label><label class="field-label">Room${resourceSelect('resourceId', booking.resource_id)}</label><label class="field-label">Date<input name="date" type="date" required value="${esc(booking.date)}"></label><label class="field-label">Start time<input name="start" type="time" required value="${esc(timeText(booking.start))}"></label><label class="field-label">End time<input name="end" type="time" required value="${esc(timeText(booking.end))}"></label><label class="field-label">Expected attendees<input name="attendees" type="number" min="1" max="10000" required value="${esc(booking.attendees)}"></label><label class="field-label">Required facilities<input name="needs" value="${esc((booking.needs || []).join(', '))}" placeholder="projector, microphone"></label><label class="field-label">Equipment quantities<input name="equipment" value="${esc(Object.entries(booking.equipment || {}).map(([id, qty]) => `${id}:${qty}`).join(', '))}" placeholder="projector:1"></label></div><div class="booking-form-actions"><button class="button button-primary" type="submit" ${state.editingBookingSubmitting ? 'disabled' : ''}>${state.editingBookingSubmitting ? 'Saving…' : 'Save changes'}</button></div></form>`;
}

function calendarStatusKey(status) {
  const value = String(status || '').toLowerCase();
  if (value === 'confirmed') return 'confirmed';
  if (value.includes('pending') || value.includes('awaiting') || value === 'candidate') return 'pending';
  if (value.includes('reject') || value.includes('conflict') || value.includes('cancel')) return 'negative';
  return 'info';
}

function calendarBookingStatus(booking) {
  if (!booking.status) return '';
  const status = String(booking.status);
  return `<span class="calendar-status calendar-status-${calendarStatusKey(status)}">${esc(status)}</span>`;
}

function calendarEventBlock(booking, compact = false) {
  const tone = calendarStatusKey(booking.status);
  return `<article class="calendar-event-card calendar-event-${tone} ${compact ? 'is-compact' : ''}"><strong>${esc(booking.event || 'Untitled event')}</strong><span>${icon('clock', 13)} ${esc(timeText(booking.start))}–${esc(timeText(booking.end))}</span><span>${icon('room', 13)} ${esc(resourceName(booking.resource_id))}</span>${compact ? '' : calendarBookingStatus(booking)}</article>`;
}

function timetableView() {
  const anchor = parseDate(state.calendarDate || dateISO(today));
  const selectedDate = state.selectedCalendarDate || dateISO(anchor);
  const visibleBookings = state.bookings.filter((booking) =>
    !state.timetableResource || booking.resource_id === state.timetableResource
  ).sort(bookingDateSort);
  const getBookingsForDate = (date) => visibleBookings.filter((booking) => booking.date === dateISO(date));
  const dateHeading = state.calendarMode === 'month'
    ? formatDate(dateISO(anchor), { month: 'long', year: 'numeric' })
    : `${formatDate(dateISO(startOfWeek(anchor)), { month: 'short', day: 'numeric' })} – ${formatDate(dateISO(addDays(startOfWeek(anchor), 6)), { month: 'short', day: 'numeric', year: 'numeric' })}`;
  const rangeDescription = state.calendarMode === 'month'
    ? `Monthly schedule for ${formatDate(dateISO(anchor), { month: 'long', year: 'numeric' })}`
    : `Week of ${formatDate(dateISO(startOfWeek(anchor)), { month: 'long', day: 'numeric', year: 'numeric' })}`;
  const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  let calendarGrid = '';
  if (state.calendarMode === 'month') {
    const monthStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const gridStart = startOfWeek(monthStart);
    const gridDayCount = Math.ceil((((monthStart.getDay() + 6) % 7) + new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0).getDate()) / 7) * 7;
    calendarGrid = `<div class="calendar-month-grid" role="grid" aria-label="${esc(dateHeading)}"><div class="calendar-weekday-row" role="row">${weekdays.map((day) => `<span role="columnheader">${day}</span>`).join('')}</div>${Array.from({ length: gridDayCount / 7 }, (_, weekIndex) => `<div class="calendar-month-row" role="row">${Array.from({ length: 7 }, (_, dayIndex) => {
      const date = addDays(gridStart, weekIndex * 7 + dayIndex);
      const dateKey = dateISO(date);
      const rows = getBookingsForDate(date);
      const classes = ['calendar-date-cell', date.getMonth() !== anchor.getMonth() ? 'is-outside-month' : '', dateKey === dateISO(today) ? 'is-today' : '', dateKey === selectedDate ? 'is-selected' : ''].filter(Boolean).join(' ');
      const visibleEvents = rows.slice(0, 2).map((booking) => `<span class="calendar-month-event calendar-month-event-${calendarStatusKey(booking.status)}">${esc(booking.event || 'Untitled event')}</span>`).join('');
      const moreCount = rows.length > 2 ? `<span class="calendar-event-overflow">+${rows.length - 2} more</span>` : '';
      return `<button type="button" class="${classes}" role="gridcell" data-action="calendar-select-date" data-date="${dateKey}" aria-pressed="${dateKey === selectedDate}" aria-label="${esc(formatDate(dateKey, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}, ${rows.length} booking${rows.length === 1 ? '' : 's'}"><span class="calendar-date-number">${date.getDate()}</span>${rows.length ? `<span class="calendar-date-count">${rows.length}</span>` : ''}<span class="calendar-month-events">${visibleEvents}${moreCount}</span></button>`;
    }).join('')}</div>`).join('')}</div>`;
  } else {
    const weekStart = startOfWeek(anchor);
    calendarGrid = `<div class="calendar-week-grid">${Array.from({ length: 7 }, (_, index) => {
      const date = addDays(weekStart, index);
      const dateKey = dateISO(date);
      const rows = getBookingsForDate(date);
      const classes = ['calendar-week-day', dateKey === dateISO(today) ? 'is-today' : '', dateKey === selectedDate ? 'is-selected' : ''].filter(Boolean).join(' ');
      return `<section class="${classes}"><button type="button" class="calendar-week-day-heading" data-action="calendar-select-date" data-date="${dateKey}" aria-pressed="${dateKey === selectedDate}"><span>${esc(formatDate(dateKey, { weekday: 'short' }))}</span><strong>${date.getDate()}</strong><small>${rows.length} event${rows.length === 1 ? '' : 's'}</small></button><div class="calendar-week-day-events">${rows.length ? rows.map((booking) => calendarEventBlock(booking, true)).join('') : '<p class="calendar-day-empty">No events</p>'}</div></section>`;
    }).join('')}</div>`;
  }
  const selectedBookings = getBookingsForDate(parseDate(selectedDate));
  const selectedDateContent = !state.bookingsLoaded
    ? emptyState('calendar', 'Schedule unavailable', 'The department schedule could not be loaded.')
    : selectedBookings.length
      ? `<div class="calendar-selected-events">${selectedBookings.map((booking) => calendarEventBlock(booking)).join('')}</div>`
      : emptyState('calendar', 'No bookings on this date', 'No events are listed for the selected date.');
  const gridContent = state.bookingsLoaded ? calendarGrid : emptyState('calendar', 'Schedule unavailable', 'The department schedule could not be loaded.');
  const exportControls = canExportTimetable(state.role) ? `<section class="surface timetable-export-panel"><div><p class="eyebrow">TIMETABLE EXPORT</p><h2>Export schedule records</h2><p>Choose an inclusive date range. Exports include all rooms.</p></div><div class="timetable-export-controls"><label class="field-label">From<input id="timetable-export-start" type="date" value="${esc(state.timetableExportStartDate)}" required></label><label class="field-label">To<input id="timetable-export-end" type="date" value="${esc(state.timetableExportEndDate)}" required></label><button type="button" class="button button-secondary" data-action="export-timetable-pdf" ${state.timetableExportLoading ? 'disabled' : ''}>${state.timetableExportLoading === 'pdf' ? 'Preparing PDF…' : 'Export PDF'}</button><button type="button" class="button button-primary" data-action="export-timetable-xlsx" ${state.timetableExportLoading ? 'disabled' : ''}>${state.timetableExportLoading === 'xlsx' ? 'Preparing Excel…' : 'Export Excel'}</button></div>${state.timetableExportError ? inlineError(state.timetableExportError) : ''}</section>` : '';
  return `${pageTitle('DEPARTMENT SCHEDULE', 'Calendar & Timetable', 'Browse scheduled Computer Science Department events by month or week.')}${notice()}${exportControls}<section class="surface calendar-panel redesigned-calendar"><div class="calendar-toolbar redesigned-calendar-toolbar"><div class="calendar-heading"><p class="eyebrow">${state.calendarMode === 'month' ? 'MONTH VIEW' : 'WEEK VIEW'}</p><h2>${esc(dateHeading)}</h2><p>${esc(rangeDescription)}</p></div><div class="calendar-controls redesigned-calendar-controls"><button type="button" class="calendar-nav-button" data-action="calendar-prev" aria-label="Previous ${state.calendarMode}">${icon('chevron', 16)}</button><button type="button" class="button button-secondary calendar-today-button" data-action="calendar-today">Today</button><button type="button" class="calendar-nav-button" data-action="calendar-next" aria-label="Next ${state.calendarMode}">${icon('chevron', 16)}</button><label class="calendar-date-picker"><span class="sr-only">Go to date</span><input id="calendar-date-picker" type="date" value="${esc(selectedDate)}" aria-label="Go to date"></label><div class="calendar-view-switch" role="group" aria-label="Calendar view"><button type="button" data-action="calendar-mode" data-mode="week" aria-pressed="${state.calendarMode === 'week'}" class="${state.calendarMode === 'week' ? 'is-active' : ''}">Week</button><button type="button" data-action="calendar-mode" data-mode="month" aria-pressed="${state.calendarMode === 'month'}" class="${state.calendarMode === 'month' ? 'is-active' : ''}">Month</button></div></div></div><div class="calendar-filter-row"><label class="calendar-resource-filter" for="timetable-resource">Resource${resourceSelect('timetable-resource', state.timetableResource)}</label><span class="calendar-record-count">${state.bookingsLoaded ? `${visibleBookings.length} booking${visibleBookings.length === 1 ? '' : 's'} in schedule` : 'Schedule not loaded'}</span></div>${state.scheduleError ? inlineError(state.scheduleError) : ''}<div class="redesigned-calendar-grid">${gridContent}</div><section class="calendar-selected-panel"><div class="calendar-selected-heading"><div><p class="eyebrow">SELECTED DATE</p><h3>${esc(formatDate(selectedDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}</h3></div><span>${selectedBookings.length} event${selectedBookings.length === 1 ? '' : 's'}</span></div>${selectedDateContent}</section></section>`;
}
function resourceManagementView() {
  if (state.role !== 'Admin') return `${pageTitle('ADMINISTRATION', 'Resource management', 'This section is restricted to Admin accounts.')}${emptyState('settings', 'Admin access required', 'Sign in with an Admin account to manage campus resources.')}`;
  const resources = state.adminResources;
  const equipmentOptions = (selectedIds = []) => state.adminEquipment.filter((item) => item.status === 'Active').map((item) => `<label class="equipment-option"><input type="checkbox" name="room_equipment" value="${esc(item.equipment_id)}" ${selectedIds.includes(item.equipment_id) ? 'checked' : ''}><span>${esc(item.name)}</span></label>`).join('') || '<small class="resource-field-hint">Add equipment inventory before linking equipment to a room.</small>';
  const selected = resources.find((item) => item.resource_id === state.editingResourceId);
  const resourceEdit = selected ? `<form id="resource-edit-form" class="surface inventory-editor-form"><h3>Edit ${esc(selected.name)}</h3><div class="resource-form-grid"><label class="field-label">Resource name<input name="name" required maxlength="100" value="${esc(selected.name)}"></label><label class="field-label">Resource type<input name="type" required value="${esc(selected.type)}"></label><label class="field-label">Capacity<input name="capacity" type="number" min="1" max="10000" required value="${esc(selected.capacity)}"></label><fieldset class="equipment-options"><legend>Room equipment</legend>${equipmentOptions((selected.equipment || []).map((item) => item.equipment_id))}<small class="resource-field-hint">Room equipment labels do not reserve shared inventory stock.</small></fieldset><label class="field-label">Facilities and features<input name="facilities" value="${esc((selected.features || []).join(', '))}"></label><label class="field-label">Status<select name="status"><option ${selected.status === 'Active' ? 'selected' : ''}>Active</option><option ${selected.status === 'Inactive' ? 'selected' : ''}>Inactive</option></select></label></div><div class="resource-inline-actions"><button class="button button-primary" type="submit">Save resource</button><button class="button button-quiet" type="button" data-action="cancel-resource-edit">Cancel</button></div></form>` : '';
  const resourceRows = resources.length ? `<div class="resource-inventory-scroll"><table class="resource-inventory-table"><thead><tr><th>Resource</th><th>Type</th><th>Capacity</th><th>Room equipment</th><th>Facilities and features</th><th>Status</th><th></th></tr></thead><tbody>${resources.map((resource) => `<tr><td data-label="Resource"><strong>${esc(resource.name)}</strong><small class="table-secondary">${esc(resource.resource_id)}</small></td><td data-label="Type">${esc(resource.type)}</td><td data-label="Capacity">${esc(resource.capacity)} seats</td><td data-label="Room equipment">${(resource.equipment || []).map((item) => esc(item.name)).join(', ') || 'None listed'}</td><td data-label="Facilities and features">${(resource.features || []).map((item) => esc(item)).join(', ') || 'None listed'}</td><td data-label="Status">${statusPill(resource.status)}</td><td><button class="button button-small button-secondary" data-action="edit-resource" data-resource-id="${esc(resource.resource_id)}">Edit</button></td></tr>`).join('')}</tbody></table></div>` : emptyState('room', 'No resources in the inventory', 'There are no resources returned by the department resource list.');
  const equipment = state.adminEquipment;
  const selectedEquipment = equipment.find((item) => item.equipment_id === state.editingEquipmentId);
  const equipmentEdit = selectedEquipment ? `<form id="equipment-edit-form" class="surface inventory-editor-form"><h3>Edit ${esc(selectedEquipment.name)}</h3><div class="resource-form-grid"><label class="field-label">Equipment name<input name="name" required maxlength="100" value="${esc(selectedEquipment.name)}"></label><label class="field-label">Total quantity<input name="total_qty" type="number" min="0" max="10000" required value="${esc(selectedEquipment.total_qty)}"></label><label class="field-label">Status<select name="status"><option ${selectedEquipment.status === 'Active' ? 'selected' : ''}>Active</option><option ${selectedEquipment.status === 'Inactive' ? 'selected' : ''}>Inactive</option></select></label></div><div class="resource-inline-actions"><button class="button button-primary" type="submit">Save equipment</button><button class="button button-quiet" type="button" data-action="cancel-equipment-edit">Cancel</button></div></form>` : '';
  const equipmentRows = equipment.length ? `<div class="resource-inventory-scroll"><table class="resource-inventory-table"><thead><tr><th>Equipment</th><th>Total quantity</th><th>Available for selected period</th><th>Status</th><th></th></tr></thead><tbody>${equipment.map((item) => `<tr><td data-label="Equipment"><strong>${esc(item.name)}</strong><small class="table-secondary">${esc(item.equipment_id)}</small></td><td data-label="Total quantity">${esc(item.total_qty)}</td><td data-label="Available for selected period">${item.available_qty == null ? 'Choose a period' : esc(item.available_qty)}</td><td data-label="Status">${statusPill(item.status)}</td><td><button class="button button-small button-secondary" data-action="edit-equipment" data-equipment-id="${esc(item.equipment_id)}">Edit</button></td></tr>`).join('')}</tbody></table></div>` : emptyState('settings', 'No equipment types', 'Add equipment to the department inventory.');
  const requests = state.adminEquipmentRequests;
  const requestsTable = requests.length ? `<div class="resource-inventory-scroll"><table class="resource-inventory-table"><thead><tr><th>Organizer</th><th>Equipment</th><th>Quantity</th><th>Requested period</th><th>Purpose</th><th>Status</th><th>Decision</th><th>Actions</th></tr></thead><tbody>${requests.map((item) => `<tr><td data-label="Organizer">${esc(item.username)}<small class="table-secondary">${esc(item.email)}</small></td><td data-label="Equipment">${esc(item.equipment_name)}</td><td data-label="Quantity">${esc(item.quantity)}</td><td data-label="Period">${esc(item.date)}<small class="table-secondary">${esc(item.start)}–${esc(item.end)}</small></td><td data-label="Purpose">${esc(item.purpose)}</td><td data-label="Status">${statusPill(item.status)}</td><td data-label="Decision">${esc(item.decision_reason || '—')}</td><td>${item.status === 'Pending' ? `<button class="button button-small button-primary" data-action="approve-equipment-request" data-request-id="${esc(item.request_id)}">Approve</button> <button class="button button-small button-danger-ghost" data-action="reject-equipment-request" data-request-id="${esc(item.request_id)}">Reject</button>` : item.status === 'Approved' ? `<button class="button button-small button-secondary" data-action="complete-equipment-request" data-request-id="${esc(item.request_id)}">Mark returned</button>` : '—'}</td></tr>`).join('')}</tbody></table></div>` : emptyState('inbox', 'No equipment requests', 'Organizer requests will appear here for review.');
  const period = state.adminEquipmentPeriod;
  return `${pageTitle('ADMINISTRATION', 'Resource management', 'Manage department rooms, equipment stock, and Organizer equipment requests.', `<button class="button button-quiet" data-action="refresh">${icon('refresh', 16)} Refresh</button>`)}${state.resourceManagementError ? inlineError(state.resourceManagementError) : ''}<section class="surface resource-editor inventory-section"><div class="resource-editor-heading"><span class="resource-editor-icon">${icon('add', 19)}</span><div><p class="eyebrow">ROOMS AND SPACES</p><h2>Add a resource</h2></div></div><form id="resource-form" class="resource-form"><label class="field-label">Resource name<input name="name" required maxlength="100" placeholder="e.g. Seminar Room 204"></label><div class="form-row"><label class="field-label">Resource type<input name="type" required placeholder="Lab, Hall, Classroom"></label><label class="field-label">Capacity<input name="capacity" type="number" min="1" max="10000" required placeholder="40"></label></div><fieldset class="equipment-options"><legend>Room equipment</legend>${equipmentOptions()}<small class="resource-field-hint">Room equipment labels do not reserve shared inventory stock.</small></fieldset><label class="field-label">Facilities and features<input name="facilities" placeholder="accessible, stage"></label>${state.resourceError ? inlineError(state.resourceError) : ''}<button type="submit" class="button button-primary resource-submit" ${state.resourceSubmitting ? 'disabled' : ''}>${state.resourceSubmitting ? 'Saving…' : `${icon('add', 17)} Add resource`}</button></form></section>${resourceEdit}<section class="surface resource-inventory-panel inventory-section"><div class="resource-inventory-heading"><div><p class="eyebrow">DEPARTMENT ASSETS</p><h2>Room inventory</h2><p>${state.resourceManagementLoading ? 'Loading resources…' : `${resources.length} resource${resources.length === 1 ? '' : 's'}`}</p></div></div>${resourceRows}</section><section class="surface inventory-section"><div class="resource-inventory-heading"><div><p class="eyebrow">SHARED STOCK</p><h2>Equipment inventory</h2><p>Available quantities are calculated against approved reservations for the selected period.</p></div></div><form id="admin-equipment-period-form" class="equipment-period-form"><label class="field-label">Availability date<input name="date" type="date" value="${esc(period.date || '')}"></label><label class="field-label">Start time<input name="start" type="time" value="${esc(period.start || '')}"></label><label class="field-label">End time<input name="end" type="time" value="${esc(period.end || '')}"></label><button class="button button-secondary" type="submit">Check available quantity</button><button class="button button-quiet" type="button" data-action="clear-equipment-period">Clear period</button></form><form id="equipment-form" class="equipment-add-form"><label class="field-label">Equipment type<input name="name" required maxlength="100" placeholder="e.g. Wireless microphone"></label><label class="field-label">Total quantity<input name="total_qty" type="number" min="0" max="10000" required placeholder="0"></label><button class="button button-primary" type="submit" ${state.equipmentFormSubmitting ? 'disabled' : ''}>Add equipment</button></form>${state.equipmentFormError ? inlineError(state.equipmentFormError) : ''}${equipmentEdit}${equipmentRows}</section><section class="surface resource-inventory-panel inventory-section"><div class="resource-inventory-heading"><div><p class="eyebrow">EQUIPMENT REQUESTS</p><h2>Organizer requests and allocations</h2><p>Approved requests reserve the listed quantity for their period; marking returned releases it.</p></div></div>${requestsTable}</section>`;
}

function organizerEquipmentRequestsView() {
  if (!canViewEquipmentRequests(state.role)) return `${pageTitle('SCHEDULING', 'Equipment requests', 'This section is restricted to Organizer accounts.')}${emptyState('settings', 'Organizer access required', 'Sign in with an Organizer account to request shared equipment.')}`;
  const form = state.equipmentRequestForm;
  const inventory = state.organizerEquipment;
  const requestRows = state.organizerEquipmentRequests;
  const requestTable = state.organizerEquipmentLoading && !requestRows.length ? loadingCards(2)
    : requestRows.length ? `<div class="resource-inventory-scroll"><table class="resource-inventory-table"><thead><tr><th>Equipment</th><th>Quantity</th><th>Requested period</th><th>Purpose</th><th>Status and update</th><th></th></tr></thead><tbody>${requestRows.map((item) => `<tr><td data-label="Equipment">${esc(item.equipment_name)}</td><td data-label="Quantity">${esc(item.quantity)}</td><td data-label="Period">${esc(item.date)}<small class="table-secondary">${esc(item.start)}–${esc(item.end)}</small></td><td data-label="Purpose">${esc(item.purpose)}</td><td data-label="Status">${statusPill(item.status)}<small class="table-secondary">${esc(equipmentRequestStatusMessage(item))}</small></td><td>${['Pending', 'Approved'].includes(item.status) ? `<button class="button button-small button-danger-ghost" data-action="cancel-equipment-request" data-request-id="${esc(item.request_id)}">Cancel</button>` : '—'}</td></tr>`).join('')}</tbody></table></div>` : emptyState('inbox', 'No equipment requests yet', 'Requests you submit will appear here with their Admin decision and reservation status.');
  const options = inventory.filter((item) => item.status === 'Active').map((item) => `<option value="${esc(item.equipment_id)}" ${form.equipment_id === item.equipment_id ? 'selected' : ''}>${esc(item.name)} · ${esc(equipmentAvailabilityText(item))}</option>`).join('');
  return `${pageTitle('SCHEDULING', 'Equipment requests', 'Request shared equipment for an event and track your own requests.')}${state.organizerEquipmentError ? inlineError(state.organizerEquipmentError) : ''}${state.equipmentRequestMessage ? `<div class="inline-notice" role="status">${esc(state.equipmentRequestMessage)}</div>` : ''}<section class="surface resource-editor inventory-section"><div class="resource-editor-heading"><span class="resource-editor-icon">${icon('settings', 19)}</span><div><p class="eyebrow">SHARED EQUIPMENT</p><h2>Request equipment</h2></div></div><p class="section-note">Availability updates for the selected time. Admin approval reserves the requested quantity; room bookings remain separate.</p><div class="organizer-equipment-availability"><h3>Available inventory</h3>${inventory.length ? `<div class="equipment-stock-grid">${inventory.map((item) => `<article><strong>${esc(item.name)}</strong><span>${esc(equipmentAvailabilityText(item))}</span></article>`).join('')}</div>` : '<p>Loading equipment inventory…</p>'}</div><form id="equipment-request-form" class="resource-form equipment-request-form"><label class="field-label">Equipment type<select name="equipment_id" required><option value="">Choose equipment</option>${options}</select></label><label class="field-label">Quantity<input name="quantity" type="number" min="1" max="10000" required value="${esc(form.quantity || '')}" placeholder="Number needed"></label><label class="field-label">Date<input name="date" type="date" required value="${esc(form.date || '')}"></label><div class="form-row"><label class="field-label">Start time<input name="start" type="time" required value="${esc(form.start || '')}"></label><label class="field-label">End time<input name="end" type="time" required value="${esc(form.end || '')}"></label></div><label class="field-label">Purpose or event details<textarea name="purpose" rows="3" maxlength="500" required placeholder="Describe the event and how the equipment will be used">${esc(form.purpose || '')}</textarea></label><button class="button button-primary" type="submit" ${state.equipmentRequestSubmitting || !inventory.length ? 'disabled' : ''}>${state.equipmentRequestSubmitting ? 'Submitting…' : 'Submit equipment request'}</button></form></section><section class="surface resource-inventory-panel inventory-section"><div class="resource-inventory-heading"><div><p class="eyebrow">MY REQUEST HISTORY</p><h2>My equipment requests</h2><p>Only requests submitted by your account are shown.</p></div><button class="button button-quiet" data-action="refresh">${icon('refresh', 16)} Refresh</button></div>${requestTable}</section>`;
}
function approvalsView() {
  if (state.role !== 'Admin') return `${pageTitle('ADMINISTRATION', 'Student approvals', 'This section is restricted to Admin accounts.')}${emptyState('people', 'Admin access required', 'Sign in with an Admin account to review student registrations.')}`;
  const registrations = state.registrations;
  const body = state.registrationsLoading && !registrations.length
    ? loadingCards(3)
    : state.registrationsError
      ? inlineError(state.registrationsError)
      : registrations.length
        ? `<div class="approval-list approval-request-list">${registrations.map((user) => {
          const name = user.name || 'Name unavailable';
          const status = user.account_status || '';
          const statusLabel = status ? esc(status) : 'Status unavailable';
          const statusTone = String(status).toLowerCase() === 'pending' ? 'pending' : String(status).toLowerCase() === 'rejected' ? 'negative' : String(status).toLowerCase() === 'approved' ? 'positive' : 'unknown';
          return `<article class="approval-card approval-request-card"><span class="profile-avatar">${esc(name.slice(0, 2).toUpperCase())}</span><div class="approval-person"><strong>${esc(name)}</strong><small>${esc(user.email || 'Email unavailable')}</small><div class="approval-request-meta"><span>Requested role: <strong>${esc(user.role || 'Role unavailable')}</strong></span><span>Registration #${esc(user.user_id ?? 'Unavailable')}</span></div><span class="status-pill status-${statusTone}"><i></i>${statusLabel}</span></div><div class="approval-actions"><button class="button button-primary button-small" data-action="approve-registration" data-user-id="${esc(user.user_id)}">Approve</button><button class="button button-small button-danger-ghost" data-action="reject-registration" data-user-id="${esc(user.user_id)}">Reject</button></div></article>`;
        }).join('')}</div>`
        : emptyState('check', 'No registrations waiting', 'There are no pending student registrations to review.');
  const count = state.registrationsLoading && !registrations.length ? 'Loading pending registrations…' : `${registrations.length} pending registration${registrations.length === 1 ? '' : 's'}`;
  return `${pageTitle('ADMINISTRATION', 'Student approvals', 'Review Computer Science Department student registrations before Organizer access is enabled.', `<button class="button button-quiet" data-action="refresh-registrations" ${state.registrationsLoading ? 'disabled' : ''}>${icon('refresh', 16)} Refresh</button>`)}<section class="surface approvals-panel redesigned-approvals"><div class="approval-page-heading"><div><p class="eyebrow">REGISTRATION REVIEW</p><h2>Pending student registrations</h2><p>Review the account details and choose an approval decision.</p></div><span class="approval-count">${esc(count)}</span></div>${body}</section>`;
}

function organizerManagementView() {
  if (!canViewOrganizerManagement(state.role)) return `${pageTitle('ADMINISTRATION', 'Organizer management', 'This section is restricted to Admin accounts.')}${emptyState('people', 'Admin access required', 'Sign in with an Admin account to manage Organizer accounts.')}`;
  const activity = state.organizerActivity;
  const counts = activity?.counts || {};
  const allRows = activity?.organizers || [];
  const rows = filterOrganizers(allRows, {
    search: state.organizerSearch,
    accountStatus: state.organizerStatusFilter,
  });
  const summary = `<section class="summary-grid dashboard-stats organizer-summary-grid" aria-label="Organizer accounts">${summaryCard({ iconName: 'users', label: 'Total Organizers', value: counts.total ?? '—', caption: 'All Organizer accounts', tone: 'blue' })}${summaryCard({ iconName: 'check', label: 'Approved', value: counts.approved ?? '—', caption: 'Approved accounts', tone: 'green' })}${summaryCard({ iconName: 'inbox', label: 'Pending', value: counts.pending ?? '—', caption: 'Awaiting approval', tone: 'violet' })}</section>`;
  const table = state.organizerActivityLoading ? loadingCards(3) : state.organizerActivityError ? inlineError(state.organizerActivityError) : rows.length
    ? `<div class="table-scroll bookings-table-scroll"><table class="data-table bookings-table"><thead><tr><th>Username</th><th>Email</th><th>Account status</th></tr></thead><tbody>${rows.map((organizer) => `<tr><td data-label="Username">${esc(organizer.username)}</td><td data-label="Email">${esc(organizer.email)}</td><td data-label="Account status">${statusPill(organizer.account_status)}</td></tr>`).join('')}</tbody></table></div>`
    : emptyState('people', allRows.length ? 'No matching Organizers' : 'No Organizer accounts', allRows.length ? 'Adjust the search or filters to see accounts.' : 'Organizer accounts will appear here after registration.');
  return `${pageTitle('ADMINISTRATION', 'Organizer management', 'Manage Organizer accounts and review approval status.')}${summary}<section class="surface bookings-register"><div class="bookings-register-header"><div><p class="eyebrow">ORGANIZER ACCOUNTS</p><h2>${rows.length} of ${allRows.length} Organizers</h2></div><button class="button button-quiet" data-action="refresh-organizer-activity">${icon('refresh', 16)} Refresh</button></div><div class="bookings-filter-panel"><div class="bookings-filter-grid"><label class="field-label">Search Organizer<input id="organizer-search" type="search" placeholder="Username or email" value="${esc(state.organizerSearch)}"></label><label class="field-label">Account status<select id="organizer-status-filter"><option value="">All statuses</option>${['Approved', 'Pending', 'Rejected'].map((status) => `<option value="${status}" ${state.organizerStatusFilter === status ? 'selected' : ''}>${status}</option>`).join('')}</select></label></div></div>${table}</section>`;
}
function schedulingAnalyticsView() {
  if (!canViewSchedulingAnalytics(state.role)) {
    return `${pageTitle('ADMINISTRATION', 'Scheduling analytics', 'This section is restricted to Admin accounts.')}${emptyState('calendar', 'Admin access required', 'Sign in with an Admin account to view scheduling analytics.')}`;
  }
  const data = state.analyticsData;
  const summary = data?.summary || {};
  const cards = `<section class="summary-grid dashboard-stats" aria-label="Scheduling analytics summary">${summaryCard({ iconName: 'bookings', label: 'Total events', value: summary.total_events ?? '—', caption: 'Events with a booking in this range', tone: 'blue', unavailable: !data })}${summaryCard({ iconName: 'check', label: 'Confirmed bookings', value: summary.confirmed_events ?? '—', caption: 'Unique events with a confirmed booking', tone: 'green', unavailable: !data })}${summaryCard({ iconName: 'alert', label: 'Open conflicts', value: summary.open_conflicts ?? '—', caption: 'Unique unresolved conflict slots', tone: 'rose', unavailable: !data })}${summaryCard({ iconName: 'check', label: 'Resolved conflicts', value: summary.resolved_conflicts ?? '—', caption: 'Unique resolved conflict slots', tone: 'violet', unavailable: !data })}</section>`;
  const rooms = data?.rooms || [];
  const maxRoomBookings = Math.max(1, ...rooms.map((room) => Number(room.confirmed_bookings) || 0));
  const roomContent = state.analyticsLoading && !data ? loadingCards(2)
    : !rooms.length ? emptyState('room', 'No active rooms', 'No active resources are available for the selected range.')
      : `<div class="table-scroll"><table class="data-table analytics-room-table"><thead><tr><th>Room</th><th>Confirmed bookings</th><th>Booked hours</th><th>Utilization</th></tr></thead><tbody>${rooms.map((room) => {
        const mostUsed = data.most_used_room?.resource_id === room.resource_id && room.confirmed_bookings > 0;
        const width = Math.min(100, Math.max(0, Number(room.confirmed_bookings) / maxRoomBookings * 100));
        return `<tr><td data-label="Room"><strong>${esc(room.name)}</strong>${mostUsed ? '<span class="analytics-most-used">Most used</span>' : ''}</td><td data-label="Confirmed bookings">${esc(room.confirmed_bookings)}</td><td data-label="Booked hours">${esc(Number(room.confirmed_hours).toFixed(1))} h</td><td data-label="Utilization"><div class="analytics-utilization"><span><i style="width:${width}%"></i></span><strong>${esc(Number(room.utilization_percent).toFixed(2))}%</strong></div></td></tr>`;
      }).join('')}</tbody></table></div>`;
  const trend = monthlyTrendBars(data?.monthly_trend || []);
  const trendContent = state.analyticsLoading && !data ? loadingCards(1)
    : !trend.some((month) => month.confirmed_events > 0) ? emptyState('calendar', 'No confirmed bookings', 'No confirmed event bookings were recorded in the selected range.')
      : `<div class="analytics-chart" role="img" aria-label="Confirmed events by month">${trend.map((month) => `<div class="analytics-chart-column"><strong>${esc(month.confirmed_events)}</strong><div class="analytics-chart-track"><i style="height:${month.bar_percent}%"></i></div><span>${esc(month.month)}</span></div>`).join('')}</div>`;
  const error = state.analyticsError ? inlineError(state.analyticsError) : '';
  const disabled = state.analyticsLoading ? ' disabled' : '';
  return `${pageTitle('ADMINISTRATION', 'Scheduling analytics', 'Review room usage, booking trends, and conflict outcomes.')}${cards}${error}<section class="surface analytics-range-panel"><form id="analytics-range-form" class="analytics-range-form"><label class="field-label">From<input type="date" name="start_date" value="${esc(state.analyticsStartDate)}" required></label><label class="field-label">To<input type="date" name="end_date" value="${esc(state.analyticsEndDate)}" required></label><button class="button button-primary" type="submit"${disabled}>${state.analyticsLoading ? 'Updating…' : 'Update range'}</button></form><p>Dates are inclusive. Room utilization is confirmed booking hours divided by active-room hours available (10 hours per active room per calendar day, 08:00–18:00).</p></section><div class="analytics-panels"><section class="surface analytics-panel"><div class="section-heading"><div><p class="eyebrow">ROOM USAGE</p><h2>Confirmed bookings by room</h2></div><span class="analytics-highlight">Most used: ${esc(data?.most_used_room?.name || '—')}</span></div>${roomContent}</section><section class="surface analytics-panel"><div class="section-heading"><div><p class="eyebrow">MONTHLY TREND</p><h2>Confirmed events by month</h2></div></div>${trendContent}</section></div>`;
}

function bookingHistoryView() {
  if (!canViewBookingHistory(state.role)) {
    return `${pageTitle('ADMINISTRATION', 'Booking history', 'This section is restricted to Admin accounts.')}${emptyState('bookings', 'Admin access required', 'Sign in with an Admin account to review booking history.')}`;
  }
  const filter = state.bookingHistoryFilters;
  const valueText = (value) => value == null || value === '' ? '—'
    : Array.isArray(value) ? value.join(', ')
      : typeof value === 'object' ? Object.entries(value).map(([key, quantity]) => `${key}: ${quantity}`).join(', ')
        : String(value);
  const rows = state.bookingHistory || [];
  const entries = rows.map((entry) => {
    const changes = auditChangeRows(entry);
    const details = changes.length
      ? `<details class="audit-changes"><summary>${entry.action === 'Edited' ? 'View changes' : 'View booking details'}</summary><dl>${changes.map((change) => `<div><dt>${esc(change.field.replaceAll('_', ' '))}</dt><dd><span>${esc(valueText(change.previous))}</span><b aria-label="changed to">→</b><strong>${esc(valueText(change.updated))}</strong></dd></div>`).join('')}</dl></details>`
      : '<span class="audit-no-details">No field changes recorded</span>';
    const timestamp = new Date(`${String(entry.occurred_at || '').replace(' ', 'T')}Z`);
    const time = Number.isNaN(timestamp.getTime()) ? esc(entry.occurred_at || 'Time unavailable')
      : esc(new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp));
    return `<article class="audit-entry"><div class="audit-entry-main"><div class="audit-event"><strong>${esc(entry.event_name || `Event ${entry.event_id}`)}</strong><span>Booking #${esc(entry.booking_id)}</span></div><span class="audit-action audit-action-${entry.action.toLowerCase()}">${esc(entry.action)}</span><div class="audit-actor"><span>Performed by</span><strong>${esc(entry.actor_username)}</strong></div><time datetime="${esc(entry.occurred_at)}">${time}</time></div><div class="audit-entry-details">${details}</div></article>`;
  }).join('');
  const body = state.bookingHistoryLoading && !rows.length ? loadingCards(3)
    : state.bookingHistoryError ? inlineError(state.bookingHistoryError)
      : entries || emptyState('bookings', 'No booking history found', 'Successful booking creation, edits, and cancellations will appear here.');
  return `${pageTitle('ADMINISTRATION', 'Booking history', 'Review successful booking actions and the changes made to each event.')}<section class="surface audit-filter-panel"><form id="booking-history-filter-form" class="audit-filter-grid"><label class="field-label">Event or booking reference<input type="search" name="event" placeholder="Event name, event ID, or booking ID" value="${esc(filter.event)}"></label><label class="field-label">Organizer username<input type="search" name="organizer" placeholder="Search organizer" value="${esc(filter.organizer)}"></label><label class="field-label">Action<select name="action"><option value="">All actions</option>${['Created', 'Edited', 'Cancelled'].map((action) => `<option value="${action}" ${filter.action === action ? 'selected' : ''}>${action}</option>`).join('')}</select></label><label class="field-label">From<input type="date" name="start_date" value="${esc(filter.start_date)}"></label><label class="field-label">To<input type="date" name="end_date" value="${esc(filter.end_date)}"></label><div class="audit-filter-actions"><button class="button button-primary" type="submit" ${state.bookingHistoryLoading ? 'disabled' : ''}>Apply filters</button><button class="button button-quiet" type="button" data-action="clear-booking-history-filters">Clear</button></div></form></section><section class="surface audit-history-panel"><div class="audit-history-heading"><div><p class="eyebrow">ACTION LOG</p><h2>${rows.length} audit entr${rows.length === 1 ? 'y' : 'ies'}</h2></div><button class="button button-quiet" data-action="refresh-booking-history" ${state.bookingHistoryLoading ? 'disabled' : ''}>${icon('refresh', 16)} Refresh</button></div>${state.bookingHistoryLoading && rows.length ? '<p class="audit-refreshing" role="status">Refreshing booking history…</p>' : ''}${body}</section>`;
}

function infoPage(which) {
  const isRequests = which === 'requests';
  return `${pageTitle(isRequests ? 'MANAGEMENT' : 'DIRECTORY', isRequests ? 'Booking requests' : 'People', isRequests ? 'Review requests submitted through your scheduling workflow.' : 'Department members and workspace roles.')}${notice()}${emptyState(isRequests ? 'inbox' : 'people', isRequests ? 'A request inbox is not available' : 'A people directory is not available', isRequests ? 'E1 confirms bookings directly and does not provide a pending request list.' : 'The connected E1 API does not expose a people directory.')}`;
}

function bookingForm() {
  const form = state.bookingForm;
  const options = state.resources.map((resource) => `<option value="${esc(resource.resource_id)}" ${form.resourceId === resource.resource_id ? 'selected' : ''}>${esc(resource.resource_id)} · ${esc(resource.name)} · ${esc(resource.capacity)} capacity</option>`).join('');
  return `<section class="surface create-form-card"><form id="booking-form" class="create-event-form"><section class="event-form-section"><div class="event-form-section-heading"><span class="event-form-step">01</span><div><h2>Event information</h2><p>Start with the details your department needs to schedule.</p></div></div><label class="field-label">Event name<input name="eventName" required maxlength="120" placeholder="e.g. Department project showcase" value="${esc(form.eventName || '')}"></label></section><section class="event-form-section"><div class="event-form-section-heading"><span class="event-form-step">02</span><div><h2>Schedule</h2><p>Choose when the event will take place.</p></div></div><label class="field-label">Event date<input name="date" type="date" min="${dateISO(today)}" required value="${esc(form.date || dateISO(today))}"></label><div class="form-row"><label class="field-label">Start time<input name="start" type="time" required value="${esc(form.start || '')}"></label><label class="field-label">End time<input name="end" type="time" required value="${esc(form.end || '')}"></label></div><label class="field-label">Expected attendance<input name="attendees" type="number" min="1" max="10000" step="1" required placeholder="Number of attendees" value="${esc(form.attendees || '')}"><span class="field-hint">Enter a whole number from 1 to 10,000.</span></label></section><section class="event-form-section"><div class="event-form-section-heading"><span class="event-form-step">03</span><div><h2>Resource requirements</h2><p>Select a suitable room and any facilities the event needs.</p></div></div><label class="field-label">Required room or resource<select name="resourceId" required><option value="">Choose a resource</option>${options}</select></label><div id="resource-details-panel">${resourceDetailsPanel(form.resourceId)}</div><label class="field-label">Equipment and facilities <span class="field-optional">Optional</span><input name="needs" placeholder="e.g. projector, computers" value="${esc(form.needs || '')}"><span class="field-hint">Separate requirements with commas or and; known items may also be space-separated.</span></label><label class="field-label">Scheduling priority<select name="priority"><option value="1" ${form.priority === '1' || form.priority === 1 ? 'selected' : ''}>Normal</option><option value="2" ${form.priority === '2' || form.priority === 2 ? 'selected' : ''}>Priority 2</option><option value="3" ${form.priority === '3' || form.priority === 3 ? 'selected' : ''}>Priority 3</option><option value="4" ${form.priority === '4' || form.priority === 4 ? 'selected' : ''}>Priority 4</option><option value="5" ${form.priority === '5' || form.priority === 5 ? 'selected' : ''}>High</option></select></label></section>${state.bookingError ? `<div class="create-form-error" role="alert">${icon('alert', 17)}<span>${esc(state.bookingError)}</span></div>` : ''}<div class="create-form-actions"><p>${icon('alert', 16)} Your booking is confirmed only after the scheduling checks finish.</p><button type="submit" class="button button-primary create-submit" ${state.bookingSubmitting || !state.resources.length ? 'disabled' : ''}>${state.bookingSubmitting ? 'Checking availability…' : `${icon('calendar', 17)} Check availability`}</button></div></form></section>`;
}

function resourceDetailsPanel(resourceId) {
  const resource = selectedResourceDetails(state.resources, resourceId);
  if (!resource) return '<p class="resource-details-empty">Select a resource to view its details.</p>';
  const availability = availabilityLabel(state.resourceAvailability);
  const equipment = resource.equipment.length
    ? resource.equipment.map((item) => `<li>${esc(item.name)}</li>`).join('')
    : '<li>None listed</li>';
  const facilities = resource.facilities.length
    ? resource.facilities.map((item) => `<li>${esc(item)}</li>`).join('')
    : '<li>None listed</li>';
  return `<section class="resource-details-card" aria-live="polite"><div class="resource-details-heading"><div><p class="eyebrow">SELECTED RESOURCE</p><h3>${esc(resource.name)}</h3></div><span class="resource-details-capacity">${esc(resource.capacity)} seats</span></div><div class="resource-details-columns"><div><h4>Equipment</h4><ul>${equipment}</ul></div><div><h4>Facilities and features</h4><ul>${facilities}</ul></div></div><p class="resource-details-availability">Availability: <strong>${esc(availability)}</strong></p><p class="resource-details-note">Room-specific equipment quantities are not recorded.</p></section>`;
}

function conflictPanel(result) {
  const conflicts = result.conflicts || [];
  const options = result.options || [];
  if (result.kind === 'confirmed') {
    return `<section class="create-result-panel create-result-success" role="status" aria-live="polite"><span class="create-result-icon">${icon('check', 23)}</span><div><p class="eyebrow">BOOKING CONFIRMED</p><h2>Your event is on the schedule</h2><p>Confirmation #<strong>${esc(result.bookingId)}</strong> <span>·</span> ${esc(resourceName(result.resourceId))}</p></div></section>`;
  }
  return `<section class="create-result-panel create-result-conflict" role="alert" aria-live="polite"><span class="create-result-icon">${icon('alert', 22)}</span><div class="create-result-content"><p class="eyebrow">SCHEDULING CONFLICT</p><h2>${result.message ? 'This request needs another look' : 'The selected resource has a conflict'}</h2><p>${esc(result.message || 'Review the returned conflict details and select an alternative if one is available.')}</p>${conflicts.length ? `<ul class="create-conflict-list">${conflicts.map((item) => `<li><span class="create-conflict-type">${esc(item.type || 'Conflict')}</span><span>${esc(item.detail || 'Scheduling conflict')}</span></li>`).join('')}</ul>` : ''}${options.length ? `<section class="create-alternatives"><div class="create-alternatives-heading"><div><h3>Suggested alternatives</h3><p>Choose an option returned by the scheduler.</p></div><span>${options.length} available</span></div><div class="create-alternative-list">${options.map((option, index) => `<label class="create-alternative ${state.selectedAlternative === index ? 'is-selected' : ''}"><input type="radio" name="alternative" value="${index}" ${state.selectedAlternative === index ? 'checked' : ''}><span class="create-alternative-radio" aria-hidden="true"></span><span class="create-alternative-main"><strong>${esc(option.name || resourceName(option.resource_id))}</strong><small class="create-alternative-type ${option.kind === 'ROOM' ? 'is-same-time' : 'is-different-time'}">${esc(option.resource_id)} · ${option.kind === 'ROOM' ? 'Same requested time' : 'Different time'}</small></span><span class="create-alternative-time">${esc(formatDate(option.date, { weekday: 'short', month: 'short', day: 'numeric' }))}<strong>${esc(timeText(option.start))}–${esc(timeText(option.end))}</strong></span><span class="create-alternative-reason">${esc(option.reason || (option.capacity != null ? `${option.capacity} seats` : 'Alternative from scheduler'))}</span></label>`).join('')}</div><button type="button" class="button button-primary create-alternative-submit" data-action="confirm-alternative" ${state.selectedAlternative == null || state.bookingSubmitting ? 'disabled' : ''}>${state.bookingSubmitting ? 'Confirming…' : `${icon('check', 17)} Confirm selected alternative`}</button></section>` : `<p class="create-no-alternatives">${icon('alert', 16)} No alternatives were returned. Adjust your request details and check availability again.</p>`}</div></section>`;
}

function createBookingView() {
  if (!['Organizer', 'Admin'].includes(state.role)) return `${pageTitle('SCHEDULING', 'Create an event', 'Event booking is available to signed-in department accounts.')}${emptyState('calendar', 'Sign in required', 'Sign in with an Admin or Organizer account to submit an event.')}`;
  return `${pageTitle('EVENT SCHEDULING', 'Create an event', 'Share your event details and check the department schedule for a suitable room.')}<div class="create-event-layout"><div class="create-event-main">${bookingForm()}${state.bookingResult ? conflictPanel(state.bookingResult) : ''}</div><aside class="create-event-aside"><section class="surface create-organizer-card"><p class="eyebrow">ORGANIZER</p><div class="create-organizer-profile"><span class="profile-avatar">${esc(state.email.slice(0, 2).toUpperCase())}</span><div><strong>${esc(state.email)}</strong><small>${esc(state.role)} account</small></div></div><p class="create-organizer-note">Your signed-in account will be associated with this event.</p></section><section class="surface create-process-card"><p class="eyebrow">WHAT HAPPENS NEXT</p><h2>From request to confirmed booking</h2><ol class="create-process-list"><li><span>1</span><div><strong>Request validation</strong><small>Event details are checked before scheduling.</small></div></li><li><span>2</span><div><strong>Conflict check</strong><small>The selected room, time, capacity and facilities are reviewed.</small></div></li><li><span>3</span><div><strong>Confirm or choose</strong><small>A clear slot is confirmed, or the scheduler can offer alternatives.</small></div></li></ol></section></aside></div>`;
}
function render() {
  if (!state.authenticated) {
    renderLogin();
    return;
  }
  loginScreen.hidden = true;
  appShell.hidden = false;
  const views = {
    dashboard: dashboardView,
    'conflict-management': conflictManagementView,
    create: createBookingView,
    availability: availabilityView,
    timetable: timetableView,
    bookings: allBookingsView,
    'my-bookings': myBookingsView,
    'resource-management': resourceManagementView,
    'equipment-requests': organizerEquipmentRequestsView,
    approvals: approvalsView,
    'organizer-management': organizerManagementView,
    'scheduling-analytics': schedulingAnalyticsView,
    'booking-history': bookingHistoryView,
    requests: () => infoPage('requests'),
    people: () => infoPage('people'),
  };
  const titles = { dashboard: 'Dashboard', create: 'Create Booking', availability: 'Room Availability', timetable: 'Calendar & Timetable', bookings: 'All Bookings', 'my-bookings': 'My Bookings', 'resource-management': 'Resource Management', 'equipment-requests': 'Equipment Requests', approvals: 'Student Approvals', 'organizer-management': 'Organizer Management', 'scheduling-analytics': 'Scheduling Analytics', 'booking-history': 'Booking History', 'conflict-management': 'Conflict Management', requests: 'Booking Requests', people: 'People' };
  $('#page-title').textContent = titles[state.view] || 'Dashboard';
  $('#page-description').textContent = pageDescription(state.view);
  $('#role-badge').textContent = state.role;
  $('#user-email').textContent = state.email;
  $('#user-avatar').textContent = state.email.split('@')[0].slice(0, 2).toUpperCase();
  document.querySelectorAll('.side-label[data-role-only], nav[data-role-only]').forEach((element) => {
    element.hidden = element.dataset.roleOnly !== state.role;
  });
  document.querySelectorAll('.nav-link[data-view]').forEach((link) => {
    const restricted = link.dataset.roleOnly;
    link.hidden = Boolean(restricted && restricted !== state.role);
    link.classList.toggle('active', link.dataset.view === state.view);
    if (link.dataset.view === state.view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  content.innerHTML = (views[state.view] || dashboardView)();
  bindViewEvents();
}

function pageDescription(view) {
  const descriptions = {
    dashboard: 'A live view of your campus spaces and schedule.',
    create: 'Submit a request and review the scheduler’s response.',
    availability: 'See resource details and bookings by date.',
    timetable: 'Explore the department schedule by month or week.',
    bookings: 'Search and manage confirmed bookings.',
    'my-bookings': 'Review and manage bookings you created.',
    'resource-management': 'Manage the department’s room inventory.',
    'equipment-requests': 'Request shared equipment for a specific date and time, and track each request.',
    approvals: 'Approve or reject student Organizer registrations.',
    'organizer-management': 'Manage Organizer accounts and review recent login activity.',
    'scheduling-analytics': 'Explore booking trends, room usage, and conflict outcomes.',
    'booking-history': 'Review successful booking actions and the changes made to each event.',
    'conflict-management': 'Review detected issues and document completed corrective action.',
    requests: 'Booking request information.',
    people: 'Department directory information.',
  };
  return descriptions[view] || descriptions.dashboard;
}

function bindViewEvents() {
  content.querySelectorAll('[data-action]').forEach((element) => element.addEventListener('click', onAction));
  $('#booking-form')?.addEventListener('input', (event) => {
    rememberBookingForm();
    if (['resourceId', 'date', 'start', 'end'].includes(event.target.name)) refreshResourceDetails();
  });
  $('#booking-form')?.addEventListener('change', (event) => {
    rememberBookingForm();
    if (['resourceId', 'date', 'start', 'end'].includes(event.target.name)) refreshResourceDetails();
  });
  $('#booking-form')?.addEventListener('submit', submitBooking);
  if ($('#booking-form')) refreshResourceDetails();
  $('#resource-form')?.addEventListener('submit', addResource);
  $('#resource-edit-form')?.addEventListener('submit', saveResourceEdit);
  $('#equipment-form')?.addEventListener('submit', saveEquipment);
  $('#equipment-edit-form')?.addEventListener('submit', saveEquipment);
  $('#admin-equipment-period-form')?.addEventListener('submit', updateAdminEquipmentPeriod);
  $('#equipment-request-form')?.addEventListener('input', rememberEquipmentRequestForm);
  $('#equipment-request-form')?.addEventListener('change', (event) => {
    rememberEquipmentRequestForm();
    if (['date', 'start', 'end'].includes(event.target.name)) loadOrganizerEquipmentData();
  });
  $('#equipment-request-form')?.addEventListener('submit', submitEquipmentRequest);
  $('#organizer-search')?.addEventListener('input', (event) => {
    state.organizerSearch = event.target.value;
    const cursor = event.target.selectionStart;
    render();
    $('#organizer-search')?.focus();
    $('#organizer-search')?.setSelectionRange(cursor, cursor);
  });
  $('#organizer-status-filter')?.addEventListener('change', (event) => { state.organizerStatusFilter = event.target.value; render(); });
  $('#analytics-range-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    loadSchedulingAnalytics(String(form.get('start_date') || ''), String(form.get('end_date') || ''));
  });
  $('#booking-history-filter-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    loadBookingHistory(values);
  });
  content.querySelectorAll('.conflict-resolution-form').forEach((form) => {
    form.addEventListener('submit', submitConflictResolution);
  });
  $('#conflict-status-filter')?.addEventListener('change', (event) => {
    state.conflictStatusFilter = event.target.value;
    render();
  });
  $('#edit-booking-form')?.addEventListener('submit', submitBookingEdit);
  $('#availability-date')?.addEventListener('change', (event) => loadAvailability(event.target.value));
  $('#bookings-date')?.addEventListener('change', updateScheduleFilters);
  $('#bookings-resource')?.addEventListener('change', updateScheduleFilters);
  $('#bookings-search-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    state.bookingsSearch = String($('#bookings-search')?.value || '').trim();
    render();
  });
  $('#bookings-status')?.addEventListener('change', (event) => {
    state.bookingsStatus = event.target.value;
    render();
  });
  $('#timetable-resource')?.addEventListener('change', (event) => { state.timetableResource = event.target.value; render(); });
  $('#calendar-date-picker')?.addEventListener('change', (event) => {
    if (!event.target.value) return;
    state.calendarDate = event.target.value;
    state.selectedCalendarDate = event.target.value;
    state.weekStart = startOfWeek(parseDate(event.target.value));
    render();
  });
  content.querySelectorAll('input[name="alternative"]').forEach((input) => input.addEventListener('change', () => {
    state.selectedAlternative = Number(input.value);
    render();
  }));
  content.querySelectorAll('.cancel-booking').forEach((button) => button.addEventListener('click', () => cancelBooking(button)));
  content.querySelectorAll('.edit-booking').forEach((button) => button.addEventListener('click', () => {
    const booking = [...state.scheduleRows, ...state.myBookings].find((row) => String(row.booking_id) === button.dataset.bookingId);
    if (!booking?.can_edit || (state.view === 'my-bookings' && !canManageMyBooking(state.role, booking))) return;
    state.editingBooking = booking;
    state.editingBookingError = '';
    render();
  }));
}

async function onAction(event) {
  const button = event.currentTarget;
  const action = button.dataset.action;
  if (action === 'create-booking') goTo('create');
  if (action === 'go-bookings') goTo('bookings');
  if (action === 'go-availability') goTo('availability');
  if (action === 'manage-conflicts') goTo('conflict-management');
  if (action === 'refresh-conflicts') loadConflictHistory();
  if (action === 'refresh') refreshCurrentData();
  if (action === 'clear-booking-filters') {
    state.scheduleFilters = { date: '', resource_id: '' };
    state.bookingsSearch = '';
    state.bookingsStatus = '';
    loadSchedule(state.scheduleFilters);
  }
  if (action === 'close-edit') { state.editingBooking = null; state.editingBookingError = ''; render(); }
  if (action === 'open-week') {
    state.weekStart = startOfWeek(parseDate(button.dataset.week));
    state.calendarDate = button.dataset.week;
    state.selectedCalendarDate = button.dataset.week;
    state.calendarMode = 'week';
    goTo('timetable');
  }
  if (action === 'calendar-mode') {
    state.calendarMode = button.dataset.mode === 'month' ? 'month' : 'week';
    state.weekStart = startOfWeek(parseDate(state.calendarDate));
    render();
  }
  if (action === 'calendar-select-date') {
    state.selectedCalendarDate = button.dataset.date;
    state.calendarDate = button.dataset.date;
    state.weekStart = startOfWeek(parseDate(button.dataset.date));
    render();
  }
  if (action === 'calendar-prev' || action === 'week-back') {
    const current = parseDate(state.calendarDate);
    const nextDate = state.calendarMode === 'month'
      ? new Date(current.getFullYear(), current.getMonth() - 1, 1)
      : addDays(current, -7);
    state.calendarDate = dateISO(nextDate);
    state.selectedCalendarDate = dateISO(nextDate);
    state.weekStart = startOfWeek(nextDate);
    render();
  }
  if (action === 'calendar-next' || action === 'week-next') {
    const current = parseDate(state.calendarDate);
    const nextDate = state.calendarMode === 'month'
      ? new Date(current.getFullYear(), current.getMonth() + 1, 1)
      : addDays(current, 7);
    state.calendarDate = dateISO(nextDate);
    state.selectedCalendarDate = dateISO(nextDate);
    state.weekStart = startOfWeek(nextDate);
    render();
  }
  if (action === 'calendar-today' || action === 'week-today') {
    state.calendarDate = dateISO(today);
    state.selectedCalendarDate = dateISO(today);
    state.weekStart = startOfWeek(today);
    render();
  }
  if (action === 'book-resource') {
    state.bookingForm.resourceId = button.dataset.resourceId;
    state.bookingForm.date = state.availabilityDate;
    goTo('create');
  }
  if (action === 'confirm-alternative') confirmAlternative();
  if (action === 'refresh-registrations') loadRegistrations();
  if (action === 'refresh-organizer-activity') loadOrganizerActivity();
  if (action === 'export-timetable-pdf') exportTimetable('pdf');
  if (action === 'export-timetable-xlsx') exportTimetable('xlsx');
  if (action === 'refresh-booking-history') loadBookingHistory();
  if (action === 'clear-booking-history-filters') {
    const filters = { event: '', organizer: '', action: '', start_date: '', end_date: '' };
    loadBookingHistory(filters);
  }
  if (action === 'approve-registration') updateRegistration(button.dataset.userId, 'approve');
  if (action === 'reject-registration') updateRegistration(button.dataset.userId, 'reject');
  if (action === 'edit-resource') { state.editingResourceId = button.dataset.resourceId; state.resourceManagementError = ''; render(); }
  if (action === 'cancel-resource-edit') { state.editingResourceId = null; render(); }
  if (action === 'edit-equipment') { state.editingEquipmentId = button.dataset.equipmentId; state.equipmentFormError = ''; render(); }
  if (action === 'cancel-equipment-edit') { state.editingEquipmentId = null; render(); }
  if (action === 'clear-equipment-period') { state.adminEquipmentPeriod = {}; loadAdminResourceData(); }
  if (action === 'approve-equipment-request') decideEquipmentRequest(button.dataset.requestId, 'approve');
  if (action === 'reject-equipment-request') decideEquipmentRequest(button.dataset.requestId, 'reject');
  if (action === 'complete-equipment-request') decideEquipmentRequest(button.dataset.requestId, 'complete');
  if (action === 'cancel-equipment-request') decideEquipmentRequest(button.dataset.requestId, 'cancel');
}

async function submitConflictResolution(event) {
  event.preventDefault();
  if (!canViewConflictManagement(state.role)) return;
  const form = event.currentTarget;
  const conflictId = form.dataset.conflictId;
  if (state.conflictResolvingId === conflictId) return;
  const data = new FormData(form);
  state.conflictResolvingId = conflictId;
  const button = $('button[type="submit"]', form);
  if (button) button.disabled = true;
  try {
    const result = await api.resolveConflict(conflictId, {
      action_taken: String(data.get('action_taken') || '').trim(),
      resolution_details: String(data.get('resolution_details') || '').trim(),
      confirm_corrective_action: data.get('confirm_corrective_action') === 'true',
    });
    if (result?.status !== 'RESOLVED') throw new Error(result?.error || 'The backend did not confirm the conflict resolution.');
    showToast('Corrective action recorded and conflict resolved.', 'success');
    await loadConflictHistory();
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    showToast(errorMessage(error), 'warning');
    if (button) button.disabled = false;
  } finally {
    state.conflictResolvingId = null;
  }
}

async function updateRegistration(userId, decision) {
  if (state.role !== 'Admin') return;
  try {
    const result = decision === 'approve'
      ? await api.approveRegistration(userId)
      : await api.rejectRegistration(userId);
    const expectedStatus = decision === 'approve' ? 'Approved' : 'Rejected';
    if (result?.ok !== true || result.status !== expectedStatus) {
      throw new Error(result?.error || `The backend did not confirm that this registration was ${expectedStatus.toLowerCase()}.`);
    }
    showToast(`Student registration ${decision === 'approve' ? 'approved' : 'rejected'}.`, 'success');
    await loadRegistrations();
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    showToast(errorMessage(error), 'warning');
  }
}

function updateScheduleFilters() {
  state.scheduleFilters = {
    date: $('#bookings-date')?.value || '',
    resource_id: $('#bookings-resource')?.value || '',
  };
  loadSchedule(state.scheduleFilters);
}

async function exportTimetable(format) {
  if (!canExportTimetable(state.role) || state.timetableExportLoading) return;
  const startDate = String($('#timetable-export-start')?.value || '');
  const endDate = String($('#timetable-export-end')?.value || '');
  if (!startDate || !endDate || startDate > endDate) {
    state.timetableExportError = 'Choose a valid date range with the start date on or before the end date.';
    render();
    return;
  }
  const printWindow = format === 'pdf' ? window.open('', '_blank') : null;
  if (format === 'pdf' && !printWindow) {
    state.timetableExportError = 'Allow pop-ups for CAMPUSFLOW to prepare the printable PDF.';
    render();
    return;
  }
  state.timetableExportStartDate = startDate;
  state.timetableExportEndDate = endDate;
  state.timetableExportError = '';
  state.timetableExportLoading = format;
  render();
  try {
    if (format === 'pdf') {
      const result = await api.timetableExport({ start_date: startDate, end_date: endDate });
      printWindow.document.open();
      printWindow.document.write(timetablePrintDocument(result.bookings || [], result.start_date, result.end_date));
      printWindow.document.close();
      window.setTimeout(() => { printWindow.focus(); printWindow.print(); }, 250);
    } else {
      const result = await api.timetableExport({ start_date: startDate, end_date: endDate, format: 'xlsx' });
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = result.filename;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch (error) {
    if (format === 'pdf') printWindow?.close();
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.timetableExportError = errorMessage(error);
  } finally {
    state.timetableExportLoading = '';
    if (state.authenticated && state.view === 'timetable') render();
  }
}

async function refreshCurrentData() {
  await loadAll();
  if (state.view === 'bookings') await loadSchedule(state.scheduleFilters);
  if (state.view === 'my-bookings') await loadMyBookings();
  if (state.view === 'availability') await loadAvailability(state.availabilityDate);
  if (state.view === 'approvals') await loadRegistrations();
  if (state.view === 'organizer-management') await loadOrganizerActivity();
  if (state.view === 'scheduling-analytics') await loadSchedulingAnalytics();
  if (state.view === 'booking-history') await loadBookingHistory();
  if (state.view === 'resource-management') await loadAdminResourceData();
  if (state.view === 'equipment-requests') await loadOrganizerEquipmentData();
}

function rememberBookingForm() {
  const form = $('#booking-form');
  if (!form) return;
  const data = new FormData(form);
  state.bookingForm = Object.fromEntries(data.entries());
}

async function refreshResourceDetails() {
  const form = $('#booking-form');
  if (!form) return;
  const data = new FormData(form);
  const resourceId = String(data.get('resourceId') || '');
  const date = String(data.get('date') || '');
  const start = String(data.get('start') || '');
  const end = String(data.get('end') || '');
  const requestId = ++state.resourceAvailabilityRequestId;
  state.resourceAvailability = null;
  if (resourceId && date && start && end) {
    state.resourceAvailability = start >= end
      ? { error: 'Enter an end time later than the start time.' }
      : { loading: true };
  }
  const panel = $('#resource-details-panel');
  if (panel) panel.innerHTML = resourceDetailsPanel(resourceId);
  if (!resourceId || !date || !start || !end || start >= end) return;
  try {
    const result = await api.resourceAvailability(resourceId, { date, start, end });
    if (requestId !== state.resourceAvailabilityRequestId) return;
    state.resourceAvailability = result;
  } catch (error) {
    if (requestId !== state.resourceAvailabilityRequestId) return;
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.resourceAvailability = { error: `Availability could not be checked: ${errorMessage(error)}` };
  }
  const currentPanel = $('#resource-details-panel');
  if (currentPanel) currentPanel.innerHTML = resourceDetailsPanel(String($('#booking-form [name="resourceId"]')?.value || ''));
}

async function submitBooking(event) {
  event.preventDefault();
  if (state.bookingSubmitting) return;
  if (!['Admin', 'Organizer'].includes(state.role)) {
    state.bookingError = 'Sign in with an Admin or Organizer account to submit a booking request.';
    render();
    return;
  }
  const form = event.currentTarget;
  const data = new FormData(form);
  rememberBookingForm();
  if (data.get('end') <= data.get('start')) {
    state.bookingError = 'End time must be later than start time.';
    render();
    return;
  }
  const attendees = Number(data.get('attendees'));
  if (!Number.isInteger(attendees) || attendees < 1 || attendees > 10000) {
    state.bookingError = 'Enter a whole attendance number from 1 to 10000.';
    render();
    return;
  }
  const payload = {
    eventName: String(data.get('eventName') || '').trim(),
    resourceId: String(data.get('resourceId') || '').trim(),
    date: data.get('date'),
    start: data.get('start'),
    end: data.get('end'),
    attendees,
    priority: Number(data.get('priority') || 1),
    needs: String(data.get('needs') || '').trim(),
  };
  state.bookingError = '';
  state.bookingResult = null;
  state.pendingRequestId = null;
  state.selectedAlternative = null;
  state.bookingSubmitting = true;
  render();
  try {
    const created = await api.createRequest(payload);
    state.pendingRequestId = created.requestId;
    const check = await api.checkConflicts(created.requestId);
    if (check.status === 'OK') {
      completeBooking(await api.confirm(created.requestId));
    } else if (check.status === 'CONFLICT') {
      state.bookingResult = { kind: 'conflict', conflicts: check.conflicts || [], options: [], message: check.message || '' };
      const alternatives = await api.alternatives(created.requestId);
      state.bookingResult.options = alternatives.options || [];
      if (!state.bookingResult.options.length) state.bookingResult.message = alternatives.message || state.bookingResult.message;
    } else {
      state.bookingError = `Unexpected scheduler status: ${check.status || 'unknown'}. No booking was confirmed.`;
    }
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    if (error.status === 409 && error.body) {
      state.bookingResult = { kind: 'conflict', conflicts: error.body.conflicts || [], options: error.body.alternatives || [], message: error.body.reason || error.message };
    } else {
      state.bookingError = `${error.message}. No booking was confirmed.`;
    }
  } finally {
    state.bookingSubmitting = false;
    if (state.authenticated) render();
  }
}

async function confirmAlternative() {
  if (state.selectedAlternative == null || !state.pendingRequestId || state.bookingSubmitting) return;
  const option = state.bookingResult?.options?.[state.selectedAlternative];
  if (!option) return;
  state.bookingSubmitting = true;
  render();
  try {
    const result = await api.confirm(state.pendingRequestId, {
      resource_id: option.resource_id,
      date: option.date,
      start: option.start,
      end: option.end,
    });
    completeBooking(result);
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.bookingResult = {
      kind: 'conflict',
      conflicts: error.body?.conflicts || [],
      options: error.body?.alternatives || [],
      message: error.body?.reason || error.message,
    };
    state.selectedAlternative = null;
  } finally {
    state.bookingSubmitting = false;
    if (state.authenticated) render();
  }
}

function completeBooking(result) {
  if (result?.status !== 'CONFIRMED') {
    state.bookingError = `Booking not confirmed: ${result?.reason || 'The backend did not confirm the booking.'}`;
    return;
  }
  state.bookingResult = { kind: 'confirmed', bookingId: result.booking_id, resourceId: result.resource_id };
  state.bookingForm = {};
  state.pendingRequestId = null;
  state.selectedAlternative = null;
  showToast(`Booking ${result.booking_id} confirmed for resource ${result.resource_id}.`, 'success');
  loadAll();
}

async function cancelBooking(button) {
  if (!['Organizer', 'Admin'].includes(state.role)) return;
  const bookingId = button.dataset.bookingId;
  if (state.view === 'my-bookings') {
    const booking = state.myBookings.find((row) => String(row.booking_id) === bookingId);
    if (!canManageMyBooking(state.role, booking)) return;
  }
  const prompt = state.role === 'Admin' ? `Cancel booking #${bookingId} for the department?` : `Cancel booking #${bookingId}?`;
  if (!window.confirm(prompt)) return;
  button.disabled = true;
  button.textContent = 'Cancelling…';
  try {
    const result = state.view === 'my-bookings' ? await api.cancelMyBooking(bookingId) : await api.cancel(bookingId);
    if (result?.status !== 'CANCELLED') {
      throw new Error(result?.reason || `The backend did not confirm cancellation (${result?.status || 'unknown status'}).`);
    }
    showToast(`Booking #${bookingId} cancelled.`, 'success');
    await loadAll();
    if (state.view === 'bookings') await loadSchedule(state.scheduleFilters);
    if (state.view === 'my-bookings') await loadMyBookings();
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    showToast(errorMessage(error), 'warning');
    button.disabled = false;
    button.textContent = 'Cancel';
  }
}

async function submitBookingEdit(event) {
  event.preventDefault();
  if (state.editingBookingSubmitting || !state.editingBooking?.can_edit) return;
  const bookingId = state.editingBooking.booking_id;
  const form = new FormData(event.currentTarget);
  const equipment = {};
  try {
    const raw = String(form.get('equipment') || '').trim();
    if (raw) for (const entry of raw.split(',')) {
      const [id, quantity] = entry.trim().split(':');
      if (!id || !/^\d+$/.test(quantity || '') || Number(quantity) < 1) throw new Error('Equipment must use equipment:positive quantity pairs.');
      equipment[id.trim()] = Number(quantity);
    }
    state.editingBookingSubmitting = true;
    state.editingBookingError = '';
    render();
    const edit = state.view === 'my-bookings' ? api.editMyBooking : api.editBooking;
    await edit(bookingId, {
      eventName: String(form.get('eventName') || '').trim(),
      resourceId: form.get('resourceId'), date: form.get('date'), start: form.get('start'), end: form.get('end'),
      attendees: Number(form.get('attendees')),
      needs: String(form.get('needs') || '').trim(),
      equipment,
    });
    state.editingBooking = null;
    state.editingBookingError = '';
    showToast(`Booking #${bookingId} updated.`, 'success');
    await loadAll();
    await loadAvailability(state.availabilityDate);
    if (state.view === 'bookings') await loadSchedule(state.scheduleFilters);
    if (state.view === 'my-bookings') await loadMyBookings();
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    const alternatives = error.body?.alternatives || [];
    const suggestionText = alternatives.length
      ? ` Suggested alternatives: ${alternatives.map((item) => `${item.resource_id} on ${item.date}, ${item.start}–${item.end}`).join('; ')}.`
      : '';
    state.editingBookingError = `${errorMessage(error)}${suggestionText}`;
  } finally {
    state.editingBookingSubmitting = false;
    if (state.authenticated && ['bookings', 'my-bookings'].includes(state.view)) render();
  }
}

async function addResource(event) {
  event.preventDefault();
  if (state.role !== 'Admin' || state.resourceSubmitting) return;
  const form = event.currentTarget;
  const data = new FormData(form);
  state.resourceError = '';
  state.resourceSubmitting = true;
  render();
  try {
    const result = await api.addResource({
      name: String(data.get('name') || '').trim(),
      type: String(data.get('type') || '').trim(),
      capacity: Number(data.get('capacity')),
      facilities: [
        ...String(data.get('facilities') || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean),
        ...data.getAll('room_equipment'),
      ],
    });
    if (result?.status !== 'SAVED') throw new Error(result?.reason || 'The backend did not confirm that the resource was saved.');
    state.resourceError = '';
    showToast(`Resource ${result.resource_id ? `#${result.resource_id} ` : ''}added to the inventory.`, 'success');
    await loadAll();
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.resourceError = error.status === 403 ? 'Only Admin accounts can add resources.' : error.message;
  } finally {
    state.resourceSubmitting = false;
    if (state.authenticated) render();
  }
}

async function saveResourceEdit(event) {
  event.preventDefault();
  if (state.role !== 'Admin' || !state.editingResourceId) return;
  const data = new FormData(event.currentTarget);
  try {
    const result = await api.updateResource(state.editingResourceId, {
      name: String(data.get('name') || '').trim(), type: String(data.get('type') || '').trim(),
      capacity: Number(data.get('capacity')),
      facilities: [
        ...String(data.get('facilities') || '').split(',').map((item) => item.trim()).filter(Boolean),
        ...data.getAll('room_equipment'),
      ],
      status: data.get('status'),
    });
    if (result?.status !== 'UPDATED') throw new Error('The backend did not confirm this resource update.');
    showToast('Resource updated.', 'success');
    state.editingResourceId = null;
    await loadAll();
    await loadAdminResourceData();
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.resourceManagementError = errorMessage(error);
    render();
  }
}

async function saveEquipment(event) {
  event.preventDefault();
  if (state.role !== 'Admin' || state.equipmentFormSubmitting) return;
  const editing = Boolean(state.editingEquipmentId);
  const data = new FormData(event.currentTarget);
  const details = {
    name: String(data.get('name') || '').trim(),
    total_qty: Number(data.get('total_qty')),
    ...(editing ? { status: data.get('status') } : {}),
  };
  state.equipmentFormSubmitting = true;
  state.equipmentFormError = '';
  render();
  try {
    const result = editing
      ? await api.updateEquipment(state.editingEquipmentId, details)
      : await api.addEquipment(details);
    if (!['UPDATED', 'SAVED'].includes(result?.status)) throw new Error('The backend did not confirm the equipment change.');
    showToast(editing ? 'Equipment inventory updated.' : 'Equipment added to inventory.', 'success');
    state.editingEquipmentId = null;
    await loadAdminResourceData();
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.equipmentFormError = errorMessage(error);
  } finally {
    state.equipmentFormSubmitting = false;
    if (state.authenticated && state.view === 'resource-management') render();
  }
}

async function updateAdminEquipmentPeriod(event) {
  event.preventDefault();
  if (state.role !== 'Admin') return;
  const data = new FormData(event.currentTarget);
  const interval = { date: data.get('date'), start: data.get('start'), end: data.get('end') };
  if (Object.values(interval).some(Boolean) && !Object.values(interval).every(Boolean)) {
    state.resourceManagementError = 'Choose the date, start time, and end time together to check available stock.';
    render();
    return;
  }
  state.adminEquipmentPeriod = Object.values(interval).every(Boolean) ? interval : {};
  await loadAdminResourceData();
}

function rememberEquipmentRequestForm() {
  const form = $('#equipment-request-form');
  if (form) state.equipmentRequestForm = Object.fromEntries(new FormData(form).entries());
}

async function submitEquipmentRequest(event) {
  event.preventDefault();
  if (state.role !== 'Organizer' || state.equipmentRequestSubmitting) return;
  const data = new FormData(event.currentTarget);
  state.equipmentRequestForm = Object.fromEntries(data.entries());
  state.equipmentRequestSubmitting = true;
  state.equipmentRequestMessage = '';
  render();
  try {
    const result = await api.createEquipmentRequest({
      equipment_id: data.get('equipment_id'), quantity: Number(data.get('quantity')),
      date: data.get('date'), start: data.get('start'), end: data.get('end'),
      purpose: String(data.get('purpose') || '').trim(),
    });
    if (result?.status !== 'Pending') throw new Error('The backend did not confirm the request was submitted.');
    state.equipmentRequestForm = {};
    state.equipmentRequestMessage = 'Equipment request submitted. It remains pending until an Admin reviews availability.';
    showToast('Equipment request submitted for Admin review.', 'success');
    await loadOrganizerEquipmentData();
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    state.equipmentRequestMessage = errorMessage(error);
  } finally {
    state.equipmentRequestSubmitting = false;
    if (state.authenticated && state.view === 'equipment-requests') render();
  }
}

async function decideEquipmentRequest(requestId, decision) {
  if (decision !== 'cancel' && state.role !== 'Admin') return;
  if (decision === 'cancel' && !['Organizer', 'Admin'].includes(state.role)) return;
  try {
    if (decision === 'cancel' && !window.confirm(`Cancel equipment request #${requestId}?`)) return;
    let result;
    if (decision === 'approve') result = await api.approveEquipmentRequest(requestId);
    if (decision === 'complete') result = await api.completeEquipmentRequest(requestId);
    if (decision === 'cancel') result = await api.cancelEquipmentRequest(requestId);
    if (decision === 'reject') {
      const reason = window.prompt('Enter a reason for rejecting this equipment request:');
      if (reason == null) return;
      if (!reason.trim()) return showToast('A rejection reason is required.', 'warning');
      result = await api.rejectEquipmentRequest(requestId, reason.trim());
    }
    if (!result || !['APPROVED', 'REJECTED', 'COMPLETED', 'CANCELLED'].includes(result.status)) {
      throw new Error(result?.reason || 'The backend did not confirm this request update.');
    }
    if (result.status === 'APPROVED') showToast(`Request approved. ${result.available_qty} unit(s) remain for this period.`, 'success');
    else showToast(`Equipment request ${result.status.toLowerCase()}.`, 'success');
    if (state.role === 'Admin') await loadAdminResourceData();
    else await loadOrganizerEquipmentData();
  } catch (error) {
    if (error.status === 401) return setLoggedOut(authFailureMessage(error));
    showToast(errorMessage(error), 'warning');
    if (state.role === 'Admin') await loadAdminResourceData();
  }
}

function renderLogin() {
  appShell.hidden = true;
  loginScreen.hidden = false;
  $('#login-error').textContent = state.authMessage;
  const selected = Boolean(state.loginRole);
  $('#portal-selection').hidden = selected;
  $('#portal-login').hidden = !selected;
  const organizerSelected = state.loginRole === 'Organizer';
  const registrationToggle = $('#registration-toggle');
  const registrationPanel = $('#registration-panel');
  registrationToggle.hidden = !organizerSelected;
  if (!organizerSelected) {
    registrationPanel.hidden = true;
    $('#login-form').hidden = false;
    registrationToggle.textContent = 'New student? Register here';
  }
  if (!selected) return;
  const admin = state.loginRole === 'Admin';
  $('#login-heading').textContent = admin ? 'Admin Login' : 'Organizer Login';
  $('#login-intro').textContent = admin
    ? 'College staff and lab instructors. Sign in with your department account.'
    : 'Students and event organizers. Sign in with your approved college account.';
}

$('#login-as-admin').addEventListener('click', () => {
  state.loginRole = 'Admin';
  state.authMessage = '';
  renderLogin();
});
$('#login-as-organizer').addEventListener('click', () => {
  state.loginRole = 'Organizer';
  state.authMessage = '';
  renderLogin();
});
$('#back-to-portals').addEventListener('click', () => {
  state.loginRole = null;
  state.authMessage = '';
  $('#login-form').reset();
  $('#login-password').type = 'password';
  $('#toggle-password').textContent = 'Show';
  $('#toggle-password').setAttribute('aria-label', 'Show password');
  $('#toggle-password').setAttribute('aria-pressed', 'false');
  renderLogin();
});
$('#toggle-password').addEventListener('click', () => {
  const password = $('#login-password');
  const showing = password.type === 'password';
  password.type = showing ? 'text' : 'password';
  $('#toggle-password').textContent = showing ? 'Hide' : 'Show';
  $('#toggle-password').setAttribute('aria-label', showing ? 'Hide password' : 'Show password');
  $('#toggle-password').setAttribute('aria-pressed', String(showing));
});
$('#registration-toggle').addEventListener('click', () => {
  const panel = $('#registration-panel');
  const opening = panel.hidden;
  panel.hidden = !opening;
  $('#login-form').hidden = opening;
  $('#registration-toggle').textContent = opening ? 'Back to sign in' : 'New student? Register here';
  $('#registration-message').textContent = '';
  $('#registration-message').classList.remove('form-success');
});

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const username = String(data.get('username') || '').trim();
  const password = String(data.get('password') || '');
  const submit = $('button[type="submit"]', form);
  state.authMessage = '';
  $('#login-error').textContent = '';
  submit.disabled = true;
  submit.textContent = 'Signing in…';
  try {
    const response = await api.login({ username, password, role: state.loginRole });
    if (response?.ok !== true || !['Admin', 'Organizer'].includes(response.role)) throw new Error('The scheduler returned an unsupported account role.');
    state.authGeneration += 1;
    state.authenticated = true;
    state.role = response.role;
    state.username = response.username || username.toLowerCase();
    state.email = response.email || username;
    setExpectedIdentity(state.role, state.username);
    state.authMessage = '';
    const requestedView = location.hash.slice(1);
    state.view = resolveView(requestedView, response.role);
    startOrganizerHeartbeat();
    render();
    await loadAll();
  } catch (error) {
    state.authMessage = error.status === 403 ? error.message : error.status === 401 ? 'Username, password, or selected login type is incorrect. Please try again.' : error.message || 'Could not reach the scheduling service. Check your connection and try again.';
    renderLogin();
  } finally {
    $('input[name="password"]', form).value = '';
    submit.disabled = false;
    submit.textContent = 'Sign In';
  }
});

$('#registration-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const message = $('#registration-message');
  const submit = $('button[type="submit"]', form);
  message.textContent = '';
  message.classList.remove('form-success');
  submit.disabled = true;
  try {
    const result = await api.registerStudent({
      name: String(data.get('name') || '').trim(),
      email: String(data.get('email') || '').trim(),
      password: String(data.get('password') || ''),
    });
    message.textContent = result.message || 'Registration submitted. Admin approval is required before Organizer login.';
    message.classList.add('form-success');
    form.reset();
  } catch (error) {
    message.textContent = error.message || 'Could not submit registration. Check your connection and try again.';
  } finally {
    submit.disabled = false;
  }
});

$('#logout-button').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  button.innerHTML = `${icon('logout', 16)} Signing out…`;
  try {
    await logoutAfterServerConfirmation(api.logout, () => {
      state.view = 'dashboard';
      history.replaceState(null, '', '#dashboard');
      setLoggedOut('You are signed out.');
    });
  } catch (error) {
    showToast(logoutFailureMessage(error), 'warning');
  } finally {
    button.disabled = false;
    button.innerHTML = `${icon('logout', 16)} Log out`;
  }
});

$('#refresh-button').addEventListener('click', refreshCurrentData);
$('#collapse-sidebar').addEventListener('click', () => {
  const collapsed = appShell.classList.toggle('sidebar-collapsed');
  $('#collapse-sidebar').setAttribute('aria-expanded', String(!collapsed));
  $('#collapse-sidebar').setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
});
$('#mobile-menu').addEventListener('click', () => appShell.classList.toggle('sidebar-open'));
$('#sidebar-overlay').addEventListener('click', () => appShell.classList.remove('sidebar-open'));
$('#sidebar-brand').addEventListener('click', (event) => { event.preventDefault(); goTo('dashboard'); });
document.querySelectorAll('.nav-link[data-view]').forEach((link) => link.addEventListener('click', (event) => {
  event.preventDefault();
  goTo(link.dataset.view);
}));
$('#help-button').addEventListener('click', () => showToast('For scheduling support, contact your department administrator.', 'info'));
$('#profile-button').addEventListener('click', () => showToast(`Signed in as ${state.role}.`, 'info'));

function initialView() {
  const requested = location.hash.slice(1);
  return ['dashboard', 'create', 'availability', 'timetable', 'bookings', 'my-bookings', 'resource-management', 'equipment-requests', 'approvals', 'organizer-management', 'scheduling-analytics', 'booking-history', 'conflict-management', 'requests', 'people'].includes(requested) ? requested : 'dashboard';
}

function resolveView(requested, role) {
  if (['resource-management', 'approvals', 'organizer-management', 'scheduling-analytics', 'booking-history', 'conflict-management'].includes(requested) && role !== 'Admin') return 'dashboard';
  if (requested === 'equipment-requests' && role !== 'Organizer') return 'dashboard';
  if (requested === 'my-bookings' && !canViewMyBookings(role)) return 'dashboard';
  return initialView() === requested ? requested : 'dashboard';
}

async function restoreSession() {
  const generation = state.authGeneration;
  try {
    const activeSession = await api.session();
    if (generation !== state.authGeneration) return;
    if (!activeSession?.ok || !['Admin', 'Organizer'].includes(activeSession.role)) return;
    state.authGeneration += 1;
    state.authenticated = true;
    state.role = activeSession.role;
    state.username = activeSession.username;
    state.email = activeSession.email;
    state.authMessage = '';
    state.view = resolveView(initialView(), activeSession.role);
    setExpectedIdentity(state.role, state.username);
    startOrganizerHeartbeat();
    render();
    await loadAll();
  } catch (error) {
    if (generation !== state.authGeneration) return;
    if (error.status === 401) {
      state.authMessage = error.body?.error && error.body.error !== 'Login required'
        ? authFailureMessage(error) : '';
      renderLogin();
      return;
    }
    state.authMessage = 'Could not verify the saved session. Sign in to continue.';
    renderLogin();
  }
}

state.view = initialView();
renderLogin();
restoreSession();
