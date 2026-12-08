// Per-node time series for detail pages: live (recent reports + streaming) or
// historical ranges via public:queryMetrics, plus ping latency per task.

export const RANGES = [
  { key: "live", hours: 0, label: "realtime" },
  { key: "1h", hours: 1, label: "range1h" },
  { key: "6h", hours: 6, label: "range6h" },
  { key: "24h", hours: 24, label: "range24h" },
  { key: "7d", hours: 168, label: "range7d" },
  { key: "30d", hours: 720, label: "range30d" },
];

export function availableRanges(info) {
  const keep = Number(info?.record_preserve_time) || 24;
  return RANGES.filter((r) => !r.hours || r.hours <= Math.max(1, keep));
}

const KEYS = {
  "cpu.usage": "cpu",
  "memory.used": "mem",
  "swap.used": "swap",
  "disk.used": "disk",
  "net.in.rate": "down",
  "net.out.rate": "up",
  "connections.tcp": "tcp",
  "connections.udp": "udp",
  "load.average": "load",
  "process.count": "proc",
};
const FIELDS = Object.values(KEYS);
const LIVE_MAX = 150;

export const PING_COLORS = ["#4f8cff", "#ff8a3d", "#a06bff", "#19c6a5", "#ff5c8a", "#e5b800", "#29b6f6", "#d16bff"];

const fromReport = (r) => ({
  cpu: r.cpu?.usage ?? 0,
  mem: r.ram?.used ?? 0,
  swap: r.swap?.used ?? 0,
  disk: r.disk?.used ?? 0,
  up: r.network?.up ?? 0,
  down: r.network?.down ?? 0,
  tcp: r.connections?.tcp ?? 0,
  udp: r.connections?.udp ?? 0,
  load: r.load?.load1 ?? 0,
  proc: r.process ?? 0,
});

const fromView = (v) => ({
  cpu: v.cpu,
  mem: v.mem,
  swap: v.swap,
  disk: v.disk,
  up: v.up,
  down: v.down,
  tcp: v.tcp,
  udp: v.udp,
  load: v.load1,
  proc: v.proc,
});

export function createSeries(ctx, uuid, onChange) {
  const { api, store } = ctx;
  const S = { range: "live", hours: 0, loading: true, error: null, t: [], ping: null, pingLoading: true };
  for (const f of FIELDS) S[f] = [];
  let token = 0;
  let lastRt = 0;

  const reset = () => {
    S.t = [];
    for (const f of FIELDS) S[f] = [];
  };
  const push = (t, rec) => {
    S.t.push(t);
    for (const f of FIELDS) S[f].push(rec[f]);
  };
  const trim = () => {
    const extra = S.t.length - LIVE_MAX;
    if (extra > 0) {
      S.t.splice(0, extra);
      for (const f of FIELDS) S[f].splice(0, extra);
    }
  };

  async function setRange(key) {
    const range = RANGES.find((r) => r.key === key) || RANGES[0];
    const my = ++token;
    S.range = range.key;
    S.hours = range.hours;
    S.loading = true;
    S.error = null;
    reset();
    onChange("range");
    if (!range.hours) {
      try {
        const recs = await api.recent(uuid);
        if (my !== token) return;
        for (const r of recs) push(Date.parse(r.updated_at), fromReport(r));
        lastRt = S.t[S.t.length - 1] || 0;
      } catch {
        /* recent endpoint missing — stream only */
      }
      if (!S.t.length) {
        const v = store.view(uuid);
        if (v?.online && v.time) {
          push(v.time, fromView(v));
          lastRt = v.time;
        }
      }
      trim();
    } else {
      try {
        const res = await api.queryMetrics({
          metric_keys: Object.keys(KEYS),
          entity_id: uuid,
          hours: range.hours,
          max_points: 360,
          aggregation: "avg",
          fill_empty: true,
        });
        if (my !== token) return;
        const series = res?.series || [];
        const master = series.find((s) => s.metric_key === "cpu.usage") || series[0];
        const times = (master?.points || []).map((p) => Date.parse(p.time));
        S.t = times;
        for (const [key, field] of Object.entries(KEYS)) {
          const s = series.find((x) => x.metric_key === key);
          if (!s?.points) {
            S[field] = times.map(() => null);
            continue;
          }
          const byTime = new Map(s.points.map((p) => [Date.parse(p.time), p.value]));
          S[field] = times.map((x) => byTime.get(x) ?? null);
        }
      } catch (e) {
        if (my !== token) return;
        S.error = e;
      }
    }
    S.loading = false;
    onChange("data");
    loadPing(range, my);
  }

  async function loadPing(range, my) {
    const keepPing = Number(store.state.info?.ping_record_preserve_time) || 0;
    const rawHours = range.hours || 1;
    const hours = keepPing > 0 ? Math.min(rawHours, Math.max(1, keepPing)) : rawHours;
    S.pingLoading = true;
    try {
      const [tasks, metrics, stats] = await Promise.all([
        api.pingTasks(),
        api
          .queryMetrics({
            metric_keys: ["ping.latency_ms"],
            entity_id: uuid,
            hours,
            max_points: 240,
            aggregation: "avg",
            fill_empty: true,
          })
          .catch(() => null),
        api.pingStats({ entity_id: uuid, hours, max_points: 240 }).catch(() => null),
      ]);
      if (my !== token) return;
      const names = new Map((tasks || []).map((x) => [String(x.id), x.name]));
      const statMap = new Map((stats?.stats || []).map((x) => [String(x.task_id), x]));
      const perTask = new Map();
      const timeSet = new Set();
      for (const s of metrics?.series || []) {
        for (const p of s.points || []) {
          const id = String(p.tags?.task_id ?? s.tags?.task_id ?? "");
          if (!id) continue;
          const t = Date.parse(p.time);
          timeSet.add(t);
          let m = perTask.get(id);
          if (!m) perTask.set(id, (m = new Map()));
          m.set(t, p.value);
        }
      }
      const t = [...timeSet].sort((a, b) => a - b);
      const ids = new Set([...perTask.keys(), ...statMap.keys()]);
      const order = (tasks || []).map((x) => String(x.id));
      const list = [...ids].sort((a, b) => (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999));
      S.ping = {
        t,
        tasks: list.map((id, i) => {
          const st = statMap.get(id) || {};
          const m = perTask.get(id) || new Map();
          return {
            id,
            key: `p${id}`,
            name: st.name || names.get(id) || `#${id}`,
            color: PING_COLORS[i % PING_COLORS.length],
            values: t.map((x) => (m.has(x) ? m.get(x) : null)),
            avg: st.avg ?? null,
            min: st.min ?? null,
            max: st.max ?? null,
            latest: st.latest ?? null,
            p50: st.p50 ?? null,
            p99: st.p99 ?? null,
            loss: st.loss ?? null,
            total: st.total ?? 0,
          };
        }),
      };
    } catch {
      if (my !== token) return;
      S.ping = { t: [], tasks: [] };
    }
    S.pingLoading = false;
    onChange("ping");
  }

  const unsub = store.subscribe((type) => {
    if (type !== "status" || S.range !== "live" || S.loading) return;
    const v = store.view(uuid);
    if (!v?.online || !v.time || v.time <= lastRt) return;
    lastRt = v.time;
    push(v.time, fromView(v));
    trim();
    onChange("data");
  });

  queueMicrotask(() => setRange("live"));
  return {
    state: S,
    setRange,
    destroy() {
      token++;
      unsub();
    },
  };
}
