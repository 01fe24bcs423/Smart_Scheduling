import pytest
import sqlite3
from io import BytesIO
from zipfile import ZipFile
from xml.etree import ElementTree
from concurrent.futures import ThreadPoolExecutor
import app as webapp
import auth
import database as db
import validation


def make_client(tmp_path):
    flask_app = webapp.create_app(str(tmp_path / "web.db"), seed_demo=False)
    conn = db.connect(str(tmp_path / "web.db"))
    auth.register(conn, "Admin", "admin@t.test", "secret1", "Admin")
    auth.register(conn, "Org One", "o1@t.test", "secret1", "Organizer")
    auth.register(conn, "Org Two", "o2@t.test", "secret1", "Organizer")
    conn.close()
    return flask_app


def login(client, username, password="secret1", role=None):
    selected_role = role or ("Admin" if username.lower().startswith("admin") else "Organizer")
    return client.post("/login", json={"username": username, "password": password, "role": selected_role})


FORM = {"eventName": "TCS Placement Drive", "resourceId": "R01", "date": "2026-10-12",
        "start": "10:00", "end": "13:00", "attendees": 45, "needs": ["projector"]}


def full_booking(client, **over):
    r = client.post("/api/requests", json={**FORM, **over})
    assert r.status_code == 200, r.get_json()
    rid = r.get_json()["requestId"]
    return rid, client.post("/api/check", json={"requestId": rid}).get_json()


def confirmed(client, **over):
    rid, _ = full_booking(client, **over)
    response = client.post("/api/confirm", json={"request_id": rid})
    assert response.status_code == 200, response.get_json()
    return response.get_json()["booking_id"]


def edit_payload(**over):
    return {**FORM, **over}


# ---- passwords ----
def test_password_is_hashed_and_verified():
    stored = auth.hash_password("secret1")
    assert "secret1" not in stored and auth.verify_password("secret1", stored)
    assert not auth.verify_password("wrong", stored)


def test_wrong_password_rejected(tmp_path):
    c = make_client(tmp_path).test_client()
    assert login(c, "o1", "nope").status_code == 401
    assert login(c, "missing-user").status_code == 401
    assert login(c, "o1@t.test").status_code == 401  # email login is not a fallback
    assert c.get("/api/schedule").status_code == 401


def test_admin_and_organizer_username_login_are_case_insensitive(tmp_path):
    c = make_client(tmp_path).test_client()
    assert login(c, "ADMIN", role="Admin").status_code == 200
    c.get("/logout")
    assert login(c, "O1", role="Organizer").status_code == 200


def test_admin_json_logout_clears_session_cookie_and_requires_login_afterward(tmp_path):
    client = make_client(tmp_path).test_client()
    assert login(client, "admin").status_code == 200
    response = client.post("/api/logout", json={})
    assert response.status_code == 200 and response.get_json() == {"ok": True}
    assert "session=" in response.headers.get("Set-Cookie", "")
    assert "Expires=" in response.headers.get("Set-Cookie", "")
    assert client.get("/api/session").status_code == 401


def test_organizer_json_logout_invalidates_only_its_tracked_session(tmp_path):
    app = make_client(tmp_path)
    organizer, admin = app.test_client(), app.test_client()
    login(organizer, "o1"); login(admin, "admin")
    conn = db.connect(str(tmp_path / "web.db"))
    tracked = conn.execute(
        "SELECT session_id FROM organizer_sessions WHERE user_id=(SELECT user_id FROM users WHERE username='o1') "
        "AND invalidated_at IS NULL").fetchone()[0]
    conn.close()
    response = organizer.post("/api/logout", json={})
    assert response.status_code == 200 and response.get_json() == {"ok": True}
    assert "session=" in response.headers.get("Set-Cookie", "")
    assert "Expires=" in response.headers.get("Set-Cookie", "")
    conn = db.connect(str(tmp_path / "web.db"))
    row = conn.execute("SELECT invalidated_at FROM organizer_sessions WHERE session_id=?", (tracked,)).fetchone()
    conn.close()
    assert row["invalidated_at"] is not None
    assert organizer.get("/api/session").status_code == 401
    assert organizer.post("/api/activity/heartbeat").status_code == 401
    activity = admin.get("/api/organizer-management").get_json()
    assert activity["counts"]["logged_in"] == 0


def test_logout_database_failure_preserves_cookie_and_active_session_for_retry(tmp_path, monkeypatch):
    app = make_client(tmp_path)
    organizer = app.test_client()
    login(organizer, "o1")

    def fail_invalidation(*_args, **_kwargs):
        raise sqlite3.OperationalError("database temporarily unavailable")

    monkeypatch.setattr(webapp.db, "invalidate_organizer_session", fail_invalidation)
    failed = organizer.post("/api/logout", json={})
    assert failed.status_code == 500
    assert failed.get_json()["error"] == "The server could not invalidate this login session"
    assert "Max-Age=0" not in failed.headers.get("Set-Cookie", "")
    # Flask did not clear the signed login session, so the organizer can retry.
    assert organizer.get("/api/session").status_code == 200


def test_admin_session_is_not_expired_by_idle_time_and_remains_a_browser_session_cookie(tmp_path):
    client = make_client(tmp_path).test_client()
    response = login(client, "admin")
    assert response.status_code == 200
    cookie = response.headers["Set-Cookie"]
    assert "session=" in cookie and "Expires=" not in cookie and "Max-Age=" not in cookie
    # Admin sessions have no Organizer activity timeout or server-side idle expiry.
    assert client.get("/api/session").status_code == 200
    assert client.get("/api/schedule").status_code == 200


def test_organizer_idle_over_five_minutes_is_offline_only_and_delayed_heartbeat_restores_activity(tmp_path):
    app = make_client(tmp_path)
    organizer, admin = app.test_client(), app.test_client()
    login(organizer, "o1"); login(admin, "admin")
    conn = db.connect(str(tmp_path / "web.db"))
    conn.execute("UPDATE organizer_sessions SET last_active_at=datetime('now','-7 minutes') "
                 "WHERE user_id=(SELECT user_id FROM users WHERE username='o1') AND invalidated_at IS NULL")
    conn.close()
    before = admin.get("/api/organizer-management").get_json()
    assert next(row for row in before["organizers"] if row["username"] == "o1")["login_status"] == "Offline"
    # A delayed/background-throttled heartbeat must not be rejected due to the display cutoff.
    heartbeat = organizer.post("/api/activity/heartbeat")
    assert heartbeat.status_code == 200 and heartbeat.get_json()["ok"] is True
    assert organizer.get("/api/session").status_code == 200
    after = admin.get("/api/organizer-management").get_json()
    assert next(row for row in after["organizers"] if row["username"] == "o1")["login_status"] == "Online"


def test_session_restoration_after_idle_and_genuinely_invalidated_organizer_session(tmp_path):
    app = make_client(tmp_path)
    client, admin = app.test_client(), app.test_client()
    login(client, "o1"); login(admin, "admin")
    conn = db.connect(str(tmp_path / "web.db"))
    conn.execute("UPDATE organizer_sessions SET last_active_at=datetime('now','-8 minutes') "
                 "WHERE user_id=(SELECT user_id FROM users WHERE username='o1') AND invalidated_at IS NULL")
    conn.close()
    restored = client.get("/api/session")
    assert restored.status_code == 200 and restored.get_json()["username"] == "o1"
    assert client.post("/api/activity/heartbeat").status_code == 200

    conn = db.connect(str(tmp_path / "web.db"))
    conn.execute("UPDATE organizer_sessions SET invalidated_at=CURRENT_TIMESTAMP "
                 "WHERE user_id=(SELECT user_id FROM users WHERE username='o1') AND invalidated_at IS NULL")
    conn.close()
    expired = client.get("/api/session")
    assert expired.status_code == 401
    assert expired.get_json()["error"] == "Session expired. Please sign in again."
    assert client.get("/api/my-bookings").status_code == 401


def test_switching_admin_organizer_accounts_in_same_cookie_tracks_only_current_role(tmp_path):
    app = make_client(tmp_path)
    shared, observer = app.test_client(), app.test_client()
    login(shared, "admin", role="Admin")
    assert shared.get("/api/session").get_json()["role"] == "Admin"
    login(shared, "o1", role="Organizer")
    assert shared.get("/api/session").get_json()["role"] == "Organizer"
    assert shared.get("/api/organizer-management").status_code == 403
    login(observer, "admin", role="Admin")
    login(shared, "admin", role="Admin")
    assert shared.get("/api/session").get_json()["role"] == "Admin"
    assert shared.get("/api/my-bookings").status_code == 403
    activity = observer.get("/api/organizer-management").get_json()
    assert next(row for row in activity["organizers"] if row["username"] == "o1")["login_status"] == "Offline"


# TC-E1-01: valid request -> confirmation, then cancel frees the slot
def test_tc_e1_01_create_confirm_and_cancel(tmp_path):
    c = make_client(tmp_path).test_client()
    login(c, "o1")
    rid, check = full_booking(c)
    assert check["status"] == "OK"
    done = c.post("/api/confirm", json={"request_id": rid})
    assert done.status_code == 200 and done.get_json()["status"] == "CONFIRMED"
    booking_id = done.get_json()["booking_id"]
    assert c.post(f"/api/my-bookings/{booking_id}/cancel").get_json()["status"] == "CANCELLED"
    _, again = full_booking(c)
    assert again["status"] == "OK"


# TC-E1-02: invalid input -> clear messages, nothing created
def test_tc_e1_02_validation_messages(tmp_path):
    c = make_client(tmp_path).test_client()
    login(c, "o1")
    r = c.post("/api/requests", json={**FORM, "start": "13:00", "end": "10:00", "attendees": "abc"})
    assert r.status_code == 400
    errors = r.get_json()["errors"]
    assert "End time must be after start time" in errors["end"] and "attendees" in errors
    assert db.connect(str(tmp_path / "web.db")).execute("SELECT COUNT(*) FROM events").fetchone()[0] == 0


def test_validation_unit():
    clean, errors = validation.validate_event_form(FORM)
    assert errors == {} and clean["needs"] == ["projector"]
    _, errors = validation.validate_event_form({**FORM, "date": "12/10/2026", "start": "9:00"})
    assert "date" in errors and "start" in errors


@pytest.mark.parametrize("raw", ["projector, computer", "projector and computer",
                                  "projector computer", "PROJECTORS COMPUTERS"])
def test_requirement_lists_match_catalog_separators_case_and_plural(raw):
    catalog = ["projector", "computers"]
    clean, errors = validation.validate_event_form({**FORM, "needs": raw}, catalog)
    assert errors == {}
    assert clean["needs"] == ["projector", "computer"]


def test_requirement_parser_preserves_multiword_catalog_name_and_reports_unknown():
    clean, errors = validation.validate_event_form(
        {**FORM, "needs": "display board and projector"},
        ["Display board", "projector"])
    assert errors == {} and clean["needs"] == ["display board", "projector"]
    clean, errors = validation.validate_event_form(
        {**FORM, "needs": "research and development"}, ["research and development"])
    assert errors == {} and clean["needs"] == ["research and development"]
    _, errors = validation.validate_event_form({**FORM, "needs": "projector mystery device"},
                                                ["projector", "computers"])
    assert errors["needs"] == "Unrecognized requirement: mystery device"


def test_unknown_requirement_rejected_before_event_is_created(tmp_path):
    c = make_client(tmp_path).test_client()
    login(c, "o1")
    response = c.post("/api/requests", json={**FORM, "needs": "projector, teleportation device"})
    assert response.status_code == 400
    assert "teleportation device" in response.get_json()["errors"]["needs"]
    conn = db.connect(str(tmp_path / "web.db"))
    assert conn.execute("SELECT COUNT(*) FROM events").fetchone()[0] == 0
    conn.close()


def test_conflict_check_explains_when_no_valid_alternatives_exist(tmp_path):
    c = make_client(tmp_path).test_client()
    login(c, "o1")
    created = c.post("/api/requests", json={**FORM, "attendees": 1000}).get_json()
    checked = c.post("/api/check", json={"requestId": created["requestId"]}).get_json()
    assert checked["status"] == "CONFLICT"
    assert checked["alternatives"] == []
    assert "No valid alternatives are available" in checked["message"]


# TC-E1-03: role check - Organizer cannot edit resources
def test_tc_e1_03_organizer_cannot_add_resource(tmp_path):
    c = make_client(tmp_path).test_client()
    login(c, "o1")
    r = c.post("/api/resources", json={"name": "Lab 3", "type": "Lab", "capacity": 40})
    assert r.status_code == 403


def test_admin_adds_resource_and_can_manage_booking(tmp_path):
    c = make_client(tmp_path).test_client()
    login(c, "admin")
    r = c.post("/api/resources", json={"name": "Computer Lab 3", "type": "Lab", "capacity": 40,
                                       "facilities": "projector, computers"})
    assert r.status_code == 200 and r.get_json()["resource_id"] == "R05"     # TC-E2-01 via web
    rid, check = full_booking(c)
    assert check["status"] == "OK"
    booking = c.post("/api/confirm", json={"request_id": rid})
    assert booking.status_code == 200 and booking.get_json()["status"] == "CONFIRMED"
    assert c.post("/api/resources", json={"name": "", "type": "Lab", "capacity": 0}).status_code == 400


# TC-E1-04: schedule filter
def test_tc_e1_04_schedule_filter(tmp_path):
    flask_app = make_client(tmp_path)
    c = flask_app.test_client()
    login(c, "o1")
    for resource in ("R01", "R02"):
        rid, _ = full_booking(c, resourceId=resource)
        c.post("/api/confirm", json={"request_id": rid})
    login(c, "admin")
    assert len(c.get("/api/schedule").get_json()) == 2
    only = c.get("/api/schedule?resource_id=R01").get_json()
    assert len(only) == 1 and only[0]["resource_id"] == "R01"
    assert c.get("/api/schedule?date=2030-01-01").get_json() == []


def test_resource_details_separate_catalog_equipment_from_room_features_without_room_quantities(tmp_path):
    c = make_client(tmp_path).test_client()
    login(c, "o1")
    response = c.get("/api/resources")
    assert response.status_code == 200
    rooms = {room["resource_id"]: room for room in response.get_json()}
    assert rooms["R01"]["name"] == "Computer Lab 1" and rooms["R01"]["capacity"] == 60
    assert rooms["R01"]["equipment"] == [{"equipment_id": "projector", "name": "Projector"}]
    assert rooms["R01"]["facilities"] == ["computers", "projector"]
    assert rooms["R01"]["features"] == ["computers"]
    assert rooms["R03"]["equipment"] == [
        {"equipment_id": "microphone", "name": "Microphone"},
        {"equipment_id": "projector", "name": "Projector"},
    ]
    assert rooms["R04"]["features"] == ["audio", "stage"]
    assert all("quantity" not in item for room in rooms.values() for item in room["equipment"])


def test_resource_availability_preview_uses_confirmed_slot_without_changing_booking_workflow(tmp_path):
    app = make_client(tmp_path)
    organizer, other = app.test_client(), app.test_client()
    login(organizer, "o1")
    login(other, "o2")
    url = f"/api/resources/R01/availability?date={FORM['date']}&start=10:30&end=11:30"
    assert organizer.get(url).get_json()["available"] is True
    confirmed(organizer, start="11:00", end="12:00")
    assert organizer.get(url).get_json()["available"] is False
    assert organizer.get(url.replace("R01", "R99")).status_code == 404
    assert organizer.get(url.replace("start=10:30&end=11:30", "start=12:00&end=13:00")).get_json()["available"] is True
    assert other.get(url).status_code == 200


def equipment_request(client, equipment_id="microphone", quantity=1, **over):
    payload = {"equipment_id": equipment_id, "quantity": quantity,
               "date": FORM["date"], "start": "14:00", "end": "16:00",
               "purpose": "Guest lecture audio"}
    payload.update(over)
    return client.post("/api/equipment-requests", json=payload)


def test_resource_edit_and_equipment_inventory_admin_only(tmp_path):
    app = make_client(tmp_path)
    admin, organizer = app.test_client(), app.test_client()
    login(admin, "admin"); login(organizer, "o1")
    assert organizer.get("/api/admin/resources").status_code == 403
    assert organizer.put("/api/resources/R01", json={"name": "Intrusion", "type": "Lab",
        "capacity": 70, "facilities": "projector", "status": "Inactive"}).status_code == 403
    assert organizer.get("/api/admin/equipment").status_code == 403
    assert organizer.post("/api/equipment", json={"name": "Laptop", "total_qty": 2}).status_code == 403
    assert organizer.put("/api/equipment/microphone", json={"name": "Mic", "total_qty": 3}).status_code == 403
    edited = admin.put("/api/resources/R01", json={"name": "Computer Lab East", "type": "Lab",
        "capacity": 70, "facilities": "computers, projector, accessible", "status": "Inactive"})
    assert edited.status_code == 200 and edited.get_json()["status"] == "UPDATED"
    all_resources = {row["resource_id"]: row for row in admin.get("/api/admin/resources").get_json()}
    assert all_resources["R01"]["name"] == "Computer Lab East"
    assert all_resources["R01"]["capacity"] == 70 and all_resources["R01"]["status"] == "Inactive"
    assert "R01" not in {row["resource_id"] for row in admin.get("/api/resources").get_json()}
    added = admin.post("/api/equipment", json={"name": "Wireless speakers", "total_qty": 3})
    assert added.status_code == 201
    equipment_id = added.get_json()["equipment_id"]
    updated = admin.put(f"/api/equipment/{equipment_id}", json={"name": "Wireless speakers", "total_qty": 4, "status": "Active"})
    assert updated.status_code == 200
    assert any(item["equipment_id"] == equipment_id and item["total_qty"] == 4
               for item in admin.get("/api/admin/equipment").get_json())


def test_organizer_equipment_request_visibility_admin_decisions_and_release(tmp_path):
    app = make_client(tmp_path)
    one, two, admin = app.test_client(), app.test_client(), app.test_client()
    login(one, "o1"); login(two, "o2"); login(admin, "admin")
    assert one.get("/api/admin/equipment").status_code == 403
    assert one.post("/api/equipment-requests/1/approve").status_code == 403
    first = equipment_request(one, quantity=2)
    assert first.status_code == 201 and first.get_json()["status"] == "Pending"
    first_id = first.get_json()["request_id"]
    second = equipment_request(two, purpose="Other organizer request")
    assert second.status_code == 201
    second_id = second.get_json()["request_id"]
    assert {row["request_id"] for row in one.get("/api/equipment-requests").get_json()} == {first_id}
    assert len(admin.get("/api/equipment-requests").get_json()) == 2
    assert one.post(f"/api/equipment-requests/{second_id}/cancel").status_code == 403
    approved = admin.post(f"/api/equipment-requests/{first_id}/approve")
    assert approved.status_code == 200 and approved.get_json()["status"] == "APPROVED"
    lower_than_allocated = admin.put("/api/equipment/microphone", json={
        "name": "Microphone", "total_qty": 1, "status": "Active",
    })
    assert lower_than_allocated.status_code == 409
    stock = {item["equipment_id"]: item for item in one.get(
        f"/api/equipment?date={FORM['date']}&start=14:30&end=15:00").get_json()}
    assert stock["microphone"]["total_qty"] == 2 and stock["microphone"]["available_qty"] == 0
    assert admin.post(f"/api/equipment-requests/{first_id}/complete").get_json()["status"] == "COMPLETED"
    stock = {item["equipment_id"]: item for item in one.get(
        f"/api/equipment?date={FORM['date']}&start=14:30&end=15:00").get_json()}
    assert stock["microphone"]["available_qty"] == 2
    assert admin.post(f"/api/equipment-requests/{second_id}/approve").status_code == 200
    assert two.post(f"/api/equipment-requests/{second_id}/cancel").get_json()["status"] == "CANCELLED"
    pending_id = equipment_request(one, purpose="Another request").get_json()["request_id"]
    assert admin.post(f"/api/equipment-requests/{pending_id}/reject", json={}).status_code == 400
    rejected = admin.post(f"/api/equipment-requests/{pending_id}/reject", json={"reason": "Not required for this event"})
    assert rejected.status_code == 200 and rejected.get_json()["status"] == "REJECTED"
    rejected_row = next(row for row in one.get("/api/equipment-requests").get_json()
                        if row["request_id"] == pending_id)
    assert rejected_row["status"] == "Rejected" and rejected_row["decision_reason"] == "Not required for this event"


def test_equipment_approval_checks_stock_period_and_concurrent_approvals_are_serialized(tmp_path):
    app = make_client(tmp_path)
    one, two, admin_a, admin_b = (app.test_client() for _ in range(4))
    login(one, "o1"); login(two, "o2"); login(admin_a, "admin"); login(admin_b, "admin")
    conn = db.connect(str(tmp_path / "web.db"))
    conn.execute("UPDATE equipment SET total_qty=1 WHERE equipment_id='microphone'")
    conn.close()
    a = equipment_request(one, quantity=1).get_json()["request_id"]
    b = equipment_request(two, quantity=1).get_json()["request_id"]
    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(lambda args: args[0].post(f"/api/equipment-requests/{args[1]}/approve"),
                                  [(admin_a, a), (admin_b, b)]))
    assert sorted(response.status_code for response in responses) == [200, 409]
    rejected = next(response for response in responses if response.status_code == 409).get_json()
    assert rejected["available_qty"] == 0 and "Only 0 available" in rejected["reason"]


def test_equipment_approval_includes_existing_booking_allocations_and_return_releases_stock(tmp_path):
    app = make_client(tmp_path)
    owner, organizer, admin = app.test_client(), app.test_client(), app.test_client()
    login(owner, "o1"); login(organizer, "o2"); login(admin, "admin")
    bid = confirmed(owner, start="14:00", end="16:00")
    conn = db.connect(str(tmp_path / "web.db"))
    conn.execute("INSERT INTO booking_equipment(booking_id,equipment_id,quantity) VALUES (?,?,?)",
                 (bid, "microphone", 1))
    conn.execute("UPDATE equipment SET total_qty=1 WHERE equipment_id='microphone'")
    conn.close()
    request_id = equipment_request(organizer, quantity=1).get_json()["request_id"]
    insufficient = admin.post(f"/api/equipment-requests/{request_id}/approve")
    assert insufficient.status_code == 409 and insufficient.get_json()["available_qty"] == 0
    # The room booking stays intact and its equipment remains allocated.
    assert next(row for row in admin.get("/api/schedule").get_json() if row["booking_id"] == bid)["status"] == "Confirmed"


# TC-API-01: missing field
def test_tc_api_01_missing_field_400(tmp_path):
    c = make_client(tmp_path).test_client()
    login(c, "o1")
    bad = {k: v for k, v in FORM.items() if k != "date"}
    r = c.post("/api/requests", json=bad)
    assert r.status_code == 400 and "date" in r.get_json()["errors"]
    assert c.post("/api/requests", json={**FORM, "resourceId": "R99"}).status_code == 400


# conflict -> alternatives -> accept alternative (E1 -> E3 -> E5 -> E4 -> E2)
def test_conflict_shows_alternatives_and_accepting_one_works(tmp_path):
    flask_app = make_client(tmp_path)
    one, two, admin = (flask_app.test_client() for _ in range(3))
    login(one, "o1"); login(two, "o2"); login(admin, "admin")
    assert admin.get("/api/conflicts").get_json() == []
    assert two.get("/api/conflicts").status_code == 403
    rid1, check1 = full_booking(one, eventName="AI Hackathon", attendees=55)
    assert one.post("/api/confirm", json={"request_id": rid1}).status_code == 200
    rid2, check2 = full_booking(two)
    assert check2["status"] == "CONFLICT" and check2["conflicts"][0]["type"] == "TIME"
    history = admin.get("/api/conflicts").get_json()
    assert len(history) == 1
    assert history[0]["event_name"] == FORM["eventName"]
    assert history[0]["resource_id"] == "R01"
    assert history[0]["resource_name"] == "Computer Lab 1"
    assert history[0]["date"] == FORM["date"]
    assert history[0]["start"] == FORM["start"] and history[0]["end"] == FORM["end"]
    assert history[0]["reasons"][0]["type"] == "TIME"
    assert history[0]["resolution_status"] == "Open"
    assert check2["alternatives"][0]["resource_id"] == "R02"
    alt = two.post("/api/alternatives", json={"request_id": rid2}).get_json()
    assert alt["options"][0]["resource_id"] == "R02"
    # direct confirm of the clashing room is refused (409) and alternatives come back
    refused = two.post("/api/confirm", json={"request_id": rid2})
    assert refused.status_code == 409 and refused.get_json()["alternatives"]
    accepted = two.post("/api/confirm", json={"request_id": rid2,
                                              "choice": check2["alternatives"][0]})
    assert accepted.status_code == 200 and accepted.get_json()["resource_id"] == "R02"
    unresolved = admin.get("/api/conflicts").get_json()
    assert len(unresolved) == 1 and unresolved[0]["resolution_status"] == "Open"
    resolution = admin.post(f"/api/conflicts/{unresolved[0]['conflict_id']}/resolve", json={
        "action_taken": "Confirmed alternative room",
        "resolution_details": "The organizer accepted the available room for the requested time.",
        "confirm_corrective_action": True,
    })
    assert resolution.status_code == 200
    resolved = admin.get("/api/conflicts").get_json()
    assert len(resolved) == 1 and resolved[0]["resolution_status"] == "Resolved"
    assert resolved[0]["resolution_note"] == "The organizer accepted the available room for the requested time."
    assert resolved[0]["resolution_action"] == "Confirmed alternative room"
    assert resolved[0]["resolved_by"] == "admin" and resolved[0]["resolution_recorded_at"]


def test_api_check_handles_legacy_event_unique_conflict_schema(tmp_path):
    path = str(tmp_path / "legacy-conflict-schema.db")
    legacy_schema = db.SCHEMA.replace(
        "UNIQUE (event_id, resource_id, conflict_date, start_time, end_time)",
        "UNIQUE (event_id)",
    )
    assert legacy_schema != db.SCHEMA
    conn = db.connect(path)
    conn.executescript(legacy_schema)
    db.init_db(conn)
    db.seed_sample(conn)
    auth.register(conn, "Admin", "admin@t.test", "secret1", "Admin")
    organizer_id = auth.register(conn, "Organizer", "o1@t.test", "secret1", "Organizer")
    busy_event_id = db.create_event(conn, organizer_id, "Existing booking", None, 20)
    booked = db.commit_booking(conn, busy_event_id, "R01", FORM["date"], FORM["start"], FORM["end"])
    assert booked["status"] == "COMMITTED"
    conn.close()

    flask_app = webapp.create_app(path, seed_demo=False)
    organizer, admin = flask_app.test_client(), flask_app.test_client()
    login(organizer, "o1")
    created = organizer.post("/api/requests", json=FORM)
    request_id = created.get_json()["requestId"]
    for _ in range(2):
        checked = organizer.post("/api/check", json={"requestId": request_id})
        assert checked.status_code == 200 and checked.get_json()["status"] == "CONFLICT"

    login(admin, "admin")
    history = admin.get("/api/conflicts").get_json()
    assert len(history) == 1
    assert history[0]["event_name"] == FORM["eventName"]
    assert history[0]["resolution_status"] == "Open"

    cleanup = db.connect(path)
    db.cancel_booking(cleanup, booked["booking_id"])
    cleanup.close()
    rechecked = organizer.post("/api/check", json={"requestId": request_id})
    assert rechecked.status_code == 200 and rechecked.get_json()["status"] == "OK"
    history = admin.get("/api/conflicts").get_json()
    assert len(history) == 1 and history[0]["resolution_status"] == "Open"


def test_conflict_resolution_is_admin_only_validated_immutable_and_single_use(tmp_path):
    app = make_client(tmp_path)
    organizer, admin = app.test_client(), app.test_client()
    login(organizer, "o1")
    assert confirmed(organizer, eventName="Existing event")
    rid, checked = full_booking(organizer, eventName="Conflicted event")
    assert checked["status"] == "CONFLICT"
    record = admin.get("/api/conflicts")
    assert record.status_code == 401
    login(admin, "admin")
    conflict = admin.get("/api/conflicts").get_json()[0]
    url = f"/api/conflicts/{conflict['conflict_id']}/resolve"
    valid = {
        "action_taken": "Moved to an available room",
        "resolution_details": "The organizer was assigned a free room after the clash was reviewed.",
        "confirm_corrective_action": True,
        "admin_user_id": 999999,
    }
    assert organizer.post(url, json=valid).status_code == 403
    assert admin.post(url, json={**valid, "resolution_details": "too short"}).status_code == 400
    assert admin.post(url, json={**valid, "confirm_corrective_action": False}).status_code == 400
    assert admin.get("/api/conflicts").get_json()[0]["resolution_status"] == "Open"

    original = {key: conflict[key] for key in ("event_id", "event_name", "resource_id", "date", "start", "end", "reasons")}
    assert admin.post(url, json=valid).status_code == 200
    duplicate = admin.post(url, json=valid)
    assert duplicate.status_code == 409
    resolved = admin.get("/api/conflicts").get_json()[0]
    assert {key: resolved[key] for key in original} == original
    assert resolved["resolved_by"] == "admin"
    assert resolved["resolution_action"] == valid["action_taken"]
    assert resolved["resolution_details"] == valid["resolution_details"]
    assert resolved["resolved_by_user_id"] != valid["admin_user_id"]


def test_cannot_use_or_cancel_someone_elses_request(tmp_path):
    flask_app = make_client(tmp_path)
    one, two = flask_app.test_client(), flask_app.test_client()
    login(one, "o1"); login(two, "o2")
    rid, _ = full_booking(one)
    assert two.post("/api/check", json={"requestId": rid}).status_code == 403
    done = one.post("/api/confirm", json={"request_id": rid}).get_json()
    assert two.post("/api/cancel", json={"booking_id": done["booking_id"]}).status_code == 403


def test_edit_booking_success_preserves_id_and_updates_schedule(tmp_path):
    c = make_client(tmp_path).test_client(); login(c, "o1")
    bid = confirmed(c)
    response = c.post(f"/api/my-bookings/{bid}/edit", json=edit_payload(
        eventName="Updated Drive", date="2026-10-13", start="11:00", end="14:00", attendees=40))
    assert response.status_code == 200 and response.get_json()["booking_id"] == bid
    row = next(b for b in c.get("/api/schedule").get_json() if b["booking_id"] == bid)
    assert (row["event"], row["date"], row["start"], row["attendees"]) == ("Updated Drive", "2026-10-13", "11:00", 40)
    conn = db.connect(str(tmp_path / "web.db"))
    assert conn.execute("SELECT COUNT(*) FROM bookings").fetchone()[0] == 1
    conn.close()


def test_my_bookings_requires_organizer_and_returns_only_current_organizers_rows(tmp_path):
    app = make_client(tmp_path)
    owner, other, admin, anonymous = (app.test_client() for _ in range(4))
    login(owner, "o1"); first_id = confirmed(owner)
    login(other, "o2")
    second_id = confirmed(other, resourceId="R02", eventName="Other Organizer Event")
    assert anonymous.get("/api/my-bookings").status_code == 401
    login(admin, "admin")
    denied = admin.get("/api/my-bookings")
    assert denied.status_code == 403
    assert denied.get_json()["error"] == "My Bookings is available to Organizers only"
    login(owner, "o1")
    response = owner.get("/api/my-bookings")
    assert response.status_code == 200
    rows = response.get_json()
    assert [row["booking_id"] for row in rows] == [first_id]
    assert rows[0]["can_edit"] is True
    assert {"event", "booking_id", "date", "start", "end", "resource_id", "attendees", "status"} <= set(rows[0])
    assert second_id not in [row["booking_id"] for row in rows]
    department_rows = owner.get("/api/schedule").get_json()
    assert len(department_rows) == 2
    assert all(row["can_edit"] is False for row in department_rows)


def test_my_bookings_owner_can_edit_and_cancel_only_their_confirmed_booking(tmp_path):
    app = make_client(tmp_path)
    owner, other = app.test_client(), app.test_client()
    login(owner, "o1"); own_id = confirmed(owner)
    login(other, "o2"); other_id = confirmed(other, resourceId="R02", eventName="Private event")
    my_ids = {row["booking_id"] for row in owner.get("/api/my-bookings").get_json()}
    assert my_ids == {own_id}
    generic_edit = owner.post(f"/api/bookings/{own_id}/edit", json=edit_payload(eventName="Direct All Bookings edit"))
    generic_cancel = owner.post("/api/cancel", json={"booking_id": own_id})
    assert generic_edit.status_code == 403 and generic_cancel.status_code == 403
    edited = owner.post(f"/api/my-bookings/{own_id}/edit", json=edit_payload(eventName="My updated event"))
    assert edited.status_code == 200 and edited.get_json()["booking_id"] == own_id
    denied_edit = owner.post(f"/api/my-bookings/{other_id}/edit", json=edit_payload(eventName="Not mine"))
    denied_cancel = owner.post(f"/api/my-bookings/{other_id}/cancel")
    assert denied_edit.status_code == 403 and denied_cancel.status_code == 403
    cancelled = owner.post(f"/api/my-bookings/{own_id}/cancel")
    assert cancelled.status_code == 200 and cancelled.get_json()["status"] == "CANCELLED"
    assert owner.get("/api/my-bookings").get_json() == []
    assert {row["booking_id"] for row in other.get("/api/my-bookings").get_json()} == {other_id}


def test_edit_conflict_returns_alternatives_and_preserves_original(tmp_path):
    c = make_client(tmp_path).test_client(); login(c, "o1")
    bid = confirmed(c)
    confirmed(c, resourceId="R02", eventName="Other booking")
    payload = edit_payload(resourceId="R02", start="10:00", end="13:00")
    response = c.post(f"/api/my-bookings/{bid}/edit", json=payload)
    assert response.status_code == 409 and response.get_json()["alternatives"]
    row = next(b for b in c.get("/api/schedule").get_json() if b["booking_id"] == bid)
    assert row["resource_id"] == "R01" and row["date"] == FORM["date"]


def test_edit_capacity_and_facility_failures_leave_booking_unchanged(tmp_path):
    c = make_client(tmp_path).test_client(); login(c, "o1")
    bid = confirmed(c)
    for update, reason in [({"attendees": 61}, "Capacity"), ({"needs": "stage"}, "Missing")]:
        response = c.post(f"/api/my-bookings/{bid}/edit", json=edit_payload(**update))
        assert response.status_code == 409 and reason in response.get_json()["reason"]
        row = next(b for b in c.get("/api/schedule").get_json() if b["booking_id"] == bid)
        assert row["attendees"] == FORM["attendees"] and row["needs"] == ["projector"]


def test_edit_equipment_stock_failure_is_atomic(tmp_path):
    c = make_client(tmp_path).test_client(); login(c, "o1")
    bid = confirmed(c, resourceId="R03", needs="microphone")
    conn = db.connect(str(tmp_path / "web.db"))
    conn.execute("INSERT INTO booking_equipment(booking_id,equipment_id,quantity) VALUES (?,?,?)",
                 (bid, "microphone", 2))
    conn.close()
    response = c.post(f"/api/my-bookings/{bid}/edit", json=edit_payload(resourceId="R03", needs="microphone", equipment="microphone:3"))
    assert response.status_code == 409 and "Not enough microphone" in response.get_json()["reason"]
    row = next(b for b in c.get("/api/schedule").get_json() if b["booking_id"] == bid)
    assert row["equipment"] == {"microphone": 2}


def test_organizer_cannot_edit_another_organizers_booking_but_admin_can(tmp_path):
    app = make_client(tmp_path)
    owner, other, admin = (app.test_client() for _ in range(3))
    login(owner, "o1"); bid = confirmed(owner)
    login(other, "o2")
    denied = other.post(f"/api/my-bookings/{bid}/edit", json=edit_payload(eventName="Intrusion"))
    assert denied.status_code == 403
    login(admin, "admin")
    allowed = admin.post(f"/api/bookings/{bid}/edit", json=edit_payload(eventName="Admin update"))
    assert allowed.status_code == 200
    row = next(b for b in admin.get("/api/schedule").get_json() if b["booking_id"] == bid)
    assert row["event"] == "Admin update"


def test_admin_can_edit_and_cancel_any_organizers_booking(tmp_path):
    app = make_client(tmp_path)
    owner, admin = app.test_client(), app.test_client()
    login(owner, "o2"); bid = confirmed(owner)
    login(admin, "admin")
    edited = admin.post(f"/api/bookings/{bid}/edit", json=edit_payload(eventName="Admin managed"))
    assert edited.status_code == 200
    cancelled = admin.post("/api/cancel", json={"booking_id": bid})
    assert cancelled.status_code == 200 and cancelled.get_json()["status"] == "CANCELLED"


def test_organizer_activity_api_is_admin_only_and_returns_account_counts_without_secrets(tmp_path):
    app = make_client(tmp_path)
    organizer, admin, anonymous = app.test_client(), app.test_client(), app.test_client()
    assert anonymous.get("/api/organizer-management").status_code == 401
    login(organizer, "o1")
    assert organizer.get("/api/organizer-management").status_code == 403
    conn = db.connect(str(tmp_path / "web.db"))
    auth.register(conn, "Pending Organizer", "pending@t.test", "secret1", "Organizer")
    user = db.get_user_by_email(conn, "pending@t.test")
    conn.execute("UPDATE users SET account_status='Pending' WHERE user_id=?", (user["user_id"],))
    conn.close()
    login(admin, "admin")
    response = admin.get("/api/organizer-management")
    assert response.status_code == 200
    data = response.get_json()
    assert data["counts"] == {"total": 3, "approved": 2, "pending": 1, "logged_in": 1}
    row = next(item for item in data["organizers"] if item["username"] == "o1")
    assert row["login_status"] == "Online"
    assert row["last_login_at"] and row["last_active_at"]
    assert not ({"password", "password_hash", "token", "session_id", "activity_session_id"}
                & set(row))


def test_scheduling_analytics_api_is_admin_only_and_validates_range(tmp_path):
    app = make_client(tmp_path)
    anonymous, organizer, admin = (app.test_client() for _ in range(3))
    assert anonymous.get("/api/analytics/scheduling?start_date=2026-11-01&end_date=2026-11-30").status_code == 401
    login(organizer, "o1")
    assert organizer.get("/api/analytics/scheduling?start_date=2026-11-01&end_date=2026-11-30").status_code == 403
    login(admin, "admin")
    assert admin.get("/api/analytics/scheduling?start_date=bad&end_date=2026-11-30").status_code == 400
    assert admin.get("/api/analytics/scheduling?start_date=2026-12-01&end_date=2026-11-30").status_code == 400

    conn = db.connect(str(tmp_path / "web.db"))
    organizer_id = db.get_user_by_username(conn, "o1")["user_id"]
    event_id = db.create_event(conn, organizer_id, "Analytics event", "Talk", 20)
    db.commit_booking(conn, event_id, "R01", "2026-11-06", "09:00", "11:00")
    conn.execute("INSERT INTO conflict_history(event_id,event_name,resource_id,resource_name,conflict_date,"
                 "start_time,end_time,reasons_json) VALUES (?,?,?,?,?,?,?,?)",
                 (event_id, "Analytics event", "R01", "Computer Lab 1", "2026-11-06", "09:00", "11:00", "[]"))
    conn.close()

    data = admin.get("/api/analytics/scheduling?start_date=2026-11-01&end_date=2026-11-10").get_json()
    assert data["summary"] == {"total_events": 1, "confirmed_events": 1,
                               "open_conflicts": 1, "resolved_conflicts": 0}
    assert data["range"] == {"start_date": "2026-11-01", "end_date": "2026-11-10", "days": 10}
    assert data["monthly_trend"] == [{"month": "2026-11", "confirmed_events": 1}]
    assert next(room for room in data["rooms"] if room["resource_id"] == "R01")["utilization_percent"] == 2


def test_booking_history_records_create_edit_cancel_actor_and_change_snapshots(tmp_path):
    app = make_client(tmp_path)
    organizer, admin = app.test_client(), app.test_client()
    login(organizer, "o1")
    request_id, _ = full_booking(organizer)
    confirmed_response = organizer.post("/api/confirm", json={
        "request_id": request_id, "actor_username": "spoofed-user"})
    assert confirmed_response.status_code == 200
    booking_id = confirmed_response.get_json()["booking_id"]
    conn = db.connect(str(tmp_path / "web.db"))
    created = db.get_booking_history(conn)
    conn.close()
    assert len(created) == 1
    assert created[0]["action"] == "Created"
    assert created[0]["actor_username"] == "o1"
    assert created[0]["organizer_username"] == "o1"
    assert created[0]["booking_id"] == booking_id
    assert "spoofed-user" not in str(created[0])

    edited = organizer.post(f"/api/my-bookings/{booking_id}/edit",
                            json=edit_payload(eventName="Owner edit", attendees=44))
    assert edited.status_code == 200
    login(admin, "admin")
    admin_edit = admin.post(f"/api/bookings/{booking_id}/edit",
                            json=edit_payload(eventName="Admin edit", attendees=45))
    assert admin_edit.status_code == 200
    cancelled = admin.post("/api/cancel", json={"booking_id": booking_id})
    assert cancelled.status_code == 200 and cancelled.get_json()["status"] == "CANCELLED"

    history = admin.get("/api/booking-history").get_json()
    assert [entry["action"] for entry in history] == ["Cancelled", "Edited", "Edited", "Created"]
    assert [entry["actor_username"] for entry in history] == ["admin", "admin", "o1", "o1"]
    assert history[2]["changes"]["fields"]["event_name"] == {
        "previous": FORM["eventName"], "updated": "Owner edit"}
    assert history[1]["changes"]["fields"]["event_name"] == {
        "previous": "Owner edit", "updated": "Admin edit"}
    assert history[0]["changes"]["updated"]["status"] == "Cancelled"
    assert history[0]["changes"]["previous"]["event_name"] == "Admin edit"


def test_booking_history_admin_only_filters_and_audit_immutability(tmp_path):
    app = make_client(tmp_path)
    anonymous, organizer, admin = (app.test_client() for _ in range(3))
    assert anonymous.get("/api/booking-history").status_code == 401
    login(organizer, "o1")
    assert organizer.get("/api/booking-history").status_code == 403
    request_id, _ = full_booking(organizer, eventName="Filterable event")
    assert organizer.post("/api/confirm", json={"request_id": request_id}).status_code == 200
    login(admin, "admin")
    rows = admin.get("/api/booking-history?event=Filterable&organizer=o1&action=Created").get_json()
    assert len(rows) == 1 and rows[0]["event_name"] == "Filterable event"
    occurred = rows[0]["occurred_at"][:10]
    in_range = admin.get(f"/api/booking-history?start_date={occurred}&end_date={occurred}").get_json()
    assert len(in_range) == 1
    assert admin.get("/api/booking-history?action=Unknown").status_code == 400
    assert admin.get("/api/booking-history?start_date=2026-12-01&end_date=2026-11-01").status_code == 400

    conn = db.connect(str(tmp_path / "web.db"))
    audit_id = rows[0]["audit_id"]
    with pytest.raises(sqlite3.IntegrityError, match="immutable"):
        conn.execute("UPDATE booking_audit_log SET actor_username='changed' WHERE audit_id=?", (audit_id,))
    with pytest.raises(sqlite3.IntegrityError, match="immutable"):
        conn.execute("DELETE FROM booking_audit_log WHERE audit_id=?", (audit_id,))
    conn.close()


def test_failed_booking_operations_do_not_create_success_audit_entries(tmp_path):
    client = make_client(tmp_path).test_client()
    login(client, "o1")
    booking_id = confirmed(client)
    conn = db.connect(str(tmp_path / "web.db"))
    before = conn.execute("SELECT COUNT(*) FROM booking_audit_log").fetchone()[0]
    conn.close()
    conflict_request = client.post("/api/requests", json=edit_payload(eventName="Conflicted event"))
    assert conflict_request.status_code == 200
    request_id = conflict_request.get_json()["requestId"]
    conflict_check = client.post("/api/check", json={"requestId": request_id})
    assert conflict_check.get_json()["status"] == "CONFLICT"
    failed_create = client.post("/api/confirm", json={"request_id": request_id})
    failed_edit = client.post(f"/api/my-bookings/{booking_id}/edit",
                             json=edit_payload(attendees=10000))
    missing_cancel = client.post("/api/my-bookings/9999/cancel")
    assert failed_create.status_code == 409
    assert failed_edit.status_code == 409
    assert missing_cancel.status_code == 403  # no record with that owner; route denies before cancellation
    conn = db.connect(str(tmp_path / "web.db"))
    assert conn.execute("SELECT COUNT(*) FROM booking_audit_log").fetchone()[0] == before
    conn.close()


def test_timetable_export_api_is_admin_only_filters_sorts_and_returns_safe_fields(tmp_path):
    app = make_client(tmp_path)
    anonymous, organizer, admin = (app.test_client() for _ in range(3))
    path = "/api/timetable/export?start_date=2026-11-01&end_date=2026-11-30"
    assert anonymous.get(path).status_code == 401
    login(organizer, "o1")
    assert organizer.get(path).status_code == 403
    early = confirmed(organizer, eventName="Early event", date="2026-11-03", start="09:00", end="10:00")
    late = confirmed(organizer, eventName="Late event", date="2026-11-03", start="13:00", end="14:00", resourceId="R02")
    other_month = confirmed(organizer, eventName="Outside range", date="2026-12-02", start="09:00", end="10:00")
    conn = db.connect(str(tmp_path / "web.db"))
    conn.execute("UPDATE bookings SET status='Rejected' WHERE booking_id=?", (late,))
    conn.close()
    login(admin, "admin")

    response = admin.get(path)
    assert response.status_code == 200
    data = response.get_json()
    assert [row["booking_id"] for row in data["bookings"]] == [early, late]
    assert [row["event"] for row in data["bookings"]] == ["Early event", "Late event"]
    assert data["bookings"][1]["status"] == "Rejected"
    assert data["bookings"][0]["organizer"] == "o1"
    assert set(data["bookings"][0]) == {
        "booking_id", "event_id", "event", "date", "start", "end", "resource", "organizer", "status"}
    assert other_month not in {row["booking_id"] for row in data["bookings"]}

    empty = admin.get("/api/timetable/export?start_date=2026-10-01&end_date=2026-10-02").get_json()
    assert empty["bookings"] == []
    excel = admin.get(f"{path}&format=xlsx")
    assert excel.status_code == 200
    assert excel.mimetype == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    assert "campusflow-timetable-2026-11-01-2026-11-30.xlsx" in excel.headers["Content-Disposition"]
    with ZipFile(BytesIO(excel.data)) as archive:
        sheet = ElementTree.fromstring(archive.read("xl/worksheets/sheet1.xml"))
        workbook_text = " ".join(node.text or "" for node in sheet.iter()
                                  if node.tag.endswith("}t"))
    assert "CAMPUSFLOW" in workbook_text and "CS Department Timetable" in workbook_text
    assert all(label in workbook_text for label in ["Event name", "Event date", "Start time", "End time",
                                                     "Allocated room", "Organizer", "Booking status"])
    assert "Early event" in workbook_text and "Rejected" in workbook_text


def test_timetable_export_empty_excel_contains_graceful_message(tmp_path):
    client = make_client(tmp_path).test_client()
    login(client, "admin")
    response = client.get("/api/timetable/export?start_date=2026-11-01&end_date=2026-11-02&format=xlsx")
    with ZipFile(BytesIO(response.data)) as archive:
        sheet = ElementTree.fromstring(archive.read("xl/worksheets/sheet1.xml"))
        text = " ".join(node.text or "" for node in sheet.iter() if node.tag.endswith("}t"))
    assert response.status_code == 200
    assert "No timetable records for the selected date range." in text


def test_organizer_activity_heartbeat_five_minute_cutoff_and_multiple_sessions(tmp_path):
    app = make_client(tmp_path)
    first, second, admin = (app.test_client() for _ in range(3))
    login(first, "o1"); login(second, "o1")
    login(admin, "admin")
    activity = admin.get("/api/organizer-management").get_json()
    assert activity["counts"]["logged_in"] == 1
    assert next(row for row in activity["organizers"] if row["username"] == "o1")["login_status"] == "Online"
    assert first.post("/api/activity/heartbeat").get_json() == {
        "ok": True, "role": "Organizer", "username": "o1"}
    first.get("/logout")
    assert admin.get("/api/organizer-management").get_json()["counts"]["logged_in"] == 1
    second.get("/logout")
    after_logout = admin.get("/api/organizer-management").get_json()
    assert after_logout["counts"]["logged_in"] == 0
    row = next(row for row in after_logout["organizers"] if row["username"] == "o1")
    assert row["login_status"] == "Offline" and row["last_login_at"]

    login(first, "o1")
    conn = db.connect(str(tmp_path / "web.db"))
    conn.execute("UPDATE organizer_sessions SET last_active_at=datetime('now','-4 minutes') "
                 "WHERE user_id=(SELECT user_id FROM users WHERE username='o1') AND invalidated_at IS NULL")
    conn.close()
    fresh = admin.get("/api/organizer-management").get_json()
    assert fresh["counts"]["logged_in"] == 1

    conn = db.connect(str(tmp_path / "web.db"))
    conn.execute("UPDATE organizer_sessions SET last_active_at=datetime('now','-6 minutes') "
                 "WHERE user_id=(SELECT user_id FROM users WHERE username='o1') AND invalidated_at IS NULL")
    conn.close()
    stale = admin.get("/api/organizer-management").get_json()
    assert stale["counts"]["logged_in"] == 0
    stale_row = next(row for row in stale["organizers"] if row["username"] == "o1")
    assert stale_row["login_status"] == "Offline"


def test_session_restore_and_heartbeat_refresh_the_authenticated_organizer_session(tmp_path):
    app = make_client(tmp_path)
    organizer, admin = app.test_client(), app.test_client()
    login_result = login(organizer, "o1").get_json()
    assert login_result["username"] == "o1" and login_result["email"] == "o1@t.test"
    restored = organizer.get("/api/session")
    assert restored.status_code == 200
    assert restored.headers["X-Campusflow-Role"] == "Organizer"
    assert restored.headers["X-Campusflow-Username"] == "o1"
    identity = restored.get_json()
    assert {"role": identity["role"], "username": identity["username"], "email": identity["email"]} == {
        "role": "Organizer", "username": "o1", "email": "o1@t.test"}
    assert not ({"session_id", "activity_session_id", "token", "password_hash"} & set(identity))
    heartbeat = organizer.post("/api/activity/heartbeat").get_json()
    assert heartbeat == {"ok": True, "role": "Organizer", "username": "o1"}
    login(admin, "admin")
    admin_heartbeat = admin.post("/api/activity/heartbeat").get_json()
    assert admin_heartbeat == {"ok": True, "role": "Admin", "username": "admin"}
    assert admin.get("/api/organizer-management").headers["X-Campusflow-Role"] == "Admin"
    conn = db.connect(str(tmp_path / "web.db"))
    assert conn.execute("SELECT COUNT(*) FROM organizer_sessions").fetchone()[0] == 1
    conn.close()


def test_switching_accounts_in_a_shared_browser_cookie_invalidates_replaced_organizer_session(tmp_path):
    app = make_client(tmp_path)
    shared_browser, admin = app.test_client(), app.test_client()
    login(shared_browser, "o1")
    login(shared_browser, "admin", role="Admin")
    login(admin, "admin", role="Admin")
    activity = admin.get("/api/organizer-management").get_json()
    organizer = next(row for row in activity["organizers"] if row["username"] == "o1")
    assert organizer["login_status"] == "Offline"
    conn = db.connect(str(tmp_path / "web.db"))
    assert conn.execute("SELECT COUNT(*) FROM organizer_sessions WHERE invalidated_at IS NOT NULL").fetchone()[0] == 1
    conn.close()


def test_student_registration_requires_individual_password_and_approval(tmp_path):
    flask_app = make_client(tmp_path)
    student, admin, organizer = (flask_app.test_client() for _ in range(3))
    bad_domain = student.post("/register", json={"name": "Student", "email": "s@outside.edu"})
    assert bad_domain.status_code == 400
    invalid_passwords = [None, "", "short", 123456]
    for index, password in enumerate(invalid_passwords):
        payload = {"name": "Student", "email": f"invalid{index}@kletech.ac.in"}
        if password is not None:
            payload["password"] = password
        rejected = student.post("/register", json=payload)
        assert rejected.status_code == 400
        assert rejected.get_json()["error"] == "Password must be at least 6 characters"

    individual_password = "my-own-password"
    created = student.post("/register", json={
        "name": "Student One",
        "email": "student@kletech.ac.in",
        "password": individual_password,
        "role": "Admin",
    })
    assert created.status_code == 201 and created.get_json()["status"] == "Pending"
    assert created.get_json()["role"] == "Organizer"
    assert created.get_json()["username"] == "student"
    assert login(student, "student", individual_password).status_code == 403
    assert login(student, "student", "stu@123").status_code == 401

    # Role selection is checked against the stored account role.
    assert login(student, "o1", role="Admin").status_code == 401
    assert student.get("/api/registrations").status_code == 401
    login(organizer, "o1")
    assert organizer.get("/api/registrations").status_code == 403
    assert organizer.post(f"/api/registrations/{created.get_json()['user_id']}/approve").status_code == 403

    login(admin, "admin")
    pending = admin.get("/api/registrations")
    assert pending.status_code == 200 and pending.get_json()[0]["email"] == "student@kletech.ac.in"
    assert admin.post(f"/api/registrations/{created.get_json()['user_id']}/approve").get_json()["status"] == "Approved"
    assert login(student, "STUDENT", individual_password).status_code == 200
    assert login(student, "student", "stu@123").status_code == 401

    conn = db.connect(str(tmp_path / "web.db"))
    stored = db.get_user_by_email(conn, "student@kletech.ac.in")
    assert stored["role"] == "Organizer" and stored["account_status"] == "Approved"
    assert stored["username"] == "student"
    assert stored["password_hash"] != individual_password
    assert auth.verify_password(individual_password, stored["password_hash"])
    assert not auth.verify_password("stu@123", stored["password_hash"])
    conn.close()


def test_admin_can_reject_student_and_cancel_department_booking(tmp_path):
    flask_app = make_client(tmp_path)
    admin, organizer, student = (flask_app.test_client() for _ in range(3))
    submitted_response = student.post("/register", json={
        "name": "Student Two",
        "email": "student2@kletech.ac.in",
        "password": "another-password",
    })
    assert submitted_response.status_code == 201
    submitted = submitted_response.get_json()
    login(admin, "admin")
    assert admin.post(f"/api/registrations/{submitted['user_id']}/reject").get_json()["status"] == "Rejected"
    assert login(student, "student2", "another-password").status_code == 401

    login(organizer, "o1")
    request_id, _ = full_booking(organizer)
    confirmed = organizer.post("/api/confirm", json={"request_id": request_id}).get_json()
    login(admin, "admin")
    result = admin.post("/api/cancel", json={"booking_id": confirmed["booking_id"]})
    assert result.status_code == 200 and result.get_json()["status"] == "CANCELLED"


def test_demo_bootstrap_admin_credentials_and_role_selection(tmp_path):
    flask_app = webapp.create_app(str(tmp_path / "seeded.db"), seed_demo=True)
    c = flask_app.test_client()
    assert login(c, "admin", "admin@123", "Admin").status_code == 200
    c.get("/logout")
    assert login(c, "admin", "admin@123", "Organizer").status_code == 401


def test_demo_seed_adds_admin_without_replacing_existing_accounts(tmp_path):
    path = str(tmp_path / "existing-users.db")
    seed = db.connect(path)
    db.init_db(seed)
    auth.register(seed, "Existing Student", "existing@campus.test", "secret1", "Organizer")
    seed.close()
    webapp.create_app(path, seed_demo=True)
    preserved = db.connect(path)
    assert db.get_user_by_email(preserved, "existing@campus.test")["role"] == "Organizer"
    assert db.get_user_by_email(preserved, "admin@kletech.ac.in")["role"] == "Admin"
    assert preserved.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 2
    preserved.close()


def test_existing_database_migration_preserves_users_and_approves_them(tmp_path):
    path = tmp_path / "legacy.db"
    legacy = sqlite3.connect(path)
    legacy.execute("CREATE TABLE users (user_id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, "
                   "email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL "
                   "CHECK(role IN ('Admin','Organizer')))")
    existing_password_hash = auth.hash_password("secret1")
    legacy.execute("INSERT INTO users(name,email,password_hash,role) VALUES (?,?,?,?)",
                   ("Existing Admin", "old.admin@campus.test", existing_password_hash, "Admin"))
    legacy.commit()
    legacy.close()

    flask_app = webapp.create_app(str(path), seed_demo=False)
    c = flask_app.test_client()
    assert login(c, "old.admin", "secret1", "Admin").status_code == 200
    migrated = db.connect(str(path))
    user = db.get_user_by_email(migrated, "old.admin@campus.test")
    assert user["account_status"] == "Approved"
    assert user["username"] == "old.admin"
    assert user["password_hash"] == existing_password_hash
    assert user["user_id"] == 1
    assert migrated.execute("SELECT COUNT(*) FROM users").fetchone()[0] == 1
    migrated.close()


def test_username_migration_resolves_local_part_collisions_deterministically(tmp_path):
    path = tmp_path / "duplicate-local-parts.db"
    legacy = sqlite3.connect(path)
    legacy.execute("CREATE TABLE users (user_id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, "
                   "email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL "
                   "CHECK(role IN ('Admin','Organizer')))")
    hashes = [auth.hash_password("unchanged-password") for _ in range(2)]
    legacy.executemany("INSERT INTO users(name,email,password_hash,role) VALUES (?,?,?,?)", [
        ("First", "member@one.test", hashes[0], "Admin"),
        ("Second", "MEMBER@two.test", hashes[1], "Organizer"),
    ])
    legacy.commit()
    legacy.close()

    webapp.create_app(str(path), seed_demo=False)
    migrated = db.connect(str(path))
    users = migrated.execute(
        "SELECT user_id, email, username, password_hash, role, account_status FROM users ORDER BY user_id"
    ).fetchall()
    assert [(user[0], user[2]) for user in users] == [(1, "member"), (2, "member-2")]
    assert [user[3] for user in users] == hashes
    assert [user[4] for user in users] == ["Admin", "Organizer"]
    assert [user[5] for user in users] == ["Approved", "Approved"]
    migrated.close()


def test_pending_and_rejected_accounts_cannot_login_by_username(tmp_path):
    app = webapp.create_app(str(tmp_path / "status.db"), seed_demo=False)
    conn = db.connect(str(tmp_path / "status.db"))
    db.add_user(conn, "Pending Organizer", "pending@kletech.ac.in",
                auth.hash_password("secret1"), "Organizer", "Pending")
    db.add_user(conn, "Rejected Organizer", "rejected@kletech.ac.in",
                auth.hash_password("secret1"), "Organizer", "Rejected")
    conn.close()

    c = app.test_client()
    pending = login(c, "PENDING", role="Organizer")
    assert pending.status_code == 403
    rejected = login(c, "rejected", role="Organizer")
    assert rejected.status_code == 401
