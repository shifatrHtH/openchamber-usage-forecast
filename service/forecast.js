export const HOUR = 3_600_000;
const WEEK = 168 * HOUR;
const SESSION = 5 * HOUR;
export const SAMPLE = 180_000;
export const providers = { claude: 'Claude', codex: 'Codex', 'opencode-go': 'OpenCode Go' };

// Project a small, explicit set of fields. Credits, billing, and tool counters
// are different quantities and must never become subscription timelines.
export function normalize(id, result) {
  const meters = [];
  if (!Object.hasOwn(providers, id) || result?.providerId !== id) throw Error('provider');
  if (result.configured === false) return { meters };
  if (!result.ok || result.cached || !Number.isSafeInteger(result.fetchedAt)) return { meters, error: id };
  const at = result.fetchedAt;
  const scope = typeof result.historyScope === 'string' && /^[a-f0-9]{64}$/.test(result.historyScope)
    ? result.historyScope : null;
  function collect(windows, model = '') {
    for (const [key, raw] of Object.entries(windows ?? {})) {
      if (!['5h', '7d', 'weekly'].includes(key) || !raw || meters.length >= 16) continue;
      const duration = key === '5h' ? SESSION : WEEK;
      if (raw.windowSeconds != null && raw.windowSeconds * 1000 !== duration) continue;
      const { usedPercent: used, resetAt: reset } = raw;
      if (!Number.isFinite(used) || used < 0 || used > 100 || !Number.isSafeInteger(reset)) continue;
      if (at > reset || reset - at > duration) continue;
      meters.push({ id, model, duration, scope, at, used, reset });
    }
  }
  collect(result.usage?.windows);
  if (id === 'claude') {
    for (const [name, data] of Object.entries(result.usage?.models ?? {})) {
      if (name && name.length <= 80) collect(data?.windows, name);
    }
  }
  return meters.length ? { meters } : { meters, error: id };
}

export const meterKey = m => JSON.stringify([m.id, m.model, m.duration]);

export function observe(meter, prior) {
  const same = prior && meterKey(meter) === meterKey(prior) && meter.scope === prior.scope && meter.reset === prior.reset;
  if (same && meter.at <= prior.at) return { ...prior, stale: false };
  const points = same && meter.used >= prior.used ? prior.points.slice() : [];
  if (points.length && Math.floor(points.at(-1)[0] / SAMPLE) === Math.floor(meter.at / SAMPLE)) points.pop();
  points.push([meter.at, meter.used]);
  return { ...meter, points };
}

// Aggregate activity only indicates relatively busy weekdays. Never treat
// tokens, dollars or daily step counts as percentages of a user's allowance.
export function schedule(activity) {
  if (!Array.isArray(activity) || activity.length < 10) return null;
  const week = Array(7).fill(0);
  for (const day of activity) {
    const index = new Date(day?.date).getUTCDay();
    if (Number.isFinite(index) && Number.isFinite(day.steps) && day.steps > 0) week[index] += day.steps;
  }
  const avg = week.reduce((a, b) => a + b) / 7;
  return avg > 0 ? week.map(n => Math.min(1.5, Math.max(0.5, n / avg))) : null;
}

// Compare recent and whole-window slopes using previous, already-observed
// outcomes. Require three comparisons and a 10% improvement to change pace.
function pace(m) {
  const start = m.reset - m.duration;
  const base = m.used / (m.at - start);
  const weekly = m.duration === WEEK;
  const span = weekly ? 6 * HOUR : HOUR / 4;
  const horizon = weekly ? 2 * HOUR : SAMPLE * 3;
  const points = m.points ?? [];
  if (points.length < 5) return base;
  let first = points.length - 1;
  while (first > 0 && m.at - points[first - 1][0] <= span * 6 &&
    points[first][0] - points[first - 1][0] <= 2 * SAMPLE) first--;
  if (m.at - points[first][0] < span + 3 * horizon || m.used - points[first][1] < 2) return base;
  const errors = [0, 0, 0];
  let anchor = first, checks = 0, due = points[first][0] + span;
  for (let i = first; i < points.length; i++) {
    const [at, used] = points[i];
    if (at < due && i < points.length - 1) continue;
    while (anchor < i && points[anchor + 1][0] <= at - span) anchor++;
    const [t, value] = points[anchor];
    const average = used / (at - start);
    const recent = Math.min(average * 3, (used - value) / (at - t));
    const weight = weekly ? 0.25 : 0.6;
    const hint = weekly ? m.activity?.[new Date(at).getUTCDay()] ?? 1 : 1;
    const rates = [average, average * (1 - weight) + recent * weight, average * (1 - weight) + recent * weight * hint];
    if (i === points.length - 1) {
      const best = errors[2] < errors[1] ? 2 : 1;
      return checks >= 3 && errors[best] < errors[0] * 0.9 ? rates[best] : base;
    }
    due = at + horizon;
    const later = points.find(([time]) => time >= due);
    if (!later) continue;
    checks++;
    rates.forEach((rate, j) => { errors[j] += Math.abs((later[0] - at) * rate - (later[1] - used)); });
  }
  return base;
}

export function forecast(m, now) {
  if (m.stale || m.at > now + 60000 || now >= m.reset || now - m.at >= 2 * SAMPLE) return { state: 'stale' };
  if (m.used === 100) return { state: 'spent' };
  if (!m.used || m.at - (m.reset - m.duration) < 300000) return { state: 'learning' };
  const rate = pace(m);
  const hit = m.at + (100 - m.used) / rate;
  if (hit <= now) return { state: 'stale' };
  if (hit < m.reset) return { state: 'early', hit: Math.round(hit) };
  return { state: 'safe', left: Math.max(0, 100 - m.used - rate * (m.reset - m.at)) };
}
