CAMPUSFLOW CORRECTED COMPLETE DEMO DATASET

This is a corrected staging package. It is not a database dump and has NOT
been imported. The six CSV/text files retain external staging IDs and should
be reviewed before any import.

FILES AND ROW COUNTS
- resources.csv: 14 resources
- users.csv: 8 demo users (1 Admin, 7 Organizers)
- events.csv: 18 events
- bookings.csv: 18 confirmed baseline bookings
- test_scenarios.csv: 12 structured validation/workflow scenarios
- README.txt: this guide

CORRECTIONS MADE
- Resource IDs in resource_id use the collision-safe CSDS-R01 through CSDS-R14
  namespace. source_resource_id retains the original R01 through R14 IDs.
- bookings.csv uses the new resource_id values and retains each source resource
  reference. BK009 was moved from source R03 (which has no mic) to CSDS-R09;
  its source_resource_id remains R03 to document the correction.
- BK014 remains in the workshop room; display was added to that room's facilities
  because the event requires a display.
- All equipment names are canonical lower-case tags. Facilities and required
  facilities are comma-separated to match the E1/E2 facility parsing convention.
- User names, emails, roles, external user IDs and demo_password values are kept
  exactly as provided. No password hashes have been invented.

STAGING FILE SHAPES
resources.csv:
  resource_id,source_resource_id,name,type,capacity,facilities,status
  resource_id is the safe dataset resource key; source_resource_id is the
  original external resource ID. E2 resource_id is TEXT, so the namespaced ID
  can be used for a new resource, subject to a destination uniqueness check.

users.csv:
  user_id,name,email,role,demo_password
  user_id is an external U### key, not E2's integer user_id. Do not write
  demo_password into password_hash. Call the existing auth.register() for a
  new user so the project's scrypt hashing is used, then map U### to the
  generated integer user_id. Never replace an existing user or password.

events.csv:
  event_id,organizer_user_id,organizer_name,title,type,expected_attendance,
  priority,date,start_time,end_time,required_facilities
  event_id is an external EV## key; organizer_user_id is an external U### key.
  E2 expects integer event_id and organizer_id values. Create events through
  E2's event function and record EV## -> generated event_id and U### -> generated
  user_id mappings. E2's events table does not store date, time or required
  facilities; date/time belongs to bookings and required facilities are needed
  for validation/conflict checks during import. Preserve that requirement data
  in the import manifest if it must remain available after booking creation.

bookings.csv:
  booking_id,event_id,resource_id,source_resource_id,date,start_time,end_time,status
  booking_id (BK###) and event_id (EV##) are external keys. Map event_id to the
  generated integer E2 event_id. resource_id is the safe CSDS resource key;
  source_resource_id retains the original R##. Do not insert BK### into E2's
  integer booking_id. Use the existing E2 booking/commit function or the E1-E5
  workflow so foreign keys, availability and booking status are checked.

test_scenarios.csv:
  Each row includes role/action, resource, date/time, attendance, required
  facilities and expected HTTP/E3/E4/E5 outcomes. Pipe (|) separates multiple
  expected conflict types or alternative resource IDs. Permission scenarios
  leave booking-only fields empty. Run confirmation scenarios against a
  disposable database copy because confirmation writes a booking.

FACILITY TAGS
- Canonical AV tags: projector, mic, speaker.
- Other canonical tags used: computers, display, whiteboard, smart_board, wifi,
  video_conferencing, podium, stage, lighting, power_outlets, electronics_kits,
  printer_3d, workbenches, oscilloscopes, multimeters, exhaust_fan, tool_kits,
  camera and tripod.
- E1/E2 compare facility tags as exact lower-case strings. Parse the CSV's
  comma-separated fields into lists. Do not use semicolon-separated values or
  quantity variants such as 2_wireless_mics / 60_computers; those will not match
  the canonical request tags.

VALIDATION SUMMARY
- All resource, event, organizer and booking references resolve in these files.
- All dates are YYYY-MM-DD; times are valid HH:MM and end after start.
- All 18 baseline bookings fit resource capacity and equipment requirements.
- No same-resource baseline bookings overlap.
- The structured scenarios include equipment, capacity and time conflicts,
  successful bookings, alternatives, validation errors and role permissions.

EXISTING DATABASE SAFETY
The currently inspected smart_scheduling_dataset/demo_data.db has an existing
resource ID R01, so the original source IDs would collide. The CSDS-R## IDs
avoid that resource collision. The current database also already contains
these five email addresses:
  admin.demo@campus.test
  aarav.organizer@campus.test
  ananya.organizer@campus.test
  meera.organizer@campus.test
  rohan.organizer@campus.test
Do not import those rows over existing accounts. Their names/identities must be
reconciled by an authorized Admin first. If an email belongs to a different
person, stop and obtain a distinct approved demo email; do not alter the
existing account or its credential. This package is therefore not safe for a
blind merge into the current demo_data.db.

SAFE IMPORT CHECKLIST (NOT PERFORMED)
1. Make a SQLite backup and import into a separate staging copy first.
2. Verify destination resource IDs and user emails before inserting anything.
3. Resolve user email collisions without replacing existing accounts or hashes.
4. Register only new users with auth.register(); respect the current approval
   policy and obtain Admin approval for Organizer accounts as required.
5. Build explicit maps for U### -> integer user_id, EV## -> integer event_id,
   and BK### -> generated integer booking_id. Resource IDs use CSDS-R##.
6. Validate the requirements in events.csv against canonical resource facility
   tags before committing each booking. Use E1/E3/E4/E5 or the existing E2
   booking function; do not bypass conflict/availability checks.
7. Compare row counts, foreign keys, capacities, facilities and booking status
   in the staging copy. Only then plan any separately approved deployment.

No source code or database was changed while preparing this corrected dataset.
