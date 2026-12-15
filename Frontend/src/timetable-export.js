export function canExportTimetable(role) {
  return role === 'Admin';
}

export function timetablePrintDocument(bookings, startDate, endDate) {
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
  const rows = [...bookings].sort((a, b) => String(a.date).localeCompare(String(b.date))
    || String(a.start).localeCompare(String(b.start))
    || Number(a.booking_id || 0) - Number(b.booking_id || 0));
  const fields = [
    ['event', 'Event name'], ['date', 'Event date'], ['start', 'Start time'], ['end', 'End time'],
    ['resource', 'Allocated room'], ['organizer', 'Organizer'], ['status', 'Booking status'],
  ];
  const body = rows.length
    ? `<table><thead><tr>${fields.map(([, label]) => `<th>${label}</th>`).join('')}</tr></thead><tbody>${rows.map((booking) => `<tr>${fields.map(([key]) => `<td>${escape(booking[key])}</td>`).join('')}</tr>`).join('')}</tbody></table>`
    : '<p class="empty">No timetable records for the selected date range.</p>';
  return `<!doctype html><html><head><meta charset="utf-8"><title>CAMPUSFLOW Timetable</title><style>
    @page{size:landscape;margin:16mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#182943;margin:0}
    header{border-bottom:2px solid #4359b8;padding-bottom:12px;margin-bottom:18px}header strong{display:block;font-size:22px;letter-spacing:.4px}
    header h1{font-size:16px;margin:7px 0 4px}header p{color:#65738a;margin:0;font-size:10px}
    table{width:100%;border-collapse:collapse;font-size:10px}th{background:#edf1fa;text-align:left;color:#33486a}
    th,td{border:1px solid #d9e0eb;padding:8px 7px;vertical-align:top}tr{break-inside:avoid}
    .empty{padding:18px;border:1px solid #d9e0eb;background:#f7f9fc;color:#52627a}
    footer{margin-top:15px;color:#8793a5;font-size:9px}
    </style></head><body><header><strong>CAMPUSFLOW</strong><h1>CS Department Timetable</h1><p>${escape(startDate)} to ${escape(endDate)}</p></header>${body}<footer>Generated from CAMPUSFLOW booking records.</footer></body></html>`;
}
