export function canViewMyBookings(role) {
  return role === 'Organizer';
}

export function visibleMyBookings(role, bookings = []) {
  if (!canViewMyBookings(role)) return [];
  return bookings.filter((booking) => booking.can_edit === true);
}

export function canManageMyBooking(role, booking) {
  return canViewMyBookings(role)
    && booking?.can_edit === true
    && String(booking.status || '').toLowerCase() === 'confirmed';
}

export function canManageAllBooking(role, booking) {
  return role === 'Admin'
    && String(booking?.status || '').toLowerCase() === 'confirmed';
}

export function canShowBookingActions(role, organizerOnly = false) {
  return role === 'Admin' || (organizerOnly && role === 'Organizer');
}
