"""E5 - Alternative Recommendation (Kesar and Gouri).

Design reference: Sprint 1 section 4.18: free-room search for the same slot,
else nearest-free-slot search, ranked by closeness. Reads free rooms and slots
from E2. The organizer decides - E5 only suggests.

Assumptions (change here if the department differs): the working day is
08:00-18:00 and slots are searched every 30 minutes.
"""
import os
import sys

_HERE = os.path.dirname(os.path.abspath(__file__))
for _f in ("e2-database", "e3-conflict"):
    sys.path.insert(0, os.path.join(_HERE, "..", _f))

import database as db
from conflict_detection import to_minutes
from facilities import normalize_facilities
from datetime import datetime, timedelta

DAY_START, DAY_END, STEP_MIN = "08:00", "18:00", 30


def to_hhmm(minutes):
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _option(kind, res, date, start, end, reason, needed):
    return {"kind": kind, "resource_id": res["resource_id"], "name": res["name"],
            "capacity": res["capacity"], "date": date, "start": start, "end": end,
            "reason": reason, "spare_seats": res["capacity"] - needed}


def explain_same_time_unavailability(conn, request, day_start=DAY_START, day_end=DAY_END):
    """Explain why no other active resource fits the requested exact slot."""
    date, start, end = request["date"], request["start"], request["end"]
    start_min, end_min = to_minutes(start), to_minutes(end)
    if not (to_minutes(day_start) <= start_min < end_min <= to_minutes(day_end)):
        return (f"No other resource can be offered at the requested time because it is "
                f"outside department hours ({day_start}-{day_end}).")

    need, needs = request["attendees"], normalize_facilities(request.get("needs", []))
    resources = [resource for resource in db.get_resources(conn).values()
                 if resource["resource_id"] != request.get("resource_id")]
    if not resources:
        return "No other active resources are available for this request."

    reasons = []
    for resource in resources:
        resource_reasons = []
        if resource["capacity"] < need:
            resource_reasons.append(f"capacity {resource['capacity']} is below {need} attendees")
        missing = sorted(needs - normalize_facilities(resource["facilities"]))
        if missing:
            resource_reasons.append("missing " + ", ".join(missing))
        if not db.is_available(conn, resource["resource_id"], date, start, end, request.get("booking_id")):
            resource_reasons.append("already booked during that time")
        if resource_reasons:
            reasons.append(f"{resource['resource_id']} ({'; '.join(resource_reasons)})")

    if not reasons:
        return "No other active resource is available at the requested time."
    return "No other resource is suitable at the requested time: " + "; ".join(reasons) + "."


def suggest_alternatives(conn, request, limit=5, day_start=DAY_START,
                         day_end=DAY_END, step=STEP_MIN, search_days=30):
    """Find genuinely free room/slot options during the 08:00-18:00 workday.

    Search the requested date and up to 30 calendar days after it. Candidates
    are filtered through E2 for active status, capacity, facilities and bookings.
    """
    date, start, end = request["date"], request["start"], request["end"]
    need, needs = request["attendees"], request.get("needs", [])
    original = request.get("resource_id")

    # 1. same slot, another suitable free room within the department workday
    s0, e0 = to_minutes(start), to_minutes(end)
    work_start, work_end = to_minutes(day_start), to_minutes(day_end)
    rooms = ([r for r in db.free_resources(conn, date, start, end, need, needs, request.get("booking_id"))
              if r["resource_id"] != original]
             if work_start <= s0 < e0 <= work_end else [])
    same_time_options = [_option("ROOM", r, date, start, end,
                                 "Same requested date and time", need) for r in rooms]
    if len(same_time_options) >= limit:
        return same_time_options[:limit]

    # 2. nearest free slot (same length) on any suitable room
    length = e0 - s0
    found = []
    try:
        first_day = datetime.strptime(date, "%Y-%m-%d").date()
        dates = [first_day + timedelta(days=offset) for offset in range(max(1, search_days))]
    except (TypeError, ValueError):
        dates = [date]  # Legacy callers can still search their supplied day.
    if length <= 0 or length > work_end - work_start or step <= 0:
        return []
    for day_offset, candidate_day in enumerate(dates):
        candidate_date = candidate_day.isoformat() if hasattr(candidate_day, "isoformat") else candidate_day
        for s in range(to_minutes(day_start), to_minutes(day_end) - length + 1, step):
            if candidate_date == date and s == s0:
                continue  # The exact requested slot was checked and ranked above.
            slot_start, slot_end = to_hhmm(s), to_hhmm(s + length)
            for res in db.free_resources(conn, candidate_date, slot_start, slot_end, need, needs, request.get("booking_id")):
                found.append((day_offset, abs(s - s0), res["capacity"],
                              res["resource_id"], s, candidate_date, res))
    found.sort(key=lambda item: item[:4])
    later_options = [_option("SLOT", res, candidate_date, to_hhmm(s), to_hhmm(s + length),
                             (f"Nearest free slot ({dist} min from requested)" if not day_offset else
                              f"Available {day_offset} day(s) after requested date"), need)
                     for day_offset, dist, _cap, _rid, s, candidate_date, res
                     in found[:max(0, limit - len(same_time_options))]]
    return (same_time_options + later_options)[:limit]
