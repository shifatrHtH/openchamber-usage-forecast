import { HOUR, normalize, providers, schedule } from './forecast.js';

const DAY = 24 * HOUR;
const aliases = { codex: ['openai', 'codex', 'chatgpt'], claude: ['anthropic', 'claude', 'claude-agent', 'claude-code'], 'opencode-go': ['opencode-go'] };

export function createReader(get, clock = Date.now) {
  let pending, last, lastRead = -Infinity, profileDay, profile;

  async function loadProfile(end) {
    let data;
    try {
      data = await get(`/api/experimental/session/stats?from=${end - 28 * DAY}&to=${end}&timezone=UTC&tools=none`);
    } catch { return null; }
    if (!Array.isArray(data?.models)) return null;
    const ids = new Set(data.models.map(m => m?.model?.providerID));
    return { ids, activity: schedule(data.activity) };
  }

  async function read() {
    const now = clock();
    const end = (Math.floor(now / DAY) - 7) * DAY;
    if (profileDay !== end) {
      profileDay = end;
      profile = loadProfile(end);
    }
    const results = await Promise.all(Object.keys(providers).map(async id => {
      try { return normalize(id, await get(`/api/quota/${id}`)); }
      catch { return { meters: [], error: id }; }
    }));
    const hint = await profile;
    const meters = results.flatMap(r => r.meters);
    for (const m of meters) {
      if (m.duration > DAY && hint?.activity && aliases[m.id].some(id => hint.ids.has(id))) m.activity = hint.activity;
    }
    lastRead = clock();
    last = { meters, errors: results.flatMap(r => r.error ? [r.error] : []) };
    return last;
  }

  return () => {
    if (last && clock() - lastRead < 30000) return Promise.resolve(last);
    pending ??= read().finally(() => { pending = null; });
    return pending;
  };
}
