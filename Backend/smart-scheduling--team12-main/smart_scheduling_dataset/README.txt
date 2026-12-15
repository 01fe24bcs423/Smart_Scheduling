SMART SCHEDULING DEMO DATASET
Version: 1.0
Prepared: 24 November 2026

PURPOSE
Synthetic demonstration and test data for a college Smart Scheduling & Conflict Resolution System.
These are fictional records, not real student, faculty, or institutional data.

FILES
- resources.csv: sample rooms/labs and their capacity/facilities
- users.csv: demo Admin and Organizer accounts
- events.csv: sample college events
- bookings.csv: confirmed bookings linked to events and resources
- test_scenarios.csv: test inputs and expected outcomes; this is not a database table

SCHEMA ALIGNMENT
The first four CSV files use the column names reported for the project's E2 SQLite tables:
users(user_id, name, email, password_hash, role)
events(event_id, organizer_id, title, type, expected_attendance, priority, status)
resources(resource_id, name, type, capacity, facilities, status)
bookings(booking_id, event_id, resource_id, date, start_time, end_time, status)

IMPORTANT IMPORT NOTES
1. Do not import these records into the team's existing database directly.
2. First create a separate copy/temporary demo SQLite database and test the import there.
3. Resource IDs use the DEMO- prefix to avoid colliding with existing seeded IDs such as R01-R04.
4. facilities is a comma-separated text value in this CSV. Check the actual E2 storage/serialization format before importing; convert it if needed.
5. The app's API may create event and booking records through its own workflow. Do not bypass E1/E2 constraints without checking the code.
6. Test scenario rows are test inputs, not rows for users/events/resources/bookings.

DEMO LOGIN ACCOUNTS
Admin: admin.demo@campus.test
Password: AdminDemo123!

Organizer accounts:
aarav.organizer@campus.test
ananya.organizer@campus.test
rohan.organizer@campus.test
meera.organizer@campus.test
Password for each: OrgDemo123!

The password_hash values are PBKDF2-SHA256 hashes intended for Werkzeug-compatible password verification.
Confirm the project's password verification method before using these accounts. If the application uses a different hashing method or seed-account workflow, keep its existing demo accounts and do not import these user rows yet.

DATE/TIME
Sample bookings use dates in December 2026 and 24-hour HH:MM time strings.
All booking rows are designed not to overlap on the same resource. Conflict and capacity failures are represented in test_scenarios.csv.

SAFE WORKFLOW
Inspect actual E2 schema and constraints, import into a separate demo database, run tests, and only then decide whether these records should be used in a demonstration environment.
