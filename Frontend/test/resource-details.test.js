import test from 'node:test';
import assert from 'node:assert/strict';
import { availabilityLabel, resourceFacilities, selectedResourceDetails } from '../src/resource-details.js';

const resources = [
  {
    resource_id: 'R01', name: 'Computer Lab 1', capacity: 60,
    equipment: [{ equipment_id: 'projector', name: 'Projector' }],
    facilities: ['computers', 'projector'], features: ['computers'],
  },
  {
    resource_id: 'R03', name: 'Seminar Hall', capacity: 120,
    equipment: [
      { equipment_id: 'microphone', name: 'Microphone' },
      { equipment_id: 'projector', name: 'Projector' },
    ],
    facilities: ['microphone', 'projector'], features: [],
  },
];

test('room facility labels accept arrays or comma-separated API text', () => {
  assert.deepEqual(resourceFacilities([' computers ', 'projector']), ['computers', 'projector']);
  assert.deepEqual(resourceFacilities('computers, projector'), ['computers', 'projector']);
  assert.deepEqual(resourceFacilities(null), []);
});

test('selected resource details follow the selected room and preserve backend equipment and features', () => {
  assert.deepEqual(selectedResourceDetails(resources, 'R01'), {
    resourceId: 'R01', name: 'Computer Lab 1', capacity: 60,
    equipment: [{ equipment_id: 'projector', name: 'Projector' }], facilities: ['computers'],
  });
  assert.deepEqual(selectedResourceDetails(resources, 'R03'), {
    resourceId: 'R03', name: 'Seminar Hall', capacity: 120,
    equipment: [
      { equipment_id: 'microphone', name: 'Microphone' },
      { equipment_id: 'projector', name: 'Projector' },
    ], facilities: [],
  });
  assert.equal(selectedResourceDetails(resources, ''), null);
});

test('resource availability detail has clear unchecked, loading, checked, and error states', () => {
  assert.equal(availabilityLabel(null), 'Choose a date and time to check availability.');
  assert.equal(availabilityLabel({ loading: true }), 'Checking this date and time…');
  assert.equal(availabilityLabel({ status: 'Already booked' }), 'Already booked');
  assert.equal(availabilityLabel({ error: 'Availability unavailable' }), 'Availability unavailable');
});
