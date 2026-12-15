export function canViewEquipmentRequests(role) {
  return role === 'Organizer';
}

export function equipmentAvailabilityText(item) {
  const total = Number(item?.total_qty || 0);
  if (item?.available_qty == null) return `${total} in inventory · choose a period to check availability`;
  return `${Number(item.available_qty)} available of ${total}`;
}

export function equipmentRequestStatusMessage(request) {
  if (request?.decision_reason) return String(request.decision_reason);
  return ({
    Pending: 'Waiting for Admin review.',
    Approved: 'Approved and reserved for the requested period.',
    Rejected: 'Not approved. Review the Admin reason below.',
    Completed: 'Returned and allocation released.',
    Cancelled: 'Cancelled and allocation released.',
  })[request?.status] || 'Status update unavailable.';
}
