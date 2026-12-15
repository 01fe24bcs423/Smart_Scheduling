import alternatives as alt
import database as db


def make_db():
    conn = db.connect(":memory:")
    db.init_db(conn)
    db.seed_sample(conn)
    return conn


def book(conn, rid, start="10:00", end="13:00", title="Busy", date="12 Oct"):
    ev = db.create_event(conn, None, title, "Event", 10)
    assert db.commit_booking(conn, ev, rid, date, start, end)["status"] == "COMMITTED"


def req(**kw):
    base = {"resource_id": "R01", "date": "12 Oct", "start": "10:00", "end": "13:00",
            "attendees": 45, "needs": ["projector"]}
    base.update(kw)
    return base


# TC-E5-01: Lab 1 busy -> Lab 2 suggested for the same slot
def test_tc_e5_01_lab2_suggested_when_lab1_busy():
    conn = make_db()
    book(conn, "R01", title="AI Hackathon")
    options = alt.suggest_alternatives(conn, req())
    assert options[0]["kind"] == "ROOM" and options[0]["resource_id"] == "R02"
    assert [o["resource_id"] for o in options[:3]] == ["R02", "R03", "R04"]
    assert all(o["kind"] == "ROOM" and o["start"] == "10:00" and o["end"] == "13:00"
               for o in options[:3])
    assert all(o["kind"] == "SLOT" for o in options[3:])


def test_original_room_never_suggested():
    conn = make_db()
    assert "R01" not in [o["resource_id"] for o in alt.suggest_alternatives(conn, req())]


# TC-E5-02: every suitable room busy -> nearest free slot, ranked by closeness
def test_tc_e5_02_nearest_slot_when_all_rooms_busy():
    conn = make_db()
    for rid in ("R01", "R02", "R03", "R04"):
        book(conn, rid)
    options = alt.suggest_alternatives(conn, req())
    assert options[0]["kind"] == "SLOT"
    assert (options[0]["resource_id"], options[0]["start"], options[0]["end"]) == ("R02", "13:00", "16:00")
    distances = [abs(alt.to_minutes(o["start"]) - alt.to_minutes("10:00")) for o in options]
    assert distances == sorted(distances)


# TC-E5-03: nothing feasible -> empty list (E1 shows a message)
def test_tc_e5_03_no_feasible_alternative():
    conn = make_db()
    assert alt.suggest_alternatives(conn, req(attendees=500)) == []
    assert alt.suggest_alternatives(conn, req(needs=["stage", "microphone"])) == []


def test_equipment_need_limits_rooms():
    conn = make_db()
    book(conn, "R03")
    assert alt.suggest_alternatives(conn, req(resource_id="R03", needs=["microphone"]))[0]["kind"] == "SLOT"


def test_limit_respected():
    conn = make_db()
    for rid in ("R01", "R02", "R03", "R04"):
        book(conn, rid)
    assert len(alt.suggest_alternatives(conn, req(), limit=2)) == 2


def test_singular_computer_request_matches_computers_and_returns_same_slot_room():
    conn = make_db()
    book(conn, "R01", start="12:00", end="14:00", title="Placement Drive")
    options = alt.suggest_alternatives(conn, req(start="12:00", end="14:00",
                                                  needs=[" Computer "]))
    assert options[0]["kind"] == "ROOM"
    assert options[0]["resource_id"] == "R02"
    assert options[0]["date"] == "12 Oct"


def test_same_time_alternative_unavailable_falls_back_to_other_times():
    conn = make_db()
    for rid in ("R01", "R02", "R03", "R04"):
        book(conn, rid, start="12:00", end="14:00", title="Occupied requested slot")
    options = alt.suggest_alternatives(conn, req(start="12:00", end="14:00"))
    assert options
    assert all(option["kind"] == "SLOT" for option in options)
    assert all((option["date"], option["start"], option["end"]) !=
               ("12 Oct", "12:00", "14:00") for option in options)


def test_capacity_mismatch_excludes_same_time_resource():
    conn = make_db()
    book(conn, "R01", start="12:00", end="14:00")
    options = alt.suggest_alternatives(
        conn, req(start="12:00", end="14:00", attendees=55, needs=["computer"]))
    assert options and options[0]["kind"] == "SLOT"
    assert all(not (option["resource_id"] == "R02" and option["kind"] == "ROOM")
               for option in options)


def test_equipment_mismatch_excludes_same_time_resources():
    conn = make_db()
    book(conn, "R01", start="12:00", end="14:00")
    options = alt.suggest_alternatives(
        conn, req(start="12:00", end="14:00", needs=["stage", "microphone"]))
    assert options == []


def test_same_time_unavailability_explains_capacity_equipment_and_booking_reasons():
    conn = make_db()
    book(conn, "R01", start="12:00", end="14:00")
    book(conn, "R02", start="12:00", end="14:00")
    message = alt.explain_same_time_unavailability(
        conn, req(start="12:00", end="14:00", attendees=55, needs=["computer"]))
    assert "R02" in message and "capacity 50 is below 55 attendees" in message
    assert "R03" in message and "missing computer" in message
    assert "already booked during that time" in message


def test_overlapping_booking_excludes_same_time_resource():
    conn = make_db()
    book(conn, "R01", start="12:00", end="14:00")
    book(conn, "R02", start="11:00", end="12:30")
    options = alt.suggest_alternatives(
        conn, req(start="12:00", end="14:00", needs=["computer"]))
    assert options
    assert all(not (option["resource_id"] == "R02" and option["kind"] == "ROOM")
               for option in options)


def test_alternatives_include_later_dates_and_preserve_duration_and_hours():
    conn = make_db()
    date = "2026-12-01"
    for rid in ("R01", "R02"):
        book(conn, rid, date=date, start="08:00", end="18:00", title="Fully booked")
    options = alt.suggest_alternatives(
        conn, req(date=date, start="12:00", end="14:00", needs=["COMPUTER"]),
        limit=5, search_days=3)
    assert options
    assert all(option["date"] == "2026-12-02" for option in options)
    assert all(alt.to_minutes(option["end"]) - alt.to_minutes(option["start"]) == 120
               for option in options)
    assert all("08:00" <= option["start"] and option["end"] <= "18:00"
               for option in options)
    assert all(option["resource_id"] in {"R01", "R02"} for option in options)
