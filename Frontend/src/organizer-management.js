export function canViewOrganizerManagement(role) {
  return role === 'Admin';
}

export function filterOrganizers(organizers, { search = '', accountStatus = '' } = {}) {
  const query = String(search).trim().toLocaleLowerCase();
  return organizers.filter((organizer) => {
    const username = String(organizer.username || '').toLocaleLowerCase();
    const email = String(organizer.email || '').toLocaleLowerCase();
    return (!query || username.includes(query) || email.includes(query))
      && (!accountStatus || organizer.account_status === accountStatus);
  });
}
