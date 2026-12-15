import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { api } from '../src/api.js';
import { canViewEquipmentRequests, equipmentAvailabilityText, equipmentRequestStatusMessage } from '../src/equipment-requests.js';

test('Equipment Requests is visible only to Organizers and stock is not described as available without a period check', () => {
  assert.equal(canViewEquipmentRequests('Organizer'), true);
  assert.equal(canViewEquipmentRequests('Admin'), false);
  assert.equal(equipmentAvailabilityText({ total_qty: 4, available_qty: null }),
    '4 in inventory · choose a period to check availability');
  assert.equal(equipmentAvailabilityText({ total_qty: 4, available_qty: 1 }), '1 available of 4');
  assert.equal(equipmentRequestStatusMessage({ status: 'Approved' }), 'Approved and reserved for the requested period.');
  assert.equal(equipmentRequestStatusMessage({ status: 'Rejected', decision_reason: 'Not needed' }), 'Not needed');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /data-view="equipment-requests" data-role-only="Organizer"/);
});

test('equipment and resource management calls use authenticated APIs and separate Admin routes', async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify({ status: 'UPDATED' }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    await api.adminResources();
    await api.adminEquipment();
    await api.updateResource('R01', { name: 'Lab' });
    await api.updateEquipment('microphone', { total_qty: 3 });
    await api.equipmentRequests();
    await api.createEquipmentRequest({ equipment_id: 'microphone', quantity: 1 });
    await api.approveEquipmentRequest(2);
    await api.rejectEquipmentRequest(2, 'No stock');
    await api.completeEquipmentRequest(2);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(calls.map((call) => call.url), [
    '/api/admin/resources', '/api/admin/equipment', '/api/resources/R01',
    '/api/equipment/microphone', '/api/equipment-requests', '/api/equipment-requests',
    '/api/equipment-requests/2/approve', '/api/equipment-requests/2/reject',
    '/api/equipment-requests/2/complete',
  ]);
  assert.ok(calls.every((call) => call.options.credentials === 'include'));
});
