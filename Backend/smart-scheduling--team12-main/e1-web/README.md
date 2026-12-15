E1 - Event Creation & Web Interface (Ganesh)

## CampusFlow accounts and roles

- The local demo seed creates `admin@kletech.ac.in` with the initial demo password `admin@123` if that account is missing. The password is stored as a scrypt hash.
- Students submit `POST /register` with a name, `@kletech.ac.in` email, and an individual password (at least 6 characters). The server hashes the password with scrypt, assigns the Organizer role, and keeps the account Pending until approved.
- Admins use `GET /api/registrations` and `POST /api/registrations/<user_id>/approve` or `/reject` to review pending registrations.
- Login requires the selected role in the JSON body (`Admin` or `Organizer`) and rejects a role that does not match the stored account. Pending students cannot log in.
- Existing users are retained by the additive E2 migration and treated as Approved, so existing demo data remains usable.
- No public route creates an Admin. For a department-managed account, disable demo seeding (`SEED_DEMO=false`) and run the Flask CLI command `flask --app app:create_app create-admin` from `e1-web`; it prompts for an Admin name, college email, and password.

The seeded Admin credential is for local project demonstrations only. Set `SEED_DEMO=false` and create controlled Admin accounts before using real college accounts.
