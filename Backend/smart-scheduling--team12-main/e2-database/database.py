"""E2 - Resource Checking & Data Consistency (Siddharth).

Design reference: Sprint 1 section 4.15 (ER diagram, tables), 4.18 (indexed
lookup, ACID transaction, UNIQUE(resource, date, start)) and 4.20 (backup).
Uses SQLite from the Python standard library - nothing to install.
"""
import sqlite3
import re
import json
from io import BytesIO
from collections import Counter
from zipfile import ZIP_DEFLATED, ZipFile
from xml.sax.saxutils import escape
from facilities import clean_facilities, normalize_facilities

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    user_id       INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    username      TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('Admin', 'Organizer')),
    account_status TEXT NOT NULL DEFAULT 'Approved'
        CHECK (account_status IN ('Pending', 'Approved', 'Rejected'))
);
CREATE TABLE IF NOT EXISTS events (
    event_id            INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id        INTEGER REFERENCES users(user_id),
    title               TEXT NOT NULL,
    type                TEXT,
    expected_attendance INTEGER NOT NULL CHECK (expected_attendance > 0),
    priority            INTEGER NOT NULL DEFAULT 1,
    required_facilities TEXT NOT NULL DEFAULT '',
    status              TEXT NOT NULL DEFAULT 'Requested'
);
CREATE TABLE IF NOT EXISTS resources (
    resource_id TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    type        TEXT NOT NULL,
    capacity    INTEGER NOT NULL CHECK (capacity > 0),
    facilities  TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL DEFAULT 'Active'
);
CREATE TABLE IF NOT EXISTS equipment (
    equipment_id TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    total_qty    INTEGER NOT NULL CHECK (total_qty >= 0),
    status       TEXT NOT NULL DEFAULT 'Active'
);
CREATE TABLE IF NOT EXISTS bookings (
    booking_id  INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id    INTEGER NOT NULL REFERENCES events(event_id),
    resource_id TEXT NOT NULL REFERENCES resources(resource_id),
    date        TEXT NOT NULL,
    start_time  TEXT NOT NULL,
    end_time    TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'Confirmed',
    UNIQUE (resource_id, date, start_time)
);
CREATE TABLE IF NOT EXISTS organizer_sessions (
    session_id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(user_id),
    last_login_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_active_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    invalidated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_organizer_sessions_user_active
    ON organizer_sessions(user_id, last_active_at DESC);
CREATE TABLE IF NOT EXISTS booking_equipment (
    booking_id   INTEGER NOT NULL REFERENCES bookings(booking_id),
    equipment_id TEXT NOT NULL REFERENCES equipment(equipment_id),
    quantity     INTEGER NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (booking_id, equipment_id)
);
CREATE TABLE IF NOT EXISTS equipment_requests (
    request_id INTEGER PRIMARY KEY AUTOINCREMENT,
    organizer_id INTEGER NOT NULL REFERENCES users(user_id),
    equipment_id TEXT NOT NULL REFERENCES equipment(equipment_id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    request_date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    purpose TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending'
        CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Completed', 'Cancelled')),
    decision_reason TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_by INTEGER REFERENCES users(user_id)
);
CREATE INDEX IF NOT EXISTS idx_equipment_requests_allocation
    ON equipment_requests(equipment_id, request_date, status, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_equipment_requests_owner
    ON equipment_requests(organizer_id, created_at DESC);
CREATE TABLE IF NOT EXISTS conflict_history (
    conflict_id       INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id          INTEGER NOT NULL REFERENCES events(event_id),
    event_name        TEXT NOT NULL,
    resource_id       TEXT NOT NULL,
    resource_name     TEXT NOT NULL,
    conflict_date     TEXT NOT NULL,
    start_time        TEXT NOT NULL,
    end_time          TEXT NOT NULL,
    reasons_json      TEXT NOT NULL,
    resolution_status TEXT NOT NULL DEFAULT 'Open'
        CHECK (resolution_status IN ('Open', 'Resolved')),
    resolution_note   TEXT,
    detected_at       TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resolved_at       TEXT,
    UNIQUE (event_id, resource_id, conflict_date, start_time, end_time)
);
CREATE INDEX IF NOT EXISTS idx_conflict_history_detected
    ON conflict_history(detected_at DESC);
CREATE TABLE IF NOT EXISTS conflict_resolution_history (
    resolution_id INTEGER PRIMARY KEY AUTOINCREMENT,
    conflict_id INTEGER NOT NULL REFERENCES conflict_history(conflict_id) ON DELETE RESTRICT,
    admin_user_id INTEGER NOT NULL REFERENCES users(user_id) ON DELETE RESTRICT,
    admin_username TEXT NOT NULL,
    action_taken TEXT NOT NULL,
    resolution_details TEXT NOT NULL,
    resolved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_conflict_resolution_history_conflict
    ON conflict_resolution_history(conflict_id, resolution_id DESC);
CREATE TRIGGER IF NOT EXISTS conflict_resolution_immutable_update
    BEFORE UPDATE ON conflict_resolution_history
    BEGIN SELECT RAISE(ABORT, 'Conflict resolution history entries are immutable'); END;
CREATE TRIGGER IF NOT EXISTS conflict_resolution_immutable_delete
    BEFORE DELETE ON conflict_resolution_history
    BEGIN SELECT RAISE(ABORT, 'Conflict resolution history entries are immutable'); END;
CREATE TABLE IF NOT EXISTS booking_audit_log (
    audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id INTEGER NOT NULL,
    event_id INTEGER NOT NULL,
    event_name TEXT NOT NULL,
    organizer_username TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL CHECK (action IN ('Created', 'Edited', 'Cancelled')),
    actor_user_id INTEGER NOT NULL,
    actor_username TEXT NOT NULL,
    occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    changes_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_booking_audit_date
    ON booking_audit_log(occurred_at DESC, audit_id DESC);
CREATE INDEX IF NOT EXISTS idx_booking_audit_event
    ON booking_audit_log(event_id, occurred_at DESC);
CREATE TRIGGER IF NOT EXISTS booking_audit_immutable_update
    BEFORE UPDATE ON booking_audit_log
    BEGIN SELECT RAISE(ABORT, 'Booking audit entries are immutable'); END;
CREATE TRIGGER IF NOT EXISTS booking_audit_immutable_delete
    BEFORE DELETE ON booking_audit_log
    BEGIN SELECT RAISE(ABORT, 'Booking audit entries are immutable'); END;
CREATE INDEX IF NOT EXISTS idx_bookings_lookup
    ON bookings(resource_id, date, start_time);
"""

SAMPLE_RESOURCES = [  # Review 1 deck, slide 19
    ("R01", "Computer Lab 1", "Lab", 60, "computers,projector"),
    ("R02", "Computer Lab 2", "Lab", 50, "computers,projector"),
    ("R03", "Seminar Hall", "Hall", 120, "projector,microphone"),
    ("R04", "Auditorium", "Auditorium", 250, "audio,projector,stage"),
]
SAMPLE_EQUIPMENT = [("projector", "Projector", 4), ("microphone", "Microphone", 2),
                    ("display_board", "Display board", 2)]


class BookingError(Exception):
    pass


class ConflictResolutionError(Exception):
    pass


class ConflictNotFound(ConflictResolutionError):
    pass


class ConflictAlreadyResolved(ConflictResolutionError):
    pass


def connect(path=":memory:"):
    """New connection. Autocommit mode: transactions are explicit (BEGIN...)."""
    conn = sqlite3.connect(path, timeout=10, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(conn):
    conn.executescript(SCHEMA)
    event_columns = {row[1] for row in conn.execute("PRAGMA table_info(events)")}
    if "required_facilities" not in event_columns:
        conn.execute("ALTER TABLE events ADD COLUMN required_facilities TEXT NOT NULL DEFAULT ''")
    # Existing project databases predate student approval. Preserve their users
    # as approved while adding the status needed for new registrations.
    user_columns = {row[1] for row in conn.execute("PRAGMA table_info(users)")}
    if "account_status" not in user_columns:
        conn.execute("ALTER TABLE users ADD COLUMN account_status TEXT NOT NULL DEFAULT 'Approved'")

    # Add usernames without rebuilding the users table or changing user IDs,
    # account data, password hashes, or the foreign-key relationships.
    conn.execute("BEGIN IMMEDIATE")
    try:
        user_columns = {row[1] for row in conn.execute("PRAGMA table_info(users)")}
        if "username" not in user_columns:
            conn.execute("ALTER TABLE users ADD COLUMN username TEXT")

        rows = [dict(row) for row in conn.execute(
            "SELECT user_id, email, username FROM users ORDER BY user_id")]
        occupied = {}
        missing = []
        for row in rows:
            current = row["username"]
            if current is None or not str(current).strip():
                missing.append(row)
                continue
            normalized = normalize_username(current)
            key = normalized.casefold()
            if key in occupied:
                raise ValueError(
                    "Username migration found existing case-insensitive duplicates; "
                    "resolve the duplicate usernames manually and retry."
                )
            occupied[key] = row["user_id"]
            if normalized != current:
                conn.execute("UPDATE users SET username = ? WHERE user_id = ?",
                             (normalized, row["user_id"]))

        candidates = [(row, username_from_email(row["email"])) for row in missing]
        pending_bases = Counter(candidate.casefold() for _, candidate in candidates)
        # Resolve duplicate email local-parts deterministically in user_id order.
        for row, candidate in candidates:
            base_key = candidate.casefold()
            pending_bases[base_key] -= 1
            if base_key not in occupied:
                assigned = candidate
            else:
                suffix = 2
                while True:
                    tail = f"-{suffix}"
                    stem = candidate[:64 - len(tail)].rstrip("._-") or "user"
                    assigned = f"{stem}{tail}"
                    key = assigned.casefold()
                    if key not in occupied and pending_bases[key] == 0:
                        break
                    suffix += 1
            key = assigned.casefold()
            # This assertion also protects against unexpected candidate overlap.
            if key in occupied:
                raise ValueError("Could not assign a unique username during migration.")
            occupied[key] = row["user_id"]
            conn.execute("UPDATE users SET username = ? WHERE user_id = ?",
                         (assigned, row["user_id"]))

        # Validate uniqueness before creating the permanent case-insensitive index.
        stored = [str(row[0]).casefold() for row in conn.execute(
            "SELECT username FROM users ORDER BY user_id")]
        if len(stored) != len(set(stored)):
            raise ValueError("Username migration could not resolve all duplicate usernames.")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_nocase "
                     "ON users(username COLLATE NOCASE)")
        conn.execute("""CREATE TRIGGER IF NOT EXISTS users_username_required_insert
            BEFORE INSERT ON users
            WHEN NEW.username IS NULL OR trim(NEW.username) = ''
            BEGIN SELECT RAISE(ABORT, 'username is required'); END""")
        conn.execute("""CREATE TRIGGER IF NOT EXISTS users_username_required_update
            BEFORE UPDATE OF username ON users
            WHEN NEW.username IS NULL OR trim(NEW.username) = ''
            BEGIN SELECT RAISE(ABORT, 'username is required'); END""")
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def seed_sample(conn):
    for rid, name, typ, cap, fac in SAMPLE_RESOURCES:
        conn.execute("INSERT OR IGNORE INTO resources VALUES (?,?,?,?,?, 'Active')",
                     (rid, name, typ, cap, fac))
    for eid, name, qty in SAMPLE_EQUIPMENT:
        conn.execute("INSERT OR IGNORE INTO equipment VALUES (?,?,?, 'Active')",
                     (eid, name, qty))


# ---------------- users / resources ----------------
_USERNAME_RE = re.compile(r"^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$")


def normalize_username(username):
    if not isinstance(username, str):
        raise ValueError("Username must contain 1 to 64 letters, numbers, dots, underscores, or hyphens.")
    normalized = username.strip().lower()
    if len(normalized) > 64 or not _USERNAME_RE.fullmatch(normalized):
        raise ValueError("Username must start and end with a letter or number and contain only letters, numbers, dots, underscores, or hyphens (up to 64 characters).")
    return normalized


def username_from_email(email):
    local_part = str(email or "").split("@", 1)[0].lower()
    # Keep generated usernames readable and valid when an email local-part
    # contains punctuation that is not permitted in usernames.
    candidate = re.sub(r"[^a-z0-9._-]+", "-", local_part).strip("._-")
    candidate = candidate[:64].rstrip("._-")
    return normalize_username(candidate or "user")


def add_user(conn, name, email, password_hash, role, account_status="Approved", username=None):
    clean_username = normalize_username(username) if username is not None else username_from_email(email)
    cur = conn.execute("INSERT INTO users(name,email,username,password_hash,role,account_status) "
                       "VALUES (?,?,?,?,?,?)",
                       (name, email.lower(), clean_username, password_hash, role, account_status))
    return cur.lastrowid


def get_user_by_email(conn, email):
    row = conn.execute("SELECT * FROM users WHERE email = ?", (email.lower(),)).fetchone()
    return dict(row) if row else None


def get_user_by_username(conn, username):
    normalized = normalize_username(username)
    row = conn.execute("SELECT * FROM users WHERE username = ? COLLATE NOCASE",
                       (normalized,)).fetchone()
    return dict(row) if row else None


def count_users(conn):
    return conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]


def get_user_by_id(conn, user_id):
    row = conn.execute("SELECT user_id, name, email, username, role, account_status FROM users WHERE user_id = ?",
                       (user_id,)).fetchone()
    return dict(row) if row else None


def list_pending_users(conn):
    return [dict(row) for row in conn.execute(
        "SELECT user_id, name, email, role, account_status FROM users "
        "WHERE account_status = 'Pending' ORDER BY user_id")]


def set_user_status(conn, user_id, status):
    return conn.execute("UPDATE users SET account_status = ? "
                        "WHERE user_id = ? AND account_status = 'Pending'",
                        (status, user_id)).rowcount


def start_organizer_session(conn, session_id, user_id):
    conn.execute("INSERT INTO organizer_sessions(session_id,user_id) "
                 "SELECT ?, user_id FROM users WHERE user_id=? AND role='Organizer'",
                 (session_id, user_id))


def touch_organizer_session(conn, session_id, user_id):
    cur = conn.execute("UPDATE organizer_sessions SET last_active_at=CURRENT_TIMESTAMP "
                       "WHERE session_id=? AND user_id=? AND invalidated_at IS NULL",
                       (session_id, user_id))
    return cur.rowcount == 1


def invalidate_organizer_session(conn, session_id, user_id):
    return conn.execute("UPDATE organizer_sessions SET invalidated_at=CURRENT_TIMESTAMP "
                        "WHERE session_id=? AND user_id=? AND invalidated_at IS NULL",
                        (session_id, user_id)).rowcount


def get_organizer_activity(conn):
    rows = [dict(row) for row in conn.execute(
        "SELECT u.user_id,u.username,u.email,u.account_status, "
        "MAX(s.last_login_at) AS last_login_at, MAX(s.last_active_at) AS last_active_at, "
        "MAX(CASE WHEN s.invalidated_at IS NULL "
        "AND s.last_active_at >= datetime('now','-5 minutes') THEN 1 ELSE 0 END) AS online "
        "FROM users u LEFT JOIN organizer_sessions s ON s.user_id=u.user_id "
        "WHERE u.role='Organizer' GROUP BY u.user_id ORDER BY u.username COLLATE NOCASE",
        )]
    counts = {
        "total": len(rows),
        "approved": sum(row["account_status"] == "Approved" for row in rows),
        "pending": sum(row["account_status"] == "Pending" for row in rows),
        "logged_in": sum(bool(row["online"]) for row in rows),
    }
    for row in rows:
        row["login_status"] = "Online" if row.pop("online") else "Offline"
        row.pop("user_id", None)
    return {"counts": counts, "organizers": rows}


def record_conflict(conn, event_id, request, reasons):
    """Persist one real conflict episode for a stored event request."""
    if conn.in_transaction:
        raise RuntimeError("record_conflict must be called outside an active database transaction")

    # Serialize the lookup and write. A deferred SELECT-then-INSERT can race
    # with another request and create duplicate records in schemas without a
    # matching unique constraint.
    conn.execute("BEGIN IMMEDIATE")
    try:
        event = conn.execute("SELECT title FROM events WHERE event_id = ?", (event_id,)).fetchone()
        if event is None:
            raise ValueError("Cannot record a conflict for an unknown event")
        resource = conn.execute("SELECT name FROM resources WHERE resource_id = ?",
                                (request["resource_id"],)).fetchone()
        resource_name = resource["name"] if resource else request["resource_id"]

        # Older databases made event_id alone UNIQUE; newer schema versions use
        # a unique event/slot key. Match the key that the opened DB can store.
        event_id_is_unique = False
        for index in conn.execute("PRAGMA index_list('conflict_history')"):
            if index[2]:
                index_name = str(index[1]).replace('"', '""')
                columns = [row[2] for row in conn.execute(
                    f'PRAGMA index_info("{index_name}")')]
                if columns == ["event_id"]:
                    event_id_is_unique = True
                    break

        key_values = (event_id,) if event_id_is_unique else (
            event_id, request["resource_id"], request["date"], request["start"], request["end"])
        key_where = "event_id = ?" if event_id_is_unique else (
            "event_id = ? AND resource_id = ? AND conflict_date = ? AND start_time = ? AND end_time = ?")
        existing = conn.execute(
            f"SELECT conflict_id, resolution_status FROM conflict_history "
            f"WHERE {key_where} ORDER BY conflict_id DESC LIMIT 1", key_values
        ).fetchone()
        reasons_json = json.dumps(reasons, ensure_ascii=False)
        if existing:
            conn.execute(
                "UPDATE conflict_history SET event_name=?,resource_id=?,resource_name=?,"
                "conflict_date=?,start_time=?,end_time=?,reasons_json=?,"
                "detected_at=CASE WHEN resolution_status='Resolved' THEN CURRENT_TIMESTAMP "
                "ELSE detected_at END,resolution_status='Open',resolution_note=NULL,resolved_at=NULL "
                "WHERE conflict_id=?",
                (event["title"], request["resource_id"], resource_name, request["date"],
                 request["start"], request["end"], reasons_json, existing["conflict_id"]),
            )
        else:
            conn.execute(
                "INSERT INTO conflict_history(event_id,event_name,resource_id,resource_name,"
                "conflict_date,start_time,end_time,reasons_json) VALUES (?,?,?,?,?,?,?,?)",
                (event_id, event["title"], request["resource_id"], resource_name,
                 request["date"], request["start"], request["end"], reasons_json),
            )
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def resolve_conflict(conn, conflict_id, admin_user_id, action_taken, resolution_details):
    """Record an Admin attestation and resolve one open conflict atomically."""
    action_taken = str(action_taken or "").strip()
    resolution_details = str(resolution_details or "").strip()
    if not 8 <= len(action_taken) <= 200:
        raise ValueError("Describe the corrective action taken in 8 to 200 characters")
    if not 20 <= len(resolution_details) <= 2000:
        raise ValueError("Resolution details must contain 20 to 2000 characters")
    if conn.in_transaction:
        raise RuntimeError("resolve_conflict must be called outside an active database transaction")

    conn.execute("BEGIN IMMEDIATE")
    try:
        conflict = conn.execute(
            "SELECT conflict_id, resolution_status FROM conflict_history WHERE conflict_id=?",
            (conflict_id,),
        ).fetchone()
        if conflict is None:
            raise ConflictNotFound("Conflict record not found")
        if conflict["resolution_status"] != "Open":
            raise ConflictAlreadyResolved("This conflict has already been resolved")
        admin = conn.execute(
            "SELECT username, role, account_status FROM users WHERE user_id=?",
            (admin_user_id,),
        ).fetchone()
        if admin is None or admin["role"] != "Admin" or admin["account_status"] != "Approved":
            raise ConflictResolutionError("An approved Admin account is required")

        conn.execute(
            "INSERT INTO conflict_resolution_history(conflict_id,admin_user_id,admin_username,"
            "action_taken,resolution_details) VALUES (?,?,?,?,?)",
            (conflict_id, admin_user_id, admin["username"], action_taken, resolution_details),
        )
        conn.execute(
            "UPDATE conflict_history SET resolution_status='Resolved', resolution_note=?, "
            "resolved_at=CURRENT_TIMESTAMP WHERE conflict_id=? AND resolution_status='Open'",
            (resolution_details, conflict_id),
        )
        conn.commit()
        return 1
    except Exception:
        conn.rollback()
        raise


def get_conflict_history(conn):
    rows = conn.execute(
        "SELECT conflict_id,event_id,event_name,resource_id,resource_name,"
        "conflict_date AS date,start_time AS start,end_time AS end,reasons_json,"
        "resolution_status,resolution_note,detected_at,resolved_at,"
        "(SELECT action_taken FROM conflict_resolution_history h WHERE h.conflict_id=conflict_history.conflict_id "
        "ORDER BY resolution_id DESC LIMIT 1) AS resolution_action,"
        "(SELECT resolution_details FROM conflict_resolution_history h WHERE h.conflict_id=conflict_history.conflict_id "
        "ORDER BY resolution_id DESC LIMIT 1) AS resolution_details,"
        "(SELECT admin_user_id FROM conflict_resolution_history h WHERE h.conflict_id=conflict_history.conflict_id "
        "ORDER BY resolution_id DESC LIMIT 1) AS resolved_by_user_id,"
        "(SELECT admin_username FROM conflict_resolution_history h WHERE h.conflict_id=conflict_history.conflict_id "
        "ORDER BY resolution_id DESC LIMIT 1) AS resolved_by,"
        "(SELECT resolved_at FROM conflict_resolution_history h WHERE h.conflict_id=conflict_history.conflict_id "
        "ORDER BY resolution_id DESC LIMIT 1) AS resolution_recorded_at "
        "FROM conflict_history ORDER BY detected_at DESC, conflict_id DESC"
    )
    history = []
    for row in rows:
        item = dict(row)
        item["reasons"] = json.loads(item.pop("reasons_json"))
        history.append(item)
    return history


def get_scheduling_analytics(conn, start_date, end_date):
    """Return distinct-event, room-slot and conflict metrics for an inclusive range."""
    params = (start_date, end_date)
    total_events = conn.execute(
        "SELECT COUNT(DISTINCT e.event_id) FROM events e JOIN bookings b ON b.event_id=e.event_id "
        "WHERE b.date BETWEEN ? AND ?", params
    ).fetchone()[0]
    confirmed_events = conn.execute(
        "SELECT COUNT(DISTINCT e.event_id) FROM events e JOIN bookings b ON b.event_id=e.event_id "
        "WHERE b.date BETWEEN ? AND ? AND b.status='Confirmed'", params
    ).fetchone()[0]

    active_resources = [dict(row) for row in conn.execute(
        "SELECT resource_id,name FROM resources WHERE status='Active' ORDER BY name,resource_id"
    )]
    usage = {row["resource_id"]: {"resource_id": row["resource_id"], "name": row["name"],
                                  "confirmed_bookings": 0, "confirmed_hours": 0.0}
             for row in active_resources}
    confirmed = conn.execute(
        "SELECT b.booking_id,b.event_id,b.resource_id,b.date,b.start_time,b.end_time "
        "FROM bookings b JOIN resources r ON r.resource_id=b.resource_id "
        "WHERE b.status='Confirmed' AND r.status='Active' AND b.date BETWEEN ? AND ? "
        "ORDER BY b.date,b.start_time,b.booking_id", params
    ).fetchall()
    by_event_month = {}
    for row in confirmed:
        start_hour, start_minute = map(int, row["start_time"].split(":")[:2])
        end_hour, end_minute = map(int, row["end_time"].split(":")[:2])
        hours = max(0, (end_hour * 60 + end_minute - start_hour * 60 - start_minute) / 60)
        room = usage[row["resource_id"]]
        room["confirmed_bookings"] += 1
        room["confirmed_hours"] += hours
        by_event_month.setdefault(row["event_id"], row["date"][:7])

    trend_counts = Counter(by_event_month.values())
    months = []
    cursor = start_date[:7]
    last_month = end_date[:7]
    while cursor <= last_month:
        months.append({"month": cursor, "confirmed_events": trend_counts.get(cursor, 0)})
        year, month = map(int, cursor.split("-"))
        cursor = f"{year + (month == 12):04d}-{1 if month == 12 else month + 1:02d}"

    from datetime import date
    days = (date.fromisoformat(end_date) - date.fromisoformat(start_date)).days + 1
    available_hours = days * 10
    for room in usage.values():
        room["available_hours"] = available_hours
        room["utilization_percent"] = round(room["confirmed_hours"] / available_hours * 100, 2) if available_hours else 0
    rooms = sorted(usage.values(), key=lambda room: (-room["confirmed_bookings"], -room["confirmed_hours"], room["name"]))
    most_used = rooms[0] if rooms and rooms[0]["confirmed_bookings"] else None

    # Older database versions can contain duplicate conflict rows. Treat the
    # event/resource/slot key as the conflict identity and use its latest status.
    conflicts = conn.execute(
        "SELECT event_id,resource_id,conflict_date,start_time,end_time,resolution_status,detected_at,conflict_id "
        "FROM conflict_history WHERE conflict_date BETWEEN ? AND ? "
        "ORDER BY detected_at DESC, conflict_id DESC", params
    ).fetchall()
    unique_conflicts = {}
    for row in conflicts:
        key = (row["event_id"], row["resource_id"], row["conflict_date"], row["start_time"], row["end_time"])
        unique_conflicts.setdefault(key, row["resolution_status"])

    return {
        "range": {"start_date": start_date, "end_date": end_date, "days": days},
        "summary": {"total_events": total_events, "confirmed_events": confirmed_events,
                    "open_conflicts": sum(status == "Open" for status in unique_conflicts.values()),
                    "resolved_conflicts": sum(status == "Resolved" for status in unique_conflicts.values())},
        "rooms": rooms,
        "most_used_room": most_used,
        "monthly_trend": months,
        "utilization": {"hours_per_active_resource_per_day": 10,
                        "active_resource_count": len(active_resources),
                        "available_hours_per_room": available_hours},
    }


def next_resource_id(conn):
    nums = [int(r[0][1:]) for r in conn.execute("SELECT resource_id FROM resources")
            if r[0][1:].isdigit()]
    return f"R{(max(nums) + 1 if nums else 1):02d}"


def add_resource(conn, resource_id, name, rtype, capacity, facilities=()):
    conn.execute("INSERT INTO resources(resource_id,name,type,capacity,facilities) "
                 "VALUES (?,?,?,?,?)",
                 (resource_id, name, rtype, int(capacity),
                  ",".join(sorted(clean_facilities(facilities)))))
    return resource_id


def list_resource_inventory(conn):
    return [{**dict(row), "facilities": sorted(clean_facilities(row["facilities"]))}
            for row in conn.execute("SELECT * FROM resources ORDER BY resource_id")]


def update_resource(conn, resource_id, name, rtype, capacity, facilities, status):
    if status not in {"Active", "Inactive"}:
        return {"status": "REJECTED", "reason": "Status must be Active or Inactive"}
    cur = conn.execute("UPDATE resources SET name=?, type=?, capacity=?, facilities=?, status=? "
                       "WHERE resource_id=?",
                       (name, rtype, int(capacity), ",".join(sorted(clean_facilities(facilities))),
                        status, resource_id))
    return {"status": "UPDATED", "resource_id": resource_id} if cur.rowcount else {
        "status": "NOT FOUND", "reason": "Resource not found"}


def list_equipment(conn, include_inactive=True):
    where = "" if include_inactive else " WHERE status='Active'"
    return [dict(row) for row in conn.execute(
        f"SELECT equipment_id, name, total_qty, status FROM equipment{where} ORDER BY name")]


def next_equipment_id(conn, name):
    base = re.sub(r"[^a-z0-9]+", "_", str(name).strip().lower()).strip("_") or "equipment"
    base = base[:40]
    candidate = base
    suffix = 2
    while conn.execute("SELECT 1 FROM equipment WHERE equipment_id=?", (candidate,)).fetchone():
        candidate = f"{base[:36]}_{suffix}"
        suffix += 1
    return candidate


def _equipment_allocation_rows(conn, equipment_id):
    booking_rows = conn.execute(
        "SELECT b.date AS allocation_date, b.start_time, b.end_time, be.quantity "
        "FROM booking_equipment be JOIN bookings b ON b.booking_id=be.booking_id "
        "WHERE be.equipment_id=? AND b.status='Confirmed'", (equipment_id,)).fetchall()
    request_rows = conn.execute(
        "SELECT request_date AS allocation_date, start_time, end_time, quantity "
        "FROM equipment_requests WHERE equipment_id=? AND status='Approved'", (equipment_id,)).fetchall()
    return [dict(row) for row in (*booking_rows, *request_rows)]


def max_equipment_allocation(conn, equipment_id):
    by_date = {}
    for allocation in _equipment_allocation_rows(conn, equipment_id):
        points = by_date.setdefault(allocation["allocation_date"], [])
        # End points sort before starts at the same time: intervals are [start, end).
        points.append((allocation["start_time"], allocation["quantity"]))
        points.append((allocation["end_time"], -allocation["quantity"]))
    maximum = 0
    for points in by_date.values():
        used = 0
        for _, change in sorted(points, key=lambda point: (point[0], point[1])):
            used += change
            maximum = max(maximum, used)
    return maximum


def equipment_available_quantity(conn, equipment_id, date, start, end):
    row = conn.execute("SELECT total_qty, status FROM equipment WHERE equipment_id=?",
                       (equipment_id,)).fetchone()
    if row is None or row["status"] != "Active":
        return 0
    booking_used = conn.execute(
        "SELECT COALESCE(SUM(be.quantity),0) FROM booking_equipment be "
        "JOIN bookings b ON b.booking_id=be.booking_id "
        "WHERE be.equipment_id=? AND b.date=? AND b.status='Confirmed' "
        "AND b.start_time<? AND ?<b.end_time",
        (equipment_id, date, end, start)).fetchone()[0]
    request_used = conn.execute(
        "SELECT COALESCE(SUM(quantity),0) FROM equipment_requests "
        "WHERE equipment_id=? AND request_date=? AND status='Approved' "
        "AND start_time<? AND ?<end_time",
        (equipment_id, date, end, start)).fetchone()[0]
    return max(0, row["total_qty"] - booking_used - request_used)


def add_equipment(conn, equipment_id, name, total_qty):
    conn.execute("INSERT INTO equipment(equipment_id,name,total_qty,status) VALUES (?,?,?,'Active')",
                 (equipment_id, name, int(total_qty)))
    return equipment_id


def update_equipment(conn, equipment_id, name, total_qty, status):
    if status not in {"Active", "Inactive"}:
        return {"status": "REJECTED", "reason": "Status must be Active or Inactive"}
    try:
        conn.execute("BEGIN IMMEDIATE")
        current = conn.execute("SELECT equipment_id FROM equipment WHERE equipment_id=?",
                               (equipment_id,)).fetchone()
        if current is None:
            conn.execute("ROLLBACK")
            return {"status": "NOT FOUND", "reason": "Equipment not found"}
        allocated = max_equipment_allocation(conn, equipment_id)
        if int(total_qty) < allocated:
            raise BookingError(f"Quantity cannot be lower than currently allocated stock ({allocated})")
        conn.execute("UPDATE equipment SET name=?,total_qty=?,status=? WHERE equipment_id=?",
                     (name, int(total_qty), status, equipment_id))
        conn.execute("COMMIT")
        return {"status": "UPDATED", "equipment_id": equipment_id}
    except (sqlite3.Error, BookingError, ValueError) as exc:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        return {"status": "REJECTED", "reason": str(exc)}


def create_equipment_request(conn, organizer_id, equipment_id, quantity, date, start, end, purpose):
    cur = conn.execute(
        "INSERT INTO equipment_requests(organizer_id,equipment_id,quantity,request_date,start_time,end_time,purpose) "
        "VALUES (?,?,?,?,?,?,?)", (organizer_id, equipment_id, int(quantity), date, start, end, purpose))
    return cur.lastrowid


def get_equipment_requests(conn, organizer_id=None):
    sql = ("SELECT er.request_id, er.organizer_id, u.username, u.email, er.equipment_id, "
           "eq.name AS equipment_name, er.quantity, er.request_date AS date, er.start_time AS start, "
           "er.end_time AS end, er.purpose, er.status, er.decision_reason, er.created_at, er.updated_at "
           "FROM equipment_requests er JOIN users u ON u.user_id=er.organizer_id "
           "JOIN equipment eq ON eq.equipment_id=er.equipment_id")
    params = []
    if organizer_id is not None:
        sql += " WHERE er.organizer_id=?"
        params.append(organizer_id)
    sql += " ORDER BY er.created_at DESC, er.request_id DESC"
    return [dict(row) for row in conn.execute(sql, params)]


def approve_equipment_request(conn, request_id, admin_id):
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM equipment_requests WHERE request_id=?", (request_id,)).fetchone()
        if row is None:
            raise BookingError("Equipment request not found")
        if row["status"] != "Pending":
            raise BookingError(f"Only pending requests can be approved (current status: {row['status']})")
        available = equipment_available_quantity(conn, row["equipment_id"], row["request_date"],
                                                 row["start_time"], row["end_time"])
        if row["quantity"] > available:
            conn.execute("ROLLBACK")
            return {"status": "INSUFFICIENT", "available_qty": available,
                    "reason": f"Only {available} available for this period"}
        conn.execute("UPDATE equipment_requests SET status='Approved', decided_by=?, decision_reason=NULL, "
                     "updated_at=CURRENT_TIMESTAMP WHERE request_id=?",
                     (admin_id, request_id))
        conn.execute("COMMIT")
        return {"status": "APPROVED", "request_id": request_id,
                "available_qty": available - row["quantity"]}
    except (sqlite3.Error, BookingError) as exc:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        return {"status": "REJECTED", "reason": str(exc)}


def decide_equipment_request(conn, request_id, admin_id, decision, reason=""):
    statuses = {"reject": ("Rejected", "Pending"), "complete": ("Completed", "Approved"),
                "cancel": ("Cancelled", None)}
    if decision not in statuses:
        return {"status": "REJECTED", "reason": "Unknown request decision"}
    new_status, required_status = statuses[decision]
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT status FROM equipment_requests WHERE request_id=?", (request_id,)).fetchone()
        if row is None:
            conn.execute("ROLLBACK")
            return {"status": "NOT FOUND", "reason": "Equipment request not found"}
        if required_status and row["status"] != required_status:
            conn.execute("ROLLBACK")
            return {"status": "REJECTED", "reason": f"Only {required_status.lower()} requests can be {decision}ed"}
        if decision == "cancel" and row["status"] not in {"Pending", "Approved"}:
            conn.execute("ROLLBACK")
            return {"status": "REJECTED", "reason": "Only pending or approved requests can be cancelled"}
        if decision == "reject" and not reason.strip():
            conn.execute("ROLLBACK")
            return {"status": "REJECTED", "reason": "A rejection reason is required"}
        conn.execute("UPDATE equipment_requests SET status=?, decided_by=?, decision_reason=?, "
                     "updated_at=CURRENT_TIMESTAMP WHERE request_id=?",
                     (new_status, admin_id, reason.strip() or None, request_id))
        conn.execute("COMMIT")
        return {"status": new_status.upper(), "request_id": request_id}
    except sqlite3.Error as exc:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        return {"status": "REJECTED", "reason": str(exc)}


def get_resources(conn):
    out = {}
    for r in conn.execute("SELECT * FROM resources WHERE status = 'Active'"):
        d = dict(r)
        d["facilities"] = clean_facilities(d["facilities"])
        out[d["resource_id"]] = d
    return out


# ---------------- events / bookings ----------------
def create_event(conn, organizer_id, title, etype, attendance, priority=1):
    cur = conn.execute("INSERT INTO events(organizer_id,title,type,expected_attendance,priority) "
                       "VALUES (?,?,?,?,?)", (organizer_id, title, etype, attendance, priority))
    return cur.lastrowid


def get_bookings(conn, date=None, resource_id=None, organizer_id=None):
    """Bookings in the shape E3 expects (keys: start, end, attendees, ...)."""
    sql = ("SELECT b.booking_id, e.event_id, e.organizer_id, e.title AS event, b.date, b.start_time AS start, "
           "b.end_time AS end, b.resource_id, e.expected_attendance AS attendees, b.status "
           "FROM bookings b JOIN events e ON e.event_id = b.event_id WHERE 1=1")
    params = []
    if date:
        sql += " AND b.date = ?"; params.append(date)
    if resource_id:
        sql += " AND b.resource_id = ?"; params.append(resource_id)
    if organizer_id is not None:
        sql += " AND e.organizer_id = ?"; params.append(organizer_id)
    sql += " ORDER BY b.date, b.start_time"
    rows = [dict(r) for r in conn.execute(sql, params)]
    for row in rows:
        row["needs"] = sorted(clean_facilities(conn.execute(
            "SELECT required_facilities FROM events WHERE event_id = ?", (row["event_id"],)
        ).fetchone()[0]))
        row["equipment"] = {r["equipment_id"]: r["quantity"] for r in conn.execute(
            "SELECT equipment_id, quantity FROM booking_equipment WHERE booking_id = ?",
            (row["booking_id"],))}
    return rows


def get_timetable_export_rows(conn, start_date, end_date):
    """Safe timetable-only fields for an inclusive export range, sorted by date/time."""
    return [dict(row) for row in conn.execute(
        "SELECT b.booking_id,e.event_id,e.title AS event,b.date,b.start_time AS start,"
        "b.end_time AS end,r.name AS resource,COALESCE(u.username,'') AS organizer,b.status "
        "FROM bookings b JOIN events e ON e.event_id=b.event_id "
        "LEFT JOIN resources r ON r.resource_id=b.resource_id "
        "LEFT JOIN users u ON u.user_id=e.organizer_id "
        "WHERE b.date>=? AND b.date<=? ORDER BY b.date,b.start_time,b.booking_id",
        (start_date, end_date),
    )]


def timetable_export_xlsx(start_date, end_date, bookings):
    """Create a minimal Office Open XML workbook using only Python stdlib."""
    values = [
        ["CAMPUSFLOW"],
        ["CS Department Timetable"],
        [f"Date range: {start_date} to {end_date}"],
        ["Event name", "Event date", "Start time", "End time", "Allocated room", "Organizer", "Booking status"],
    ]
    for booking in bookings:
        values.append([booking.get("event", ""), booking.get("date", ""), booking.get("start", ""),
                       booking.get("end", ""), booking.get("resource", ""),
                       booking.get("organizer", ""), booking.get("status", "")])
    if not bookings:
        values.append(["No timetable records for the selected date range."])

    def column_name(number):
        result = ""
        while number:
            number, remainder = divmod(number - 1, 26)
            result = chr(65 + remainder) + result
        return result

    xml_rows = []
    for row_number, row in enumerate(values, start=1):
        cells = []
        for column_number, value in enumerate(row, start=1):
            cell_ref = f"{column_name(column_number)}{row_number}"
            cells.append(f'<c r="{cell_ref}" t="inlineStr"><is><t xml:space="preserve">{escape(str(value))}</t></is></c>')
        xml_rows.append(f'<row r="{row_number}">{"".join(cells)}</row>')
    worksheet = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                 '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                 f'<sheetData>{"".join(xml_rows)}</sheetData></worksheet>')
    workbook = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                '<sheets><sheet name="Timetable" sheetId="1" r:id="rId1"/></sheets></workbook>')
    content_types = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                     '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                     '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                     '<Default Extension="xml" ContentType="application/xml"/>'
                     '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                     '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                     '</Types>')
    package_rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
                    '</Relationships>')
    workbook_rels = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                     '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                     '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
                     '</Relationships>')
    output = BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", package_rels)
        archive.writestr("xl/workbook.xml", workbook)
        archive.writestr("xl/_rels/workbook.xml.rels", workbook_rels)
        archive.writestr("xl/worksheets/sheet1.xml", worksheet)
    return output.getvalue()


def update_booking(conn, booking_id, title, attendance, needs, resource_id, date, start, end, equipment=None,
                   actor_user_id=None, actor_username=None):
    """Atomically update a confirmed booking while preserving its booking/event IDs."""
    equipment = equipment or {}
    try:
        conn.execute("BEGIN IMMEDIATE")
        current = conn.execute(
            "SELECT b.event_id,b.resource_id,b.date,b.start_time,b.end_time,e.title,e.expected_attendance,"
            "e.required_facilities FROM bookings b JOIN events e ON e.event_id=b.event_id "
            "WHERE b.booking_id=? AND b.status='Confirmed'", (booking_id,)
        ).fetchone()
        if current is None:
            raise BookingError("Booking not found or not confirmed")
        old_equipment = {row["equipment_id"]: row["quantity"] for row in conn.execute(
            "SELECT equipment_id,quantity FROM booking_equipment WHERE booking_id=?", (booking_id,))}
        resources = get_resources(conn)
        if resource_id not in resources:
            raise BookingError("Unknown resource")
        check = check_resource_suitability(resources[resource_id], attendance, needs)
        if not check["suitable"]:
            raise BookingError(check["reason"])
        overlap = conn.execute("SELECT COUNT(*) FROM bookings WHERE resource_id=? AND date=? AND status='Confirmed' AND booking_id<>? AND start_time<? AND ?<end_time",
                               (resource_id, date, booking_id, end, start)).fetchone()[0]
        if overlap:
            raise BookingError("Slot already taken")
        for eq_id, qty in equipment.items():
            row = conn.execute("SELECT total_qty FROM equipment WHERE equipment_id=? AND status='Active'", (eq_id,)).fetchone()
            if row is None:
                raise BookingError(f"Unknown equipment: {eq_id}")
            used = conn.execute("SELECT COALESCE(SUM(be.quantity),0) FROM booking_equipment be JOIN bookings b ON b.booking_id=be.booking_id WHERE be.equipment_id=? AND b.booking_id<>? AND b.date=? AND b.status='Confirmed' AND b.start_time<? AND ?<b.end_time", (eq_id, booking_id, date, end, start)).fetchone()[0]
            used += conn.execute("SELECT COALESCE(SUM(quantity),0) FROM equipment_requests "
                                 "WHERE equipment_id=? AND request_date=? AND status='Approved' "
                                 "AND start_time<? AND ?<end_time", (eq_id, date, end, start)).fetchone()[0]
            if used + int(qty) > row["total_qty"]:
                raise BookingError(f"Not enough {eq_id}: {row['total_qty'] - used} left")
        event_id = current["event_id"]
        conn.execute("UPDATE bookings SET resource_id=?,date=?,start_time=?,end_time=? WHERE booking_id=?",
                     (resource_id, date, start, end, booking_id))
        conn.execute("UPDATE events SET title=?,expected_attendance=?,required_facilities=? WHERE event_id=?",
                     (title, attendance, ",".join(sorted(clean_facilities(needs))), event_id))
        conn.execute("DELETE FROM booking_equipment WHERE booking_id=?", (booking_id,))
        for eq_id, qty in equipment.items():
            conn.execute("INSERT INTO booking_equipment VALUES (?,?,?)", (booking_id, eq_id, int(qty)))
        previous = {"event_name": current["title"], "resource_id": current["resource_id"],
                    "date": current["date"], "start": current["start_time"], "end": current["end_time"],
                    "attendees": current["expected_attendance"],
                    "facilities": sorted(clean_facilities(current["required_facilities"])),
                    "equipment": old_equipment}
        updated = {"event_name": title, "resource_id": resource_id, "date": date,
                   "start": start, "end": end, "attendees": attendance,
                   "facilities": sorted(clean_facilities(needs)),
                   "equipment": {key: int(value) for key, value in equipment.items()}}
        changes = {key: {"previous": previous[key], "updated": updated[key]}
                   for key in previous if previous[key] != updated[key]}
        _write_booking_audit(conn, booking_id, event_id, "Edited", actor_user_id, actor_username,
                             {"fields": changes})
        conn.execute("COMMIT")
        return {"status": "UPDATED", "booking_id": booking_id}
    except (sqlite3.Error, BookingError, ValueError) as exc:
        if conn.in_transaction: conn.execute("ROLLBACK")
        return {"status": "REJECTED", "reason": str(exc)}


def is_available(conn, resource_id, date, start, end, exclude_booking_id=None):
    """True when no confirmed booking overlaps [start, end) (HH:MM strings)."""
    n = conn.execute("SELECT COUNT(*) FROM bookings WHERE resource_id = ? AND date = ? "
                     "AND status = 'Confirmed' AND start_time < ? AND ? < end_time "
                     "AND (? IS NULL OR booking_id <> ?)",
                     (resource_id, date, end, start, exclude_booking_id, exclude_booking_id)).fetchone()[0]
    return n == 0


def free_resources(conn, date, start, end, attendees=0, needs=(), exclude_booking_id=None):
    """Active resources that fit the capacity and facilities and are free."""
    needs = normalize_facilities(needs)
    found = [r for r in get_resources(conn).values()
             if r["capacity"] >= attendees and needs <= normalize_facilities(r["facilities"])
             and is_available(conn, r["resource_id"], date, start, end, exclude_booking_id)]
    return sorted(found, key=lambda r: (r["capacity"], r["resource_id"]))


def check_resource_suitability(resource, attendees, needs=()):
    """Is this one resource suitable? Returns {"suitable": bool, "reason": str}.

    resource: one entry from get_resources(); capacity must be >= attendees and
    every needed facility must be present.
    """
    if resource.get("status", "Active") != "Active":
        return {"suitable": False, "reason": "Resource is not active"}
    if resource["capacity"] < attendees:
        return {"suitable": False,
                "reason": f"Capacity {resource['capacity']} < {attendees} attendees"}
    missing = sorted(normalize_facilities(needs) - normalize_facilities(resource["facilities"]))
    if missing:
        return {"suitable": False, "reason": "Missing: " + ", ".join(missing)}
    return {"suitable": True, "reason": "Capacity and facilities fit"}


def _write_booking_audit(conn, booking_id, event_id, action, actor_user_id, actor_username, changes):
    if actor_user_id is None or not actor_username:
        return
    event = conn.execute(
        "SELECT e.title,u.username AS organizer_username FROM events e "
        "LEFT JOIN users u ON u.user_id=e.organizer_id WHERE e.event_id=?", (event_id,)
    ).fetchone()
    if event is None:
        raise BookingError("Cannot audit a booking with no event")
    conn.execute(
        "INSERT INTO booking_audit_log(booking_id,event_id,event_name,organizer_username,action,"
        "actor_user_id,actor_username,changes_json) VALUES (?,?,?,?,?,?,?,?)",
        (booking_id, event_id, event["title"], event["organizer_username"] or "", action,
         int(actor_user_id), str(actor_username), json.dumps(changes, ensure_ascii=False, sort_keys=True)),
    )


def get_booking_history(conn, event="", organizer="", action="", start_date="", end_date=""):
    clauses, params = [], []
    if event:
        clauses.append("(event_name LIKE ? OR CAST(booking_id AS TEXT) LIKE ? OR CAST(event_id AS TEXT) LIKE ?)")
        query = f"%{event}%"
        params.extend((query, query, query))
    if organizer:
        clauses.append("organizer_username LIKE ?")
        params.append(f"%{organizer}%")
    if action:
        clauses.append("action = ?")
        params.append(action)
    if start_date:
        clauses.append("date(occurred_at) >= date(?)")
        params.append(start_date)
    if end_date:
        clauses.append("date(occurred_at) <= date(?)")
        params.append(end_date)
    where = " WHERE " + " AND ".join(clauses) if clauses else ""
    rows = conn.execute(
        "SELECT audit_id,booking_id,event_id,event_name,organizer_username,action,actor_user_id,"
        "actor_username,occurred_at,changes_json FROM booking_audit_log" + where +
        " ORDER BY occurred_at DESC, audit_id DESC", params
    )
    history = []
    for row in rows:
        item = dict(row)
        item["changes"] = json.loads(item.pop("changes_json"))
        history.append(item)
    return history


def commit_booking(conn, event_id, resource_id, date, start, end, equipment=None,
                   actor_user_id=None, actor_username=None):
    """Save one booking as a single ACID transaction.

    Returns {"status": "COMMITTED", "booking_id": n} or
            {"status": "ROLLED BACK", "reason": "..."}  (nothing saved).
    """
    equipment = equipment or {}
    try:
        conn.execute("BEGIN IMMEDIATE")            # write lock: one committer at a time
        if not is_available(conn, resource_id, date, start, end):
            raise BookingError("Slot already taken")
        cur = conn.execute("INSERT INTO bookings(event_id,resource_id,date,start_time,end_time,status) "
                           "VALUES (?,?,?,?,?, 'Confirmed')",
                           (event_id, resource_id, date, start, end))
        booking_id = cur.lastrowid
        for eq_id, qty in equipment.items():
            row = conn.execute("SELECT total_qty FROM equipment WHERE equipment_id = ? "
                               "AND status = 'Active'", (eq_id,)).fetchone()
            if row is None:
                raise BookingError(f"Unknown equipment: {eq_id}")
            used = conn.execute(
                "SELECT COALESCE(SUM(be.quantity),0) FROM booking_equipment be "
                "JOIN bookings b ON b.booking_id = be.booking_id "
                "WHERE be.equipment_id = ? AND b.date = ? AND b.status = 'Confirmed' "
                "AND b.start_time < ? AND ? < b.end_time", (eq_id, date, end, start)).fetchone()[0]
            used += conn.execute("SELECT COALESCE(SUM(quantity),0) FROM equipment_requests "
                                 "WHERE equipment_id=? AND request_date=? AND status='Approved' "
                                 "AND start_time<? AND ?<end_time", (eq_id, date, end, start)).fetchone()[0]
            if used + qty > row["total_qty"]:
                raise BookingError(f"Not enough {eq_id}: {row['total_qty'] - used} left")
            conn.execute("INSERT INTO booking_equipment VALUES (?,?,?)", (booking_id, eq_id, qty))
        conn.execute("UPDATE events SET status = 'Confirmed' WHERE event_id = ?", (event_id,))
        event = conn.execute("SELECT title,expected_attendance,required_facilities FROM events WHERE event_id=?",
                             (event_id,)).fetchone()
        _write_booking_audit(conn, booking_id, event_id, "Created", actor_user_id, actor_username,
                             {"updated": {"event_name": event["title"],
                                           "resource_id": resource_id, "date": date,
                                           "start": start, "end": end,
                                           "attendees": event["expected_attendance"],
                                           "facilities": sorted(clean_facilities(event["required_facilities"])),
                                           "equipment": equipment}})
        conn.execute("COMMIT")
        return {"status": "COMMITTED", "booking_id": booking_id}
    except (sqlite3.Error, BookingError) as exc:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        return {"status": "ROLLED BACK", "reason": str(exc)}


def booking_organizer(conn, booking_id):
    row = conn.execute("SELECT e.organizer_id FROM bookings b JOIN events e "
                       "ON e.event_id = b.event_id WHERE b.booking_id = ?", (booking_id,)).fetchone()
    return row[0] if row else None


def cancel_booking(conn, booking_id, actor_user_id=None, actor_username=None):
    """Cancel: slot is freed at once (booking row removed), event marked Cancelled."""
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT b.event_id,b.resource_id,b.date,b.start_time,b.end_time,e.title,e.expected_attendance,"
            "e.required_facilities FROM bookings b JOIN events e ON e.event_id=b.event_id "
            "WHERE b.booking_id=?", (booking_id,)
        ).fetchone()
        if row is None:
            conn.execute("ROLLBACK")
            return {"status": "NOT FOUND"}
        old_equipment = {item["equipment_id"]: item["quantity"] for item in conn.execute(
            "SELECT equipment_id,quantity FROM booking_equipment WHERE booking_id=?", (booking_id,))}
        conn.execute("DELETE FROM booking_equipment WHERE booking_id = ?", (booking_id,))
        conn.execute("DELETE FROM bookings WHERE booking_id = ?", (booking_id,))
        conn.execute("UPDATE events SET status = 'Cancelled' WHERE event_id = ?", (row["event_id"],))
        _write_booking_audit(conn, booking_id, row["event_id"], "Cancelled", actor_user_id, actor_username,
                             {"previous": {"event_name": row["title"], "resource_id": row["resource_id"],
                                           "date": row["date"], "start": row["start_time"],
                                           "end": row["end_time"], "attendees": row["expected_attendance"],
                                           "facilities": sorted(clean_facilities(row["required_facilities"])),
                                           "equipment": old_equipment},
                              "updated": {"status": "Cancelled"}})
        conn.execute("COMMIT")
        return {"status": "CANCELLED"}
    except sqlite3.Error as exc:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        return {"status": "ROLLED BACK", "reason": str(exc)}


def backup(conn, dest_path):
    """Copy the whole database to dest_path (owned by E2 / Admin)."""
    dest = sqlite3.connect(dest_path)
    try:
        conn.backup(dest)
    finally:
        dest.close()
    return dest_path


if __name__ == "__main__":
    c = connect(":memory:")
    init_db(c); seed_sample(c)
    ev = create_event(c, None, "AI Hackathon", "Hackathon", 55)
    print(commit_booking(c, ev, "R01", "12 Oct", "10:00", "13:00"))
    print("R01 free 10:00-13:00?", is_available(c, "R01", "12 Oct", "10:00", "13:00"))
    ev2 = create_event(c, None, "TCS Placement Drive", "Placement", 45)
    print(commit_booking(c, ev2, "R01", "12 Oct", "10:00", "13:00"))
