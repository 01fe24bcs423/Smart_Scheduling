export function canViewBookingHistory(role) {
  return role === 'Admin';
}

export function auditChangeRows(entry) {
  const changes = entry?.changes || {};
  if (changes.fields && typeof changes.fields === 'object') {
    return Object.entries(changes.fields).map(([field, values]) => ({
      field,
      previous: values?.previous,
      updated: values?.updated,
    }));
  }
  if (entry?.action === 'Created') {
    return Object.entries(changes.updated || {}).map(([field, updated]) => ({ field, previous: '—', updated }));
  }
  if (entry?.action === 'Cancelled') {
    return [
      ...Object.entries(changes.previous || {}).map(([field, previous]) => ({ field, previous, updated: '—' })),
      { field: 'status', previous: 'Confirmed', updated: changes.updated?.status || 'Cancelled' },
    ];
  }
  return [];
}
