export function canViewSchedulingAnalytics(role) {
  return role === 'Admin';
}

export function monthlyTrendBars(monthlyTrend = []) {
  const max = Math.max(0, ...monthlyTrend.map((item) => Number(item.confirmed_events) || 0));
  return monthlyTrend.map((item) => {
    const value = Number(item.confirmed_events) || 0;
    return { ...item, bar_percent: max ? Math.round((value / max) * 100) : 0 };
  });
}
