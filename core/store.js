// Reactive data store: loads site info + nodes, polls live status, keeps short
// per-node histories for sparklines and computes fleet-wide aggregates.
import { regionCode, countryName, osInfo, parseTags, billingLabel, expiry, trafficUsage, virtLabel, cpuShort } from "./meta.js";

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function createStore(api, opts = {}) {
  const interval = opts.interval ?? 2000;
  const liveSize = opts.liveSize ?? 90;
  const trendHours = opts.trendHours ?? 1;
  const trendPoints = opts.trendPoints ?? 60;

  const state = {
    info: null,
    me: null,
    version: null,
    nodes: new Map(),
    status: new Map(),
    views: [],
    byId: new Map(),
    fleet: null,
    ready: false,
    private: false,
    error: null,
    conn: "connecting", // connecting | live | stale
    lastOk: 0,
  };
  const live = new Map(); // uuid -> [{ t, cpu, mem, disk, up, down, load }]
  const fleetLive = []; // [{ t, up, down, cpu }]
  const trend = new Map(); // uuid -> { t:[], cpu:[], mem:[], up:[], down:[], n }
  const subs = new Set();
  let pollTimer = 0;
  let nodesTimer = 0;
  let running = false;
  let stopped = false;
  let inflight = false;

  const emit = (type) => {
    for (const fn of subs) {
      try {
        fn(type);
      } catch (e) {
        console.error(e);
      }
    }
  };

  function toView(node, rec) {
    const memTotal = num(rec?.ram_total) || num(node.mem_total);
    const swapTotal = num(rec?.swap_total) || num(node.swap_total);
    const diskTotal = num(rec?.disk_total) || num(node.disk_total);
    const online = !!rec?.online;
    const conns = num(rec?.connections);
    const udp = num(rec?.connections_udp);
    const totalUp = num(rec?.net_total_up);
    const totalDown = num(rec?.net_total_down);
    const cc = regionCode(node.region);
    const ping = rec?.ping
      ? Object.entries(rec.ping).map(([id, p]) => ({
          id,
          name: p.name || `#${id}`,
          latest: num(p.latest),
          avg: num(p.avg),
          loss: num(p.loss),
          min: num(p.min),
          max: num(p.max),
          tail: num(p.tail),
        }))
      : [];
    const gpus = Array.isArray(rec?.gpu_detailed_info)
      ? rec.gpu_detailed_info.map((g) => {
          const mt = num(g.memory_total);
          const mu = num(g.memory_used);
          return {
            name: String(g.name || "").trim() || "GPU",
            memTotal: mt,
            memUsed: mu,
            memPct: mt ? Math.max(0, Math.min(100, (mu / mt) * 100)) : 0,
            usage: Math.max(0, Math.min(100, num(g.utilization))),
            temp: Number.isFinite(Number(g.temperature)) && Number(g.temperature) > 0 ? Number(g.temperature) : null,
          };
        })
      : [];
    const gpuCount = num(rec?.gpu_count) || gpus.length;
    const gpuUsage =
      rec?.gpu_average_usage != null && Number.isFinite(Number(rec.gpu_average_usage))
        ? Math.max(0, Math.min(100, Number(rec.gpu_average_usage)))
        : gpus.length
          ? gpus.reduce((a, g) => a + g.usage, 0) / gpus.length
          : rec?.gpu != null && Number(rec.gpu) > 0
            ? Math.max(0, Math.min(100, Number(rec.gpu)))
            : null;
    const temp = rec?.temp != null && Number(rec.temp) > 0 ? Number(rec.temp) : null;
    const trafficCycle = rec?.traffic_cycle_mode
      ? {
          mode: String(rec.traffic_cycle_mode),
          start: rec.traffic_cycle_start ? Date.parse(rec.traffic_cycle_start) : 0,
          end: rec.traffic_cycle_end ? Date.parse(rec.traffic_cycle_end) : 0,
          calibrated: !!rec.traffic_calibrated,
        }
      : null;
    return {
      uuid: node.uuid,
      name: node.name || node.uuid?.slice(0, 8),
      node,
      rec,
      cc,
      country: countryName(cc),
      group: (node.group || "").trim(),
      weight: num(node.weight),
      tags: parseTags(node.tags),
      os: osInfo(node.os),
      arch: node.arch || "",
      virt: virtLabel(node.virtualization),
      cpuName: (node.cpu_name || "").replace(/\s+/g, " ").trim(),
      cpuShort: cpuShort(node.cpu_name),
      cores: num(node.cpu_cores),
      kernel: node.kernel_version || "",
      gpuName: node.gpu_name && node.gpu_name !== "None" ? node.gpu_name : gpus[0]?.name || "",
      memTotal,
      swapTotal,
      diskTotal,
      online,
      hasStatus: !!rec,
      cpu: Math.max(0, Math.min(100, num(rec?.cpu))),
      mem: num(rec?.ram),
      memPct: memTotal ? Math.max(0, Math.min(100, (num(rec?.ram) / memTotal) * 100)) : 0,
      swap: num(rec?.swap),
      swapPct: swapTotal ? Math.max(0, Math.min(100, (num(rec?.swap) / swapTotal) * 100)) : 0,
      disk: num(rec?.disk),
      diskPct: diskTotal ? Math.max(0, Math.min(100, (num(rec?.disk) / diskTotal) * 100)) : 0,
      up: online ? num(rec?.net_out) : 0,
      down: online ? num(rec?.net_in) : 0,
      totalUp,
      totalDown,
      load1: num(rec?.load),
      load5: num(rec?.load5),
      load15: num(rec?.load15),
      tcp: Math.max(0, conns - udp),
      udp,
      proc: num(rec?.process),
      uptime: num(rec?.uptime),
      time: rec?.time ? Date.parse(rec.time) : 0,
      gpu: gpuUsage,
      gpuCount,
      gpus,
      temp,
      ping,
      billing: billingLabel(num(node.price), num(node.billing_cycle), node.currency),
      expiry: expiry(node.expired_at),
      traffic: trafficUsage(node, totalUp, totalDown),
      trafficCycle,
    };
  }

  function rebuild() {
    const views = [];
    for (const node of state.nodes.values()) views.push(toView(node, state.status.get(node.uuid)));
    views.sort((a, b) => a.weight - b.weight || a.name.localeCompare(b.name));
    state.views = views;
    state.byId = new Map(views.map((v) => [v.uuid, v]));
    state.fleet = aggregate(views);
  }

  function aggregate(views) {
    const f = {
      total: views.length,
      online: 0,
      offline: 0,
      up: 0,
      down: 0,
      totalUp: 0,
      totalDown: 0,
      cpu: 0,
      memUsed: 0,
      memTotal: 0,
      diskUsed: 0,
      diskTotal: 0,
      cores: 0,
      procs: 0,
      conns: 0,
      regions: new Map(),
      groups: [],
    };
    const groups = new Set();
    for (const v of views) {
      if (v.group) groups.add(v.group);
      f.regions.set(v.cc, (f.regions.get(v.cc) || 0) + 1);
      f.totalUp += v.totalUp;
      f.totalDown += v.totalDown;
      f.cores += v.cores;
      if (!v.online) {
        f.offline++;
        continue;
      }
      f.online++;
      f.up += v.up;
      f.down += v.down;
      f.cpu += v.cpu;
      f.memUsed += v.mem;
      f.memTotal += v.memTotal;
      f.diskUsed += v.disk;
      f.diskTotal += v.diskTotal;
      f.procs += v.proc;
      f.conns += v.tcp + v.udp;
    }
    f.avgCpu = f.online ? f.cpu / f.online : 0;
    f.memPct = f.memTotal ? (f.memUsed / f.memTotal) * 100 : 0;
    f.diskPct = f.diskTotal ? (f.diskUsed / f.diskTotal) * 100 : 0;
    f.groups = [...groups].sort((a, b) => a.localeCompare(b));
    return f;
  }

  function pushLive() {
    const now = Date.now();
    for (const v of state.views) {
      if (!v.online) continue;
      let buf = live.get(v.uuid);
      if (!buf) live.set(v.uuid, (buf = []));
      const last = buf[buf.length - 1];
      if (last && last.rt === v.time) continue; // agent has not reported since
      buf.push({ t: now, rt: v.time, cpu: v.cpu, mem: v.memPct, disk: v.diskPct, up: v.up, down: v.down, load: v.load1 });
      if (buf.length > liveSize) buf.splice(0, buf.length - liveSize);
      // fold the sample into the current trend bucket
      const tr = trend.get(v.uuid);
      if (tr && tr.t.length) {
        const i = tr.t.length - 1;
        const step = tr.step || 60000;
        if (now - tr.t[i] >= step) {
          tr.t.push(tr.t[i] + step * Math.floor((now - tr.t[i]) / step));
          tr.cpu.push(v.cpu);
          tr.mem.push(v.memPct);
          tr.up.push(v.up);
          tr.down.push(v.down);
          tr.n = 1;
          for (const k of ["t", "cpu", "mem", "up", "down"]) if (tr[k].length > trendPoints) tr[k].shift();
        } else {
          tr.n = (tr.n || 0) + 1;
          const w = 1 / tr.n;
          const blend = (arr, x) => (arr[i] = arr[i] == null ? x : arr[i] + (x - arr[i]) * w);
          blend(tr.cpu, v.cpu);
          blend(tr.mem, v.memPct);
          blend(tr.up, v.up);
          blend(tr.down, v.down);
        }
      }
    }
    fleetLive.push({ t: now, up: state.fleet.up, down: state.fleet.down, cpu: state.fleet.avgCpu });
    if (fleetLive.length > liveSize) fleetLive.splice(0, fleetLive.length - liveSize);
  }

  async function poll() {
    if (inflight || stopped) return;
    inflight = true;
    try {
      const latest = await api.latest();
      state.status = new Map(Object.entries(latest || {}));
      state.lastOk = Date.now();
      state.conn = "live";
      rebuild();
      pushLive();
      emit("status");
    } catch (e) {
      if (Date.now() - state.lastOk > interval * 4 && state.conn !== "stale") {
        state.conn = "stale";
        emit("conn");
      }
    } finally {
      inflight = false;
      schedule();
    }
  }

  function schedule() {
    clearTimeout(pollTimer);
    if (!stopped && !document.hidden) pollTimer = setTimeout(poll, interval);
  }

  async function refreshNodes() {
    try {
      const nodes = await api.nodes();
      state.nodes = new Map(Object.values(nodes || {}).map((n) => [n.uuid, n]));
      rebuild();
      emit("nodes");
    } catch {
      /* keep the previous list */
    }
  }

  async function loadTrend() {
    const ids = [...state.nodes.keys()];
    if (!ids.length) return;
    try {
      const res = await api.queryMetrics({
        metric_keys: ["cpu.usage", "memory.used", "net.in.rate", "net.out.rate"],
        entity_ids: ids,
        hours: trendHours,
        max_points: trendPoints,
        aggregation: "avg",
        fill_empty: true,
      });
      const per = new Map();
      for (const s of res?.series || []) {
        let e = per.get(s.entity_id);
        if (!e) per.set(s.entity_id, (e = {}));
        e[s.metric_key] = s;
      }
      // Re-bucket onto a regular client-side grid: the server may return a sparse
      // series (e.g. only the window edges plus real samples on young instances).
      const step = (trendHours * 3600e3) / trendPoints;
      const end = Date.now();
      const start = end - trendHours * 3600e3;
      const grid = Array.from({ length: trendPoints }, (_, i) => Math.round(start + (i + 1) * step));
      const bucket = (series, map = (v) => v) => {
        const sum = new Array(trendPoints).fill(0);
        const cnt = new Array(trendPoints).fill(0);
        for (const p of series?.points || []) {
          if (p.value == null) continue;
          const ts = Date.parse(p.time);
          if (!Number.isFinite(ts) || ts < start || ts > end + step) continue;
          const i = Math.min(trendPoints - 1, Math.max(0, Math.ceil((ts - start) / step) - 1));
          sum[i] += map(p.value);
          cnt[i]++;
        }
        return sum.map((v, i) => (cnt[i] ? v / cnt[i] : null));
      };
      for (const [uuid, m] of per) {
        const memTotal = state.byId.get(uuid)?.memTotal || 0;
        const tr = {
          t: grid.slice(),
          step,
          cpu: bucket(m["cpu.usage"]),
          mem: bucket(m["memory.used"], (v) => (memTotal ? (v / memTotal) * 100 : 0)),
          up: bucket(m["net.out.rate"]),
          down: bucket(m["net.in.rate"]),
          n: 0,
        };
        if (!tr.cpu.some((v) => v != null) && !tr.down.some((v) => v != null)) continue;
        trend.set(uuid, tr);
      }
      emit("trend");
    } catch {
      /* metrics API unavailable (older Komari) — sparklines fall back to live samples */
    }
  }

  function fleetTrend() {
    if (!trend.size) return null;
    const times = new Set();
    for (const tr of trend.values()) for (const x of tr.t) times.add(x);
    const t = [...times].sort((x, y) => x - y).slice(-trendPoints);
    const at = new Map(t.map((x, i) => [x, i]));
    const up = t.map(() => null);
    const down = t.map(() => null);
    for (const tr of trend.values()) {
      tr.t.forEach((x, i) => {
        const j = at.get(x);
        if (j == null) return;
        if (tr.up[i] != null) up[j] = (up[j] || 0) + tr.up[i];
        if (tr.down[i] != null) down[j] = (down[j] || 0) + tr.down[i];
      });
    }
    return { t, up, down };
  }

  function onVisibility() {
    if (document.hidden) clearTimeout(pollTimer);
    else poll();
  }

  return {
    state,
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
    get views() {
      return state.views;
    },
    get fleet() {
      return state.fleet;
    },
    view: (uuid) => state.byId.get(uuid),
    live: (uuid) => live.get(uuid) || [],
    fleetLive: () => fleetLive,
    trend: (uuid) => trend.get(uuid),
    /** Sum of every node's 1h trend (aligned by index) for fleet-wide charts. */
    /** Sum of every node's 1h trend, aligned by bucket time, for fleet-wide charts. */
    fleetTrend: fleetTrend,
    /**
     * Fleet bandwidth series for hero charts: the 1-minute trend (its last bucket is
     * blended live every poll) when the metrics API has data, otherwise raw live samples.
     * Never mixes the two resolutions, which would make 2s spikes dwarf 1-min averages.
     */
    fleetSeries() {
      const tr = fleetTrend();
      if (tr && (tr.up.some((v) => v != null) || tr.down.some((v) => v != null))) return tr;
      return { t: fleetLive.map((x) => x.t), up: fleetLive.map((x) => x.up), down: fleetLive.map((x) => x.down) };
    },
    async start() {
      if (running) return;
      running = true;
      try {
        state.info = await api.publicInfo();
      } catch (e) {
        state.error = e;
        emit("error");
        return;
      }
      emit("info");
      state.me = await api.me();
      api.version().then((v) => {
        state.version = v;
        emit("version");
      });
      try {
        const [nodes, latest] = await Promise.all([api.nodes(), api.latest()]);
        state.nodes = new Map(Object.values(nodes || {}).map((n) => [n.uuid, n]));
        state.status = new Map(Object.entries(latest || {}));
        state.lastOk = Date.now();
        state.conn = "live";
      } catch (e) {
        if (state.info?.private_site && !state.me?.logged_in) {
          state.private = true;
          emit("private");
          return;
        }
        state.error = e;
        emit("error");
        return;
      }
      rebuild();
      pushLive();
      state.ready = true;
      emit("ready");
      loadTrend();
      schedule();
      nodesTimer = setInterval(() => !document.hidden && refreshNodes(), 60000);
      document.addEventListener("visibilitychange", onVisibility);
    },
    stop() {
      stopped = true;
      clearTimeout(pollTimer);
      clearInterval(nodesTimer);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}

/** Default sorters shared by themes. */
export const SORTS = {
  default: (a, b) => b.online - a.online || a.weight - b.weight || a.name.localeCompare(b.name),
  name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
  cpu: (a, b) => b.online - a.online || b.cpu - a.cpu,
  mem: (a, b) => b.online - a.online || b.memPct - a.memPct,
  traffic: (a, b) => b.totalUp + b.totalDown - (a.totalUp + a.totalDown),
  region: (a, b) => a.cc.localeCompare(b.cc) || a.name.localeCompare(b.name),
};

/** Case-insensitive search across name, region, OS, group and tags. */
export function matches(view, query) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [view.name, view.cc, view.country, view.os.name, view.os.raw, view.group, view.arch, view.virt, ...view.tags.map((x) => x.text)]
    .join(" ")
    .toLowerCase();
  return q.split(/\s+/).every((part) => hay.includes(part));
}
