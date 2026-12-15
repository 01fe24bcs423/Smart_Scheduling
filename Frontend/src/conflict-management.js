export function canViewConflictManagement(role) {
  return role === 'Admin';
}

export function conflictCounts(conflicts = []) {
  return {
    total: conflicts.length,
    open: conflicts.filter((item) => item.resolution_status === 'Open').length,
    resolved: conflicts.filter((item) => item.resolution_status === 'Resolved').length,
  };
}

export function filterConflicts(conflicts = [], status = 'All') {
  if (status === 'Open' || status === 'Resolved') {
    return conflicts.filter((item) => item.resolution_status === status);
  }
  return [...conflicts];
}
