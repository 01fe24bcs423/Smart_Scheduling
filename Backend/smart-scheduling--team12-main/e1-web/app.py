"""E1 - Event Creation & Web Interface (Ganesh).

Flask web app + JSON API following Sprint 1 section 4.19:
  POST /api/requests    validate and register an event request
  POST /api/check       E3 conflict check (+ E5 alternatives when there is a clash)
  POST /api/alternatives  E5 ranked alternatives for a request
  POST /api/confirm     E4 allocation and E2 commit (200 CONFIRMED / 409 REJECTED)
  POST /api/cancel      cancel own booking
  POST /api/resources   Admin only
  GET  /api/schedule    filter by date / resource_id
In this sprint the engines are called in-process (plain function calls), not over HTTP.
"""
import os
import re
import secrets
import sqlite3
from io import BytesIO
from getpass import getpass
import sys
from functools import wraps

HERE = os.path.dirname(os.path.abspath(__file__))
for _f in ("e2-database", "e3-conflict", "e4-allocation", "e5-alternatives"):
    sys.path.insert(0, os.path.join(HERE, "..", _f))

from flask import Flask, g, jsonify, redirect, render_template_string, request, send_file, session

import auth
import database as db
import validation
from alternatives import explain_same_time_unavailability, suggest_alternatives
from allocation import allocate
from conflict_detection import find_conflicts
from facilities import clean_facilities, normalize_facility, normalize_facilities

PAGE = """<!doctype html><title>Smart Scheduling</title>
<style>body{font-family:sans-serif;max-width:820px;margin:20px auto}input,select{margin:3px}
table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px}.err{color:#b00}.ok{color:#080}</style>
<h2>CS Department Smart Scheduling</h2>
{% if not user %}
<form method="post" action="/login"><h3>Login</h3>
<select name="role"><option>Admin</option><option>Organizer</option></select>
<input name="username" autocomplete="username" placeholder="username"><input name="password" type="password" placeholder="password">
<button>Login</button></form><p class="err">{{ error or '' }}</p>
{% else %}
<p>Logged in as <b>{{ user.name }}</b> ({{ user.role }}) | <a href="/logout">Logout</a></p>
{% if user.role == 'Organizer' %}
<h3>Book an event</h3>
<form id="f">
<input name="eventName" placeholder="Event name"><input name="resourceId" placeholder="Resource e.g. R01">
<input name="date" type="date"><input name="start" type="time"><input name="end" type="time">
<input name="attendees" type="number" placeholder="Attendees"><input name="needs" placeholder="needs: projector,microphone">
<button>Check and book</button></form>
{% else %}
<h3>Add resource (Admin)</h3>
<form id="r"><input name="name" placeholder="Name"><input name="type" placeholder="Lab/Hall">
<input name="capacity" type="number" placeholder="Capacity"><input name="facilities" placeholder="projector,computers">
<button>Add</button></form>
{% endif %}
<pre id="out"></pre>
<h3>Schedule</h3><table id="sch"><tr><th>ID</th><th>Event</th><th>Date</th><th>Time</th><th>Resource</th><th>Status</th><th>Actions</th></tr></table><div id="edit"></div>
<script>
const out=document.getElementById('out');
async function post(u,b){const r=await fetch(u,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});return [r.status,await r.json()]}
async function load(){const r=await fetch('/api/schedule');const rows=await r.json();
 const t=document.getElementById('sch');t.innerHTML=t.rows[0].outerHTML;
 rows.forEach(b=>{t.insertAdjacentHTML('beforeend',`<tr><td>${b.booking_id}</td><td>${b.event}</td><td>${b.date}</td><td>${b.start}-${b.end}</td><td>${b.resource_id}</td><td>${b.status}</td><td><button onclick='editBooking(${JSON.stringify(b)})'>Edit</button> <button onclick='cancelBooking(${b.booking_id})'>Cancel</button></td></tr>`)})}
async function cancelBooking(id){const [s,r]=await post('/api/cancel',{booking_id:id});out.textContent=JSON.stringify(r,null,1);load()}
function editBooking(b){document.getElementById('edit').innerHTML=`<h3>Edit booking #${b.booking_id}</h3><form id="editForm"><input name="eventName" value="${b.event}" required><input name="resourceId" value="${b.resource_id}" required><input name="date" type="date" value="${b.date}" required><input name="start" type="time" value="${b.start}" required><input name="end" type="time" value="${b.end}" required><input name="attendees" type="number" value="${b.attendees}" required><input name="needs" value="${(b.needs||[]).join(',')}" placeholder="facilities"><input name="equipment" value="${Object.entries(b.equipment||{}).map(([k,v])=>k+':'+v).join(',')}" placeholder="equipment:qty"><button>Save changes</button></form>`;document.getElementById('editForm').onsubmit=async e=>{e.preventDefault();const [s,r]=await post('/api/bookings/'+b.booking_id+'/edit',Object.fromEntries(new FormData(e.target)));out.textContent=JSON.stringify(r,null,1);if(s===200){document.getElementById('edit').innerHTML='';load()}}}
const f=document.getElementById('f');
if(f)f.onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(f));
 let [s,r]=await post('/api/requests',d);if(s!=200){out.textContent='Fix the form:\\n'+JSON.stringify(r.errors,null,1);return}
 [s,c]=await post('/api/check',{requestId:r.requestId});
 if(c.status=='OK'){[s,k]=await post('/api/confirm',{request_id:r.requestId});out.textContent=JSON.stringify(k,null,1);}
 else{out.textContent='CONFLICT\\n'+JSON.stringify(c,null,1)+'\\n(use the API /api/confirm with a choice to accept an alternative)';}
 load()};
const rf=document.getElementById('r');
if(rf)rf.onsubmit=async e=>{e.preventDefault();const [s,r]=await post('/api/resources',Object.fromEntries(new FormData(rf)));out.textContent=JSON.stringify(r,null,1)};
load();
</script>{% endif %}"""


def no_alternatives_message():
    return ("No valid alternatives are available: no active resource meets the "
            "capacity and equipment requirements with a free slot during the "
            "department's 08:00-18:00 schedule on the requested date or the "
            "following 29 days.")


def create_app(db_path=None, seed_demo=None):
    if seed_demo is None:
        seed_demo = os.environ.get("SEED_DEMO", "true").strip().lower() not in {"0", "false", "no"}
    db_path = db_path or os.path.join(HERE, "scheduler.db")
    app = Flask(__name__)
    app.secret_key = os.environ.get("SECRET_KEY", "dev-only-change-me")
    app.config["DB_PATH"] = db_path
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    pending = {}            # requestId -> clean request (lost on restart; fine for Sprint 2)

    boot = db.connect(db_path)
    db.init_db(boot)
    if not db.get_resources(boot):
        db.seed_sample(boot)
    if seed_demo and db.get_user_by_email(boot, "admin@kletech.ac.in") is None:
        # Add the shared demo staff account without replacing any existing users.
        auth.register(boot, "CampusFlow Demo Admin", "admin@kletech.ac.in", "admin@123", "Admin",
                      username=db.username_from_email("admin@kletech.ac.in"))
    boot.close()

    def conn():
        if "db" not in g:
            g.db = db.connect(app.config["DB_PATH"])
        return g.db

    def track_organizer_activity():
        if session.get("role") != "Organizer":
            return True
        session_id = session.get("activity_session_id")
        if not session_id:
            session_id = secrets.token_urlsafe(32)
            db.start_organizer_session(conn(), session_id, session["user_id"])
            session["activity_session_id"] = session_id
            return True
        return db.touch_organizer_session(conn(), session_id, session["user_id"])

    @app.after_request
    def expose_authenticated_identity(response):
        if "user_id" in session and session.get("role") in auth.PERMISSIONS:
            response.headers["X-Campusflow-Role"] = session["role"]
            response.headers["X-Campusflow-Username"] = session.get("username", "")
            response.headers["Access-Control-Expose-Headers"] = "X-Campusflow-Role, X-Campusflow-Username"
        return response

    @app.teardown_appcontext
    def close_db(_exc):
        c = g.pop("db", None)
        if c is not None:
            c.close()

    @app.cli.command("create-admin")
    def create_admin_account():
        """Create an approved Admin account through a department-controlled CLI."""
        name = input("Admin name: ").strip()
        email = input("Admin @kletech.ac.in email: ").strip().lower()
        if not name or not re.fullmatch(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@kletech\.ac\.in", email):
            print("A name and valid @kletech.ac.in address are required.")
            return
        password = getpass("Admin password (6+ characters): ")
        if password != getpass("Confirm password: "):
            print("Passwords did not match.")
            return
        username = db.username_from_email(email)
        admin_conn = conn_for_cli()
        try:
            auth.register(admin_conn, name, email, password, "Admin", username=username)
        except (ValueError, sqlite3.IntegrityError) as exc:
            print(f"Admin account was not created: {exc}")
            return
        finally:
            admin_conn.close()
        print(f"Approved Admin account created for {email} (username: {username}).")

    def conn_for_cli():
        return db.connect(app.config["DB_PATH"])

    def needs(action):
        def deco(fn):
            @wraps(fn)
            def wrapper(*a, **kw):
                if "user_id" not in session:
                    return jsonify(error="Login required"), 401
                if not auth.can(session["role"], action):
                    return jsonify(error="Access denied for your role"), 403
                if not track_organizer_activity():
                    session.clear()
                    return jsonify(error="Session expired. Please sign in again."), 401
                return fn(*a, **kw)
            return wrapper
        return deco

    def own_request(data):
        req = pending.get(data.get("requestId", data.get("request_id")))
        if req is None:
            return None, (jsonify(error="Unknown requestId"), 404)
        if req["organizer_id"] != session["user_id"]:
            return None, (jsonify(error="Not your request"), 403)
        return req, None

    def requirement_catalog(resources=None):
        resources = resources or db.get_resources(conn())
        names = [feature for resource in resources.values() for feature in resource["facilities"]]
        names.extend(item["equipment_id"] for item in db.list_equipment(conn(), include_inactive=False))
        names.extend(item["name"] for item in db.list_equipment(conn(), include_inactive=False))
        return names

    def admin_required(fn):
        return needs("manage_registrations")(fn)

    # ---------------- pages ----------------
    @app.get("/")
    def index():
        user = None
        if "user_id" in session:
            user = {"name": session["name"], "role": session["role"]}
        return render_template_string(PAGE, user=user, error=request.args.get("error"))

    @app.post("/login")
    def login():
        data = request.get_json(silent=True) or request.form
        selected_role = data.get("role")
        if selected_role not in auth.PERMISSIONS:
            if request.is_json:
                return jsonify(error="Choose Admin Login or Organizer Login"), 400
            return redirect("/?error=Choose+a+login+role")
        username = data.get("username") or ""
        try:
            stored_user = db.get_user_by_username(conn(), username)
        except ValueError:
            stored_user = None
        if (stored_user and stored_user.get("account_status", "Approved") == "Pending"
                and auth.verify_password(data.get("password") or "", stored_user["password_hash"])):
            if request.is_json:
                return jsonify(error="Registration is awaiting Admin approval"), 403
            return redirect("/?error=Registration+is+awaiting+Admin+approval")
        user = auth.login(conn(), username, data.get("password"))
        if user is None or user["role"] != selected_role:
            if request.is_json:
                return jsonify(error="Username, password, or selected login type is incorrect"), 401
            return redirect("/?error=Wrong+username+password+or+login+type")
        if session.get("role") == "Organizer" and session.get("activity_session_id"):
            db.invalidate_organizer_session(conn(), session["activity_session_id"], session["user_id"])
        session.clear()
        session.update(user_id=user["user_id"], role=user["role"], name=user["name"],
                       username=user["username"], email=user["email"])
        if user["role"] == "Organizer":
            activity_session_id = secrets.token_urlsafe(32)
            db.start_organizer_session(conn(), activity_session_id, user["user_id"])
            session["activity_session_id"] = activity_session_id
        return jsonify(ok=True, role=user["role"], username=user["username"],
                       email=user["email"], name=user["name"]) if request.is_json else redirect("/")

    @app.post("/register")
    def register_student():
        data = request.get_json(silent=True) or {}
        name = str(data.get("name") or "").strip()
        email = str(data.get("email") or "").strip().lower()
        password = data.get("password")
        if not name or len(name) > 120:
            return jsonify(error="Enter your name (up to 120 characters)"), 400
        if not re.fullmatch(r"[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@kletech\.ac\.in", email):
            return jsonify(error="Use your @kletech.ac.in college email address"), 400
        if not isinstance(password, str) or len(password) < 6:
            return jsonify(error="Password must be at least 6 characters"), 400
        try:
            username = db.username_from_email(email)
            user_id = db.add_user(conn(), name, email, auth.hash_password(password),
                                  "Organizer", "Pending", username=username)
        except sqlite3.IntegrityError:
            return jsonify(error="An account with this email or generated username already exists"), 409
        return jsonify(ok=True, user_id=user_id, username=username, role="Organizer", status="Pending",
                       message="Registration submitted. An Admin must approve it before login."), 201

    def clear_current_login_session():
        if session.get("role") == "Organizer" and session.get("activity_session_id"):
            db.invalidate_organizer_session(conn(), session["activity_session_id"], session["user_id"])
        session.clear()

    @app.post("/api/logout")
    def api_logout():
        try:
            clear_current_login_session()
        except sqlite3.Error:
            app.logger.exception("Failed to invalidate the current login session during logout")
            return jsonify(error="The server could not invalidate this login session"), 500
        return jsonify(ok=True)

    @app.get("/logout")
    def logout():
        try:
            clear_current_login_session()
        except sqlite3.Error:
            app.logger.exception("Failed to invalidate the current login session during browser logout")
            return jsonify(error="The server could not invalidate this login session"), 500
        return redirect("/")

    # ---------------- API ----------------
    @app.post("/api/requests")
    @needs("create_event")
    def api_requests():
        form = request.get_json(silent=True) or {}
        resources = db.get_resources(conn())
        clean, errors = validation.validate_event_form(form, requirement_catalog(resources))
        if "resourceId" not in errors and clean["resource_id"] not in resources:
            errors["resourceId"] = "Unknown resource"
        if errors:
            return jsonify(errors=errors), 400
        event_id = db.create_event(conn(), session["user_id"], clean["title"], None,
                                   clean["attendees"], clean["priority"])
        clean["organizer_id"] = session["user_id"]
        pending[event_id] = clean
        candidates = [r["resource_id"] for r in resources.values()
                      if r["capacity"] >= clean["attendees"]
                      and set(clean["needs"]) <= normalize_facilities(r["facilities"])]
        return jsonify(requestId=event_id, status="VALID", candidates=sorted(candidates))

    @app.post("/api/check")
    @needs("create_event")
    def api_check():
        data = request.get_json(silent=True) or {}
        req, err = own_request(data)
        if err:
            return err
        result = find_conflicts(req, db.get_bookings(conn(), date=req["date"]), db.get_resources(conn()))
        if result["status"] == "CONFLICT":
            db.record_conflict(conn(), data.get("requestId", data.get("request_id")),
                               req, result["conflicts"])
            result["alternatives"] = suggest_alternatives(conn(), req)
            if not any(option["kind"] == "ROOM" for option in result["alternatives"]):
                result["message"] = explain_same_time_unavailability(conn(), req)
                if not result["alternatives"]:
                    result["message"] += " " + no_alternatives_message()
        return jsonify(result)

    @app.post("/api/alternatives")
    @needs("create_event")
    def api_alternatives():
        data = request.get_json(silent=True) or {}
        req, err = own_request(data)
        if err:
            return err
        options = suggest_alternatives(conn(), req)
        message = (None if any(option["kind"] == "ROOM" for option in options)
                   else explain_same_time_unavailability(conn(), req))
        if not options:
            message = (message + " " if message else "") + no_alternatives_message()
        return jsonify(request_id=data.get("requestId", data.get("request_id")),
                       options=options,
                       message=message)

    @app.post("/api/confirm")
    @needs("create_event")
    def api_confirm():
        data = request.get_json(silent=True) or {}
        req, err = own_request(data)
        if err:
            return err
        choice = {k: v for k, v in (data.get("choice") or {}).items()
                  if k in ("resource_id", "date", "start", "end")}
        merged = {**req, **choice}
        _, errors = validation.validate_event_form({
            "eventName": merged["title"], "resourceId": merged["resource_id"], "date": merged["date"],
            "start": merged["start"], "end": merged["end"], "attendees": merged["attendees"]})
        if errors:
            return jsonify(errors=errors), 400
        merged["event_id"] = data.get("requestId", data.get("request_id"))
        merged["actor_user_id"] = session["user_id"]
        merged["actor_username"] = session.get("username", "")
        result = allocate(app.config["DB_PATH"], merged)
        if result["status"] == "CONFIRMED":
            pending.pop(merged["event_id"], None)
            conn().execute("UPDATE events SET required_facilities=? WHERE event_id=?",
                           (",".join(sorted(clean_facilities(req.get("needs", [])))), merged["event_id"]))
            return jsonify(result)
        if result.get("conflicts"):
            db.record_conflict(conn(), merged["event_id"], merged, result["conflicts"])
        result["alternatives"] = suggest_alternatives(conn(), merged)
        return jsonify(result), 409

    @app.post("/api/cancel")
    @needs("cancel_own_event")
    def api_cancel():
        if session["role"] != "Admin":
            return jsonify(error="Organizer cancellations must use My Bookings"), 403
        booking_id = (request.get_json(silent=True) or {}).get("booking_id")
        owner = db.booking_organizer(conn(), booking_id)
        if owner is None:
            return jsonify(error="Booking not found"), 404
        if owner != session["user_id"] and not auth.can(session["role"], "cancel_any_event"):
            return jsonify(error="You can cancel only your own events"), 403
        return jsonify(db.cancel_booking(conn(), booking_id, session["user_id"], session.get("username", "")))

    @app.post("/api/bookings/<int:booking_id>/edit")
    @needs("view_schedule")
    def api_edit_booking(booking_id):
        if session["role"] != "Admin":
            return jsonify(error="Organizer edits must use My Bookings"), 403
        return perform_booking_edit(booking_id)

    def perform_booking_edit(booking_id):
        owner = db.booking_organizer(conn(), booking_id)
        if owner is None:
            return jsonify(error="Booking not found"), 404
        if session["role"] != "Admin" and owner != session["user_id"]:
            return jsonify(error="You can edit only your own bookings"), 403
        data = request.get_json(silent=True) or {}
        resources = db.get_resources(conn())
        clean, errors = validation.validate_event_form(data, requirement_catalog(resources))
        if "resourceId" not in errors and clean["resource_id"] not in resources:
            errors["resourceId"] = "Unknown resource"
        if errors:
            return jsonify(errors=errors), 400
        equipment = {}
        raw_equipment = data.get("equipment", "")
        try:
            if isinstance(raw_equipment, dict):
                equipment = {str(k): int(v) for k, v in raw_equipment.items()}
            elif raw_equipment:
                for pair in str(raw_equipment).split(","):
                    key, value = pair.strip().split(":", 1)
                    equipment[key.strip()] = int(value)
            if any(qty < 1 for qty in equipment.values()):
                raise ValueError()
        except (ValueError, TypeError):
            return jsonify(errors={"equipment": "Use equipment:positive quantity pairs"}), 400
        booking = next((b for b in db.get_bookings(conn()) if b["booking_id"] == booking_id), None)
        edit_req = {"booking_id": booking_id, **clean}
        edit_req["title"] = clean["title"]
        conflict = find_conflicts(edit_req, db.get_bookings(conn(), date=clean["date"]), resources)
        result = db.update_booking(booking_id=booking_id, conn=conn(), title=clean["title"],
                                   attendance=clean["attendees"], needs=clean["needs"],
                                   resource_id=clean["resource_id"], date=clean["date"],
                                   start=clean["start"], end=clean["end"], equipment=equipment,
                                   actor_user_id=session["user_id"], actor_username=session.get("username", ""))
        if result["status"] != "UPDATED":
            alternatives_req = {**edit_req, "resource_id": clean["resource_id"]}
            alternatives = suggest_alternatives(conn(), alternatives_req)
            return jsonify(status="REJECTED", reason=result["reason"], conflicts=conflict["conflicts"],
                           alternatives=alternatives), 409
        return jsonify(result)

    @app.post("/api/my-bookings/<int:booking_id>/edit")
    @needs("view_schedule")
    def api_edit_my_booking(booking_id):
        if session["role"] != "Organizer":
            return jsonify(error="My Bookings is available to Organizers only"), 403
        if db.booking_organizer(conn(), booking_id) != session["user_id"]:
            return jsonify(error="You can edit only your own bookings"), 403
        return perform_booking_edit(booking_id)

    @app.post("/api/my-bookings/<int:booking_id>/cancel")
    @needs("cancel_own_event")
    def api_cancel_my_booking(booking_id):
        if session["role"] != "Organizer":
            return jsonify(error="My Bookings is available to Organizers only"), 403
        if db.booking_organizer(conn(), booking_id) != session["user_id"]:
            return jsonify(error="You can cancel only your own bookings"), 403
        return jsonify(db.cancel_booking(conn(), booking_id, session["user_id"], session.get("username", "")))

    @app.post("/api/resources")
    @needs("manage_resources")
    def api_add_resource():
        clean, errors = validation.validate_resource_form(request.get_json(silent=True) or {})
        if errors:
            return jsonify(errors=errors), 400
        rid = db.next_resource_id(conn())
        db.add_resource(conn(), rid, clean["name"], clean["type"], clean["capacity"], clean["facilities"])
        return jsonify(status="SAVED", resource_id=rid)

    @app.get("/api/resources")
    @needs("view_schedule")
    def api_list_resources():
        equipment_catalog = [dict(row) for row in conn().execute(
            "SELECT equipment_id, name FROM equipment WHERE status = 'Active' ORDER BY name")]
        rows = []
        for resource in db.get_resources(conn()).values():
            features = sorted(resource["facilities"])
            equipment = [item for item in equipment_catalog
                         if normalize_facility(item["equipment_id"]) in features
                         or normalize_facility(item["name"]) in features]
            equipment_features = {normalize_facility(item["equipment_id"]) for item in equipment}
            equipment_features.update(normalize_facility(item["name"]) for item in equipment)
            rows.append({**resource, "facilities": features,
                         "equipment": [{"equipment_id": item["equipment_id"], "name": item["name"]}
                                       for item in equipment],
                         "features": [feature for feature in features if feature not in equipment_features]})
        return jsonify(rows)

    @app.get("/api/admin/resources")
    @needs("manage_resources")
    def api_admin_resources():
        catalog = [dict(row) for row in conn().execute(
            "SELECT equipment_id, name FROM equipment WHERE status='Active' ORDER BY name")]
        rows = []
        for resource in db.list_resource_inventory(conn()):
            features = resource["facilities"]
            equipment = [item for item in catalog
                         if normalize_facility(item["equipment_id"]) in features
                         or normalize_facility(item["name"]) in features]
            equipment_features = {normalize_facility(item["equipment_id"]) for item in equipment}
            equipment_features.update(normalize_facility(item["name"]) for item in equipment)
            rows.append({**resource,
                         "equipment": [{"equipment_id": item["equipment_id"], "name": item["name"]}
                                       for item in equipment],
                         "features": [feature for feature in features if feature not in equipment_features]})
        return jsonify(rows)

    @app.put("/api/resources/<resource_id>")
    @needs("manage_resources")
    def api_update_resource(resource_id):
        data = request.get_json(silent=True) or {}
        clean, errors = validation.validate_resource_form(data)
        status = str(data.get("status", "Active")).strip()
        if status not in {"Active", "Inactive"}:
            errors["status"] = "Status must be Active or Inactive"
        if errors:
            return jsonify(errors=errors), 400
        result = db.update_resource(conn(), resource_id, clean["name"], clean["type"],
                                    clean["capacity"], clean["facilities"], status)
        if result["status"] == "NOT FOUND":
            return jsonify(error=result["reason"]), 404
        return jsonify(result)

    def equipment_rows(include_inactive, data):
        date, start, end = (data.get(key) for key in ("date", "start", "end"))
        if any((date, start, end)) and not all((date, start, end)):
            return None, (jsonify(error="Provide date, start and end together to check availability"), 400)
        clean = None
        if date and start and end:
            clean, errors = validation.validate_event_form({
                "eventName": "Equipment availability", "resourceId": "equipment",
                "date": date, "start": start, "end": end, "attendees": 1,
            })
            if errors:
                return None, (jsonify(errors=errors), 400)
        rows = db.list_equipment(conn(), include_inactive=include_inactive)
        for row in rows:
            row["available_qty"] = (db.equipment_available_quantity(
                conn(), row["equipment_id"], clean["date"], clean["start"], clean["end"])
                if clean else None)
        return rows, None

    def nonnegative_equipment_quantity(value):
        if value is None or isinstance(value, bool) or not re.fullmatch(r"\d+", str(value).strip()):
            return None
        quantity = int(value)
        return quantity if quantity <= 10000 else None

    @app.get("/api/equipment")
    @needs("view_schedule")
    def api_equipment_list():
        rows, error = equipment_rows(False, request.args)
        if error:
            return error
        return jsonify(rows)

    @app.get("/api/admin/equipment")
    @needs("manage_resources")
    def api_admin_equipment_list():
        rows, error = equipment_rows(True, request.args)
        if error:
            return error
        return jsonify(rows)

    @app.post("/api/equipment")
    @needs("manage_resources")
    def api_create_equipment():
        data = request.get_json(silent=True) or {}
        name = str(data.get("name", "")).strip()
        quantity = nonnegative_equipment_quantity(data.get("total_qty"))
        if not name or len(name) > 100 or quantity is None:
            return jsonify(errors={"equipment": "Provide a name (up to 100 characters) and total quantity from 0 to 10000"}), 400
        try:
            conn().execute("BEGIN IMMEDIATE")
            equipment_id = db.next_equipment_id(conn(), name)
            db.add_equipment(conn(), equipment_id, name, quantity)
            conn().execute("COMMIT")
        except sqlite3.Error as exc:
            if conn().in_transaction:
                conn().execute("ROLLBACK")
            return jsonify(error=f"Could not add equipment: {exc}"), 409
        return jsonify(status="SAVED", equipment_id=equipment_id), 201

    @app.put("/api/equipment/<equipment_id>")
    @needs("manage_resources")
    def api_update_equipment(equipment_id):
        data = request.get_json(silent=True) or {}
        name = str(data.get("name", "")).strip()
        quantity = nonnegative_equipment_quantity(data.get("total_qty"))
        status = str(data.get("status", "Active")).strip()
        if not name or len(name) > 100 or quantity is None or status not in {"Active", "Inactive"}:
            return jsonify(errors={"equipment": "Provide a name, quantity from 0 to 10000, and Active or Inactive status"}), 400
        result = db.update_equipment(conn(), equipment_id, name, quantity, status)
        if result["status"] == "REJECTED":
            return jsonify(error=result["reason"]), 409
        if result["status"] == "NOT FOUND":
            return jsonify(error=result["reason"]), 404
        return jsonify(result)

    @app.get("/api/equipment-requests")
    @needs("view_schedule")
    def api_equipment_requests():
        if session["role"] == "Admin":
            return jsonify(db.get_equipment_requests(conn()))
        return jsonify(db.get_equipment_requests(conn(), organizer_id=session["user_id"]))

    @app.post("/api/equipment-requests")
    @needs("create_event")
    def api_create_equipment_request():
        if session["role"] != "Organizer":
            return jsonify(error="Equipment requests can be submitted by Organizers only"), 403
        data = request.get_json(silent=True) or {}
        equipment_id = str(data.get("equipment_id", "")).strip()
        clean, errors = validation.validate_event_form({
            "eventName": str(data.get("purpose", "")).strip() or "Equipment request",
            "resourceId": "equipment", "date": data.get("date"), "start": data.get("start"),
            "end": data.get("end"), "attendees": data.get("quantity"),
        })
        purpose = str(data.get("purpose", "")).strip()
        if not purpose or len(purpose) > 500:
            errors["purpose"] = "Purpose is required and must be at most 500 characters"
        item = conn().execute("SELECT status FROM equipment WHERE equipment_id=?", (equipment_id,)).fetchone()
        if item is None or item["status"] != "Active":
            errors["equipment_id"] = "Choose active equipment from the inventory"
        if errors:
            return jsonify(errors=errors), 400
        request_id = db.create_equipment_request(conn(), session["user_id"], equipment_id,
                                                 clean["attendees"], clean["date"], clean["start"],
                                                 clean["end"], purpose)
        return jsonify(status="Pending", request_id=request_id), 201

    @app.post("/api/equipment-requests/<int:request_id>/approve")
    @needs("manage_resources")
    def api_approve_equipment_request(request_id):
        result = db.approve_equipment_request(conn(), request_id, session["user_id"])
        if result["status"] == "INSUFFICIENT":
            return jsonify(**result), 409
        if result["status"] == "REJECTED":
            code = 404 if "not found" in result.get("reason", "").lower() else 409
            return jsonify(error=result["reason"]), code
        return jsonify(result)

    @app.post("/api/equipment-requests/<int:request_id>/reject")
    @needs("manage_resources")
    def api_reject_equipment_request(request_id):
        reason = str((request.get_json(silent=True) or {}).get("reason", "")).strip()
        if not reason:
            return jsonify(error="A rejection reason is required"), 400
        if len(reason) > 500:
            return jsonify(error="Rejection reason must be 500 characters or fewer"), 400
        result = db.decide_equipment_request(conn(), request_id, session["user_id"], "reject", reason)
        if result["status"] == "NOT FOUND" or (result["status"] == "REJECTED" and "reason" in result):
            code = 404 if result["status"] == "NOT FOUND" else 409
            return jsonify(error=result["reason"]), code
        return jsonify(result)

    @app.post("/api/equipment-requests/<int:request_id>/complete")
    @needs("manage_resources")
    def api_complete_equipment_request(request_id):
        result = db.decide_equipment_request(conn(), request_id, session["user_id"], "complete")
        if result["status"] in {"NOT FOUND", "REJECTED"}:
            code = 404 if result["status"] == "NOT FOUND" else 409
            return jsonify(error=result["reason"]), code
        return jsonify(result)

    @app.post("/api/equipment-requests/<int:request_id>/cancel")
    @needs("view_schedule")
    def api_cancel_equipment_request(request_id):
        row = conn().execute("SELECT organizer_id FROM equipment_requests WHERE request_id=?",
                             (request_id,)).fetchone()
        if row is None:
            return jsonify(error="Equipment request not found"), 404
        if session["role"] != "Admin" and row["organizer_id"] != session["user_id"]:
            return jsonify(error="You can cancel only your own equipment requests"), 403
        result = db.decide_equipment_request(conn(), request_id, session["user_id"], "cancel")
        if result["status"] == "REJECTED":
            return jsonify(error=result["reason"]), 409
        return jsonify(result)

    @app.get("/api/resources/<resource_id>/availability")
    @needs("create_event")
    def api_resource_availability(resource_id):
        data = request.args
        clean, errors = validation.validate_event_form({
            "eventName": "Availability preview", "resourceId": resource_id,
            "date": data.get("date"), "start": data.get("start"),
            "end": data.get("end"), "attendees": 1,
        })
        resource = db.get_resources(conn()).get(resource_id)
        if resource is None:
            return jsonify(error="Resource not found or inactive"), 404
        if errors:
            return jsonify(errors=errors), 400
        available = db.is_available(conn(), resource_id, clean["date"], clean["start"], clean["end"])
        return jsonify(resource_id=resource_id, date=clean["date"], start=clean["start"],
                       end=clean["end"], available=available,
                       status="Available" if available else "Already booked")

    @app.get("/api/schedule")
    @needs("view_schedule")
    def api_schedule():
        rows = db.get_bookings(conn(), request.args.get("date"), request.args.get("resource_id"))
        for row in rows:
            row["can_edit"] = session["role"] == "Admin"
        return jsonify(rows)

    @app.get("/api/timetable/export")
    @admin_required
    def api_timetable_export():
        from datetime import date
        start_date = request.args.get("start_date", "")
        end_date = request.args.get("end_date", "")
        try:
            parsed_start, parsed_end = date.fromisoformat(start_date), date.fromisoformat(end_date)
        except ValueError:
            return jsonify(error="Valid start_date and end_date are required in YYYY-MM-DD format"), 400
        if parsed_start.isoformat() != start_date or parsed_end.isoformat() != end_date:
            return jsonify(error="Dates must use YYYY-MM-DD format"), 400
        if parsed_start > parsed_end:
            return jsonify(error="start_date must be on or before end_date"), 400
        export_format = request.args.get("format", "json")
        if export_format not in {"json", "xlsx"}:
            return jsonify(error="format must be json or xlsx"), 400
        rows = db.get_timetable_export_rows(conn(), start_date, end_date)
        if export_format == "json":
            return jsonify(start_date=start_date, end_date=end_date, bookings=rows)
        filename = f"campusflow-timetable-{start_date}-{end_date}.xlsx"
        workbook = db.timetable_export_xlsx(start_date, end_date, rows)
        return send_file(BytesIO(workbook), mimetype=(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
            as_attachment=True, download_name=filename)

    @app.get("/api/my-bookings")
    @needs("view_schedule")
    def api_my_bookings():
        if session["role"] != "Organizer":
            return jsonify(error="My Bookings is available to Organizers only"), 403
        rows = db.get_bookings(conn(), organizer_id=session["user_id"])
        for row in rows:
            row["can_edit"] = True
        return jsonify(rows)

    @app.post("/api/activity/heartbeat")
    @needs("view_schedule")
    def api_activity_heartbeat():
        return jsonify(ok=True, role=session["role"], username=session.get("username", ""))

    @app.get("/api/session")
    @needs("view_schedule")
    def api_session():
        user = db.get_user_by_id(conn(), session["user_id"])
        if user is None:
            session.clear()
            return jsonify(error="Session account no longer exists"), 401
        session.update(role=user["role"], username=user["username"],
                       email=user["email"], name=user["name"])
        return jsonify(ok=True, role=user["role"], username=user["username"],
                       email=user["email"], name=user["name"])

    @app.get("/api/conflicts")
    @admin_required
    def api_conflict_history():
        return jsonify(db.get_conflict_history(conn()))

    @app.post("/api/conflicts/<int:conflict_id>/resolve")
    @admin_required
    def api_resolve_conflict(conflict_id):
        data = request.get_json(silent=True) or {}
        action_taken = data.get("action_taken")
        details = data.get("resolution_details")
        if not isinstance(action_taken, str) or not 8 <= len(action_taken.strip()) <= 200:
            return jsonify(error="Describe the corrective action taken in 8 to 200 characters"), 400
        if not isinstance(details, str) or not 20 <= len(details.strip()) <= 2000:
            return jsonify(error="Resolution details must contain 20 to 2000 characters"), 400
        if data.get("confirm_corrective_action") is not True:
            return jsonify(error="Confirm that the corrective action has been completed"), 400
        try:
            db.resolve_conflict(conn(), conflict_id, session["user_id"], action_taken, details)
        except db.ConflictNotFound as exc:
            return jsonify(error=str(exc)), 404
        except db.ConflictAlreadyResolved as exc:
            return jsonify(error=str(exc)), 409
        except db.ConflictResolutionError as exc:
            return jsonify(error=str(exc)), 403
        except ValueError as exc:
            return jsonify(error=str(exc)), 400
        return jsonify(status="RESOLVED", conflict_id=conflict_id)

    @app.get("/api/analytics/scheduling")
    @admin_required
    def api_scheduling_analytics():
        from datetime import date
        start_date = request.args.get("start_date", "")
        end_date = request.args.get("end_date", "")
        try:
            parsed_start = date.fromisoformat(start_date)
            parsed_end = date.fromisoformat(end_date)
        except (TypeError, ValueError):
            return jsonify(error="Valid start_date and end_date are required in YYYY-MM-DD format"), 400
        if parsed_start.isoformat() != start_date or parsed_end.isoformat() != end_date:
            return jsonify(error="Dates must use YYYY-MM-DD format"), 400
        if parsed_start > parsed_end:
            return jsonify(error="start_date must be on or before end_date"), 400
        return jsonify(db.get_scheduling_analytics(conn(), start_date, end_date))

    @app.get("/api/booking-history")
    @admin_required
    def api_booking_history():
        from datetime import date
        data = request.args
        start_date = data.get("start_date", "")
        end_date = data.get("end_date", "")
        for field, value in (("start_date", start_date), ("end_date", end_date)):
            if value:
                try:
                    parsed = date.fromisoformat(value)
                except ValueError:
                    return jsonify(error=f"{field} must use YYYY-MM-DD format"), 400
                if parsed.isoformat() != value:
                    return jsonify(error=f"{field} must use YYYY-MM-DD format"), 400
        if start_date and end_date and start_date > end_date:
            return jsonify(error="start_date must be on or before end_date"), 400
        action = data.get("action", "")
        if action and action not in {"Created", "Edited", "Cancelled"}:
            return jsonify(error="action must be Created, Edited, or Cancelled"), 400
        return jsonify(db.get_booking_history(
            conn(), event=data.get("event", "").strip(), organizer=data.get("organizer", "").strip(),
            action=action, start_date=start_date, end_date=end_date,
        ))

    @app.get("/api/organizer-management")
    @admin_required
    def api_organizer_activity():
        return jsonify(db.get_organizer_activity(conn()))

    @app.get("/api/registrations")
    @admin_required
    def api_pending_registrations():
        return jsonify(db.list_pending_users(conn()))

    @app.post("/api/registrations/<int:user_id>/approve")
    @admin_required
    def api_approve_registration(user_id):
        if db.set_user_status(conn(), user_id, "Approved") != 1:
            return jsonify(error="No pending registration found for that user"), 404
        return jsonify(ok=True, user_id=user_id, status="Approved")

    @app.post("/api/registrations/<int:user_id>/reject")
    @admin_required
    def api_reject_registration(user_id):
        if db.set_user_status(conn(), user_id, "Rejected") != 1:
            return jsonify(error="No pending registration found for that user"), 404
        return jsonify(ok=True, user_id=user_id, status="Rejected")

    return app


if __name__ == "__main__":
    create_app().run(debug=True, port=5000)
