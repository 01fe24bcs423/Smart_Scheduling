export function selectedResourceDetails(resources, resourceId) {
  const resource = (resources || []).find((item) => String(item.resource_id) === String(resourceId));
  if (!resource) return null;
  return {
    resourceId: resource.resource_id,
    name: resource.name,
    capacity: resource.capacity,
    equipment: Array.isArray(resource.equipment) ? resource.equipment : [],
    facilities: resourceFacilities(Array.isArray(resource.features) ? resource.features : resource.facilities),
  };
}

export function resourceFacilities(value) {
  const entries = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  return entries.map((item) => String(item).trim()).filter(Boolean);
}

export function availabilityLabel(result) {
  if (!result) return 'Choose a date and time to check availability.';
  if (result.loading) return 'Checking this date and time…';
  if (result.error) return result.error;
  return result.status || 'Availability not checked';
}
