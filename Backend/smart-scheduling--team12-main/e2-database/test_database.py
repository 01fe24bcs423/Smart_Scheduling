import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
import pytest
import database as db


def make_db(path=":memory:"):
    conn = db.connect(path)
    db.init_db(conn)
    db.seed_sample(conn)
    return conn


def book(conn, rid="R01", date="12 Oct", start="10:00", end="13:00", attendance=55,
         title="AI Hackathon", equipment=None):
    ev = db.create_event(conn, None, title, "Event", attendance)
    return db.commit_booking(conn, ev, rid, date, start, end, equipment)


def test_schema_has_six_tables():
    conn = make_db()
    names = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {"users", "events", "resources", "equipment", "bookings", "booking_equipment"} <= names
    assert "username" in {r[1] for r in conn.execute("PRAGMA table_info(users)")}


def test_scheduling_analytics_counts_events_rooms_trends_and_unique_conflicts():
    conn = make_db()
    event = db.create_event(conn, None, "Two sessions", "Workshop", 20)
    assert db.commit_booking(conn, event, "R01", "2026-11-02", "09:00", "11:00")["status"] == "COMMITTED"
    assert db.commit_booking(conn, event, "R01", "2026-11-03", "13:00", "14:00")["status"] == "COMMITTED"
    other = db.create_event(conn, None, "Another event", "Talk", 15)
    cancelled = db.commit_booking(conn, other, "R02", "2026-11-03", "09:00", "10:00")
    conn.execute("UPDATE bookings SET status='Cancelled' WHERE booking_id=?", (cancelled["booking_id"],))
    conn.execute("UPDATE resources SET status='Inactive' WHERE resource_id='R04'")
    # Emulate a legacy history table that allowed duplicate conflict rows.
    conn.execute("DROP TABLE conflict_history")
    conn.executescript("""CREATE TABLE conflict_history (
        conflict_id INTEGER PRIMARY KEY, event_id INTEGER, resource_id TEXT,
        conflict_date TEXT, start_time TEXT, end_time TEXT,
        resolution_status TEXT, detected_at TEXT
    )""")
    conn.executemany("INSERT INTO conflict_history VALUES (?,?,?,?,?,?,?,?)", [
        (1, event, "R01", "2026-11-02", "09:00", "11:00", "Resolved", "2026-11-02 09:00:00"),
        (2, event, "R01", "2026-11-02", "09:00", "11:00", "Open", "2026-11-02 10:00:00"),
        (3, other, "R02", "2026-11-03", "09:00", "10:00", "Resolved", "2026-11-03 09:00:00"),
    ])

    result = db.get_scheduling_analytics(conn, "2026-11-01", "2026-11-03")
    assert result["summary"] == {"total_events": 2, "confirmed_events": 1,
                                  "open_conflicts": 1, "resolved_conflicts": 1}
    room = next(room for room in result["rooms"] if room["resource_id"] == "R01")
    assert room["confirmed_bookings"] == 2
    assert room["confirmed_hours"] == 3
    assert room["available_hours"] == 30
    assert room["utilization_percent"] == 10
    assert result["most_used_room"]["resource_id"] == "R01"
    assert result["monthly_trend"] == [{"month": "2026-11", "confirmed_events": 1}]
    assert all(room["resource_id"] != "R04" for room in result["rooms"])


def test_username_lookup_is_case_insensitive_and_duplicates_are_rejected():
    conn = make_db()
    first_id = db.add_user(conn, "First", "first@campus.test", "hash", "Organizer",
                           username="First.User")
    assert db.get_user_by_username(conn, "FIRST.USER")["user_id"] == first_id
    with pytest.raises(sqlite3.IntegrityError):
        db.add_user(conn, "Second", "second@campus.test", "hash", "Organizer",
                    username="first.user")


def make_conflict_history_schema(path, unique_event_id=False):
    conn = db.connect(path)
    unique = "UNIQUE" if unique_event_id else ""
    conn.executescript(f"""
        CREATE TABLE events (event_id INTEGER PRIMARY KEY, title TEXT NOT NULL);
        CREATE TABLE resources (resource_id TEXT PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE conflict_history (
            conflict_id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_id INTEGER NOT NULL {unique} REFERENCES events(event_id),
            event_name TEXT NOT NULL,
            resource_id TEXT NOT NULL,
            resource_name TEXT NOT NULL,
            conflict_date TEXT NOT NULL,
            start_time TEXT NOT NULL,
            end_time TEXT NOT NULL,
            reasons_json TEXT NOT NULL,
            resolution_status TEXT NOT NULL DEFAULT 'Open',
            resolution_note TEXT,
            detected_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            resolved_at TEXT
        );
        INSERT INTO events(event_id, title) VALUES (1, 'Campus event');
        INSERT INTO resources(resource_id, name) VALUES ('R01', 'Computer Lab 1');
    """)
    db.init_db(conn)
    db.add_user(conn, "Admin", "admin@test.invalid", "hash", "Admin", username="admin")
    return conn


def test_record_conflict_supports_legacy_event_id_unique_schema(tmp_path):
    conn = make_conflict_history_schema(str(tmp_path / "legacy-conflicts.db"), unique_event_id=True)
    request = {"resource_id": "R01", "date": "2026-11-30", "start": "10:00", "end": "11:00"}
    reasons = [{"type": "TIME", "detail": "Existing booking 10:00-11:00"}]
    existing_id = conn.execute(
        "INSERT INTO conflict_history(event_id,event_name,resource_id,resource_name,conflict_date,"
        "start_time,end_time,reasons_json) VALUES (1,'Campus event','R01','Computer Lab 1',"
        "'2026-11-30','10:00','11:00','[{\"type\":\"TIME\",\"detail\":\"Legacy reason\"}]')"
    ).lastrowid
    broken_upsert = """INSERT INTO conflict_history(event_id,event_name,resource_id,resource_name,
        conflict_date,start_time,end_time,reasons_json) VALUES (1,'Campus event','R01','Computer Lab 1',
        '2026-11-30','10:00','11:00','[]')
        ON CONFLICT(event_id,resource_id,conflict_date,start_time,end_time)
        DO UPDATE SET reasons_json=excluded.reasons_json"""
    with pytest.raises(sqlite3.OperationalError) as error:
        conn.execute(broken_upsert)
    assert str(error.value) == "ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint"

    db.record_conflict(conn, 1, request, reasons)
    db.record_conflict(conn, 1, request, [{"type": "TIME", "detail": "Updated reason"}])
    history = db.get_conflict_history(conn)
    assert len(history) == 1 and history[0]["conflict_id"] == existing_id
    assert history[0]["reasons"][0]["detail"] == "Updated reason"
    admin_id = db.get_user_by_username(conn, "admin")["user_id"]
    assert db.resolve_conflict(conn, existing_id, admin_id, "Equipment arranged",
                              "Projector and computer were arranged before the event.") == 1
    resolved = db.get_conflict_history(conn)[0]
    assert resolved["resolution_action"] == "Equipment arranged"
    assert resolved["resolution_details"] == "Projector and computer were arranged before the event."
    assert resolved["resolved_by"] == "admin" and resolved["resolution_recorded_at"]
    db.record_conflict(conn, 1, request, reasons)
    history = db.get_conflict_history(conn)
    assert len(history) == 1 and history[0]["resolution_status"] == "Open"
    assert history[0]["resolution_note"] is None
    assert history[0]["resolution_details"] == "Projector and computer were arranged before the event."
    conn.close()


def test_record_conflict_serializes_repeated_concurrent_writes(tmp_path):
    path = str(tmp_path / "concurrent-conflicts.db")
    setup = make_conflict_history_schema(path)
    setup.close()
    request = {"resource_id": "R01", "date": "2026-11-30", "start": "10:00", "end": "11:00"}

    def write_conflict(_):
        conn = db.connect(path)
        try:
            db.record_conflict(conn, 1, request, [{"type": "TIME", "detail": "Overlap"}])
        finally:
            conn.close()

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(write_conflict, range(24)))
    check = db.connect(path)
    assert len(db.get_conflict_history(check)) == 1
    check.close()


def test_conflict_resolution_history_is_immutable_and_survives_reopened_conflict():
    conn = make_db()
    admin_id = db.add_user(conn, "Admin", "admin@conflicts.test", "hash", "Admin", username="admin")
    event_id = db.create_event(conn, None, "Conflict history event", "Workshop", 20)
    request = {"resource_id": "R01", "date": "2026-12-03", "start": "10:00", "end": "11:00"}
    db.record_conflict(conn, event_id, request, [{"type": "TIME", "detail": "Overlapping booking"}])
    conflict_id = db.get_conflict_history(conn)[0]["conflict_id"]
    action = "Moved to available room"
    details = "The event was moved after confirming an available room for its attendees."
    assert db.resolve_conflict(conn, conflict_id, admin_id, action, details) == 1
    resolution_id = conn.execute("SELECT resolution_id FROM conflict_resolution_history").fetchone()[0]
    with pytest.raises(sqlite3.IntegrityError, match="immutable"):
        conn.execute("UPDATE conflict_resolution_history SET admin_username='changed' WHERE resolution_id=?", (resolution_id,))
    with pytest.raises(sqlite3.IntegrityError, match="immutable"):
        conn.execute("DELETE FROM conflict_resolution_history WHERE resolution_id=?", (resolution_id,))

    db.record_conflict(conn, event_id, request, [{"type": "TIME", "detail": "Conflict returned"}])
    reopened = db.get_conflict_history(conn)[0]
    assert reopened["resolution_status"] == "Open"
    assert reopened["reasons"][0]["detail"] == "Conflict returned"
    assert reopened["resolution_action"] == action
    assert reopened["resolution_details"] == details
    assert reopened["resolved_by"] == "admin"
    assert conn.execute("SELECT COUNT(*) FROM conflict_resolution_history").fetchone()[0] == 1
    conn.close()


# TC-E2-01: admin adds a new lab and it appears
def test_tc_e2_01_new_lab_appears():
    conn = make_db()
    rid = db.next_resource_id(conn)
    db.add_resource(conn, rid, "Computer Lab 3", "Lab", 40, ["Computers", "Projector"])
    resources = db.get_resources(conn)
    assert rid == "R05" and resources["R05"]["name"] == "Computer Lab 3"
    assert resources["R05"]["facilities"] == {"computers", "projector"}


# TC-E2-04: availability
def test_tc_e2_04_availability_busy_then_free():
    conn = make_db()
    assert db.is_available(conn, "R01", "12 Oct", "10:00", "13:00")
    assert book(conn)["status"] == "COMMITTED"
    assert not db.is_available(conn, "R01", "12 Oct", "10:00", "13:00")
    assert not db.is_available(conn, "R01", "12 Oct", "12:00", "14:00")   # partial overlap
    assert db.is_available(conn, "R01", "12 Oct", "13:00", "15:00")       # adjacent
    assert db.is_available(conn, "R02", "12 Oct", "10:00", "13:00")       # other room


# TC-E2-02: duplicate slot rejected, one row only
def test_tc_e2_02_duplicate_rejected_by_commit():
    conn = make_db()
    assert book(conn)["status"] == "COMMITTED"
    second = book(conn, title="TCS Placement Drive", attendance=45)
    assert second["status"] == "ROLLED BACK"
    assert conn.execute("SELECT COUNT(*) FROM bookings").fetchone()[0] == 1


def test_tc_e2_02_unique_constraint_blocks_raw_insert():
    conn = make_db()
    book(conn)
    ev = db.create_event(conn, None, "Other", "Event", 10)
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("INSERT INTO bookings(event_id,resource_id,date,start_time,end_time) "
                     "VALUES (?,?,?,?,?)", (ev, "R01", "12 Oct", "10:00", "11:00"))


# TC-E2-03: failure mid-commit -> rollback, nothing saved
def test_tc_e2_03_rollback_when_equipment_short():
    conn = make_db()
    result = book(conn, equipment={"microphone": 5})        # only 2 in stock
    assert result["status"] == "ROLLED BACK"
    assert conn.execute("SELECT COUNT(*) FROM bookings").fetchone()[0] == 0
    assert conn.execute("SELECT COUNT(*) FROM booking_equipment").fetchone()[0] == 0
    assert db.is_available(conn, "R01", "12 Oct", "10:00", "13:00")


def test_rollback_unknown_resource():
    conn = make_db()
    assert book(conn, rid="R99")["status"] == "ROLLED BACK"


def test_equipment_stock_counts_across_overlapping_bookings():
    conn = make_db()
    assert book(conn, rid="R01", equipment={"microphone": 2})["status"] == "COMMITTED"
    assert book(conn, rid="R02", equipment={"microphone": 1})["status"] == "ROLLED BACK"


def test_free_resources_filters_capacity_and_facilities():
    conn = make_db()
    book(conn)                                                    # R01 busy
    free = db.free_resources(conn, "12 Oct", "10:00", "13:00", 45, ["projector"])
    assert [r["resource_id"] for r in free] == ["R02", "R03", "R04"]
    free = db.free_resources(conn, "12 Oct", "10:00", "13:00", 45, ["microphone"])
    assert [r["resource_id"] for r in free] == ["R03"]


def test_cancel_frees_slot_and_marks_event():
    conn = make_db()
    bid = book(conn)["booking_id"]
    assert db.cancel_booking(conn, bid)["status"] == "CANCELLED"
    assert db.is_available(conn, "R01", "12 Oct", "10:00", "13:00")
    assert conn.execute("SELECT status FROM events").fetchone()[0] == "Cancelled"
    assert book(conn, title="TCS Placement Drive")["status"] == "COMMITTED"   # slot reusable
    assert db.cancel_booking(conn, 999)["status"] == "NOT FOUND"


def test_get_bookings_shape_for_e3():
    conn = make_db()
    book(conn)
    b = db.get_bookings(conn, date="12 Oct")[0]
    assert {"booking_id", "event", "date", "start", "end", "resource_id", "attendees", "status"} <= set(b)


# concurrency safety of E2 on its own (two separate connections, same slot)
def test_two_connections_same_slot_only_one_commits(tmp_path):
    path = str(tmp_path / "t.db")
    setup = make_db(path)
    ev1 = db.create_event(setup, None, "A", "E", 10)
    ev2 = db.create_event(setup, None, "B", "E", 10)
    results = []
    barrier = threading.Barrier(2)

    def worker(ev):
        conn = db.connect(path)
        barrier.wait()
        results.append(db.commit_booking(conn, ev, "R01", "12 Oct", "10:00", "13:00")["status"])
        conn.close()

    threads = [threading.Thread(target=worker, args=(e,)) for e in (ev1, ev2)]
    [t.start() for t in threads]; [t.join() for t in threads]
    assert sorted(results) == ["COMMITTED", "ROLLED BACK"]
    assert setup.execute("SELECT COUNT(*) FROM bookings").fetchone()[0] == 1


def test_backup_copies_data(tmp_path):
    conn = make_db()
    book(conn)
    dest = db.backup(conn, str(tmp_path / "backup.db"))
    copy = db.connect(dest)
    assert copy.execute("SELECT COUNT(*) FROM bookings").fetchone()[0] == 1
    assert len(db.get_resources(copy)) == 4


# TC-E2-05: boundary - capacity exactly equals attendance, facility present
def test_tc_e2_05_suitable_when_capacity_exactly_equal():
    conn = make_db()
    lab2 = db.get_resources(conn)["R02"]                       # capacity 50, projector
    assert db.check_resource_suitability(lab2, 50, ["projector"]) == {
        "suitable": True, "reason": "Capacity and facilities fit"}


# TC-E2-06: failure - capacity too small or equipment missing
def test_tc_e2_06_unsuitable_with_reason():
    conn = make_db()
    lab2 = db.get_resources(conn)["R02"]
    small = db.check_resource_suitability(lab2, 51, [])
    assert small["suitable"] is False and "Capacity 50" in small["reason"]
    missing = db.check_resource_suitability(lab2, 10, ["microphone"])
    assert missing == {"suitable": False, "reason": "Missing: microphone"}
