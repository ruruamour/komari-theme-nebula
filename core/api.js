// Komari API client. JSON-RPC 2.0 over a WebSocket on /api/rpc2 when available,
// transparently falling back to HTTP POST (same endpoint) when it is not.

export class RpcError extends Error {
  constructor(error, status) {
    super(error?.message || `RPC error${status ? " " + status : ""}`);
    this.code = error?.code;
    this.data = error?.data;
    this.status = status;
  }
}

export class Rpc {
  constructor(url = "/api/rpc2") {
    this.url = url;
    this.ws = null;
    this.state = "idle"; // idle | connecting | open | closed | disabled
    this.failures = 0;
    this.seq = 0;
    this.pending = new Map();
  }

  wsUrl() {
    const u = new URL(this.url, location.href);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    return u.href;
  }

  connect() {
    if (this.state === "open" || this.state === "connecting" || this.state === "disabled") return;
    if (typeof WebSocket === "undefined" || this.failures >= 3) {
      this.state = "disabled";
      return;
    }
    this.state = "connecting";
    let ws;
    try {
      ws = new WebSocket(this.wsUrl());
    } catch {
      this.failures++;
      this.state = "closed";
      return;
    }
    this.ws = ws;
    let opened = false;
    ws.onopen = () => {
      opened = true;
      this.state = "open";
      this.failures = 0;
    };
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      for (const m of Array.isArray(msg) ? msg : [msg]) {
        const p = this.pending.get(m?.id);
        if (!p) continue;
        this.pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.error) p.reject(new RpcError(m.error));
        else p.resolve(m.result);
      }
    };
    ws.onerror = () => {};
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      if (!opened) this.failures++;
      this.state = this.failures >= 3 ? "disabled" : "closed";
      // Retry in-flight WebSocket calls over HTTP so callers never notice.
      for (const [id, p] of this.pending) {
        if (p.via !== "ws") continue;
        this.pending.delete(id);
        clearTimeout(p.timer);
        this.http(p.method, p.params, p.timeout).then(p.resolve, p.reject);
      }
      if (this.state === "closed") setTimeout(() => this.connect(), Math.min(30000, 1500 * 2 ** this.failures));
    };
  }

  call(method, params, timeout = 15000) {
    if (this.state === "idle") this.connect();
    if (this.state === "open" && this.ws?.readyState === 1) return this.viaWs(method, params, timeout);
    return this.http(method, params, timeout);
  }

  viaWs(method, params, timeout) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RpcError({ message: "timeout" }));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer, via: "ws", method, params, timeout });
      try {
        this.ws.send(JSON.stringify({ jsonrpc: "2.0", method, params, id }));
      } catch {
        this.pending.delete(id);
        clearTimeout(timer);
        this.http(method, params, timeout).then(resolve, reject);
      }
    });
  }

  async http(method, params, timeout = 15000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(this.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method, params, id: ++this.seq }),
        credentials: "same-origin",
        signal: ctrl.signal,
      });
      let body = null;
      try {
        body = await res.json();
      } catch {
        /* non-JSON error page */
      }
      if (!res.ok && !body?.error) throw new RpcError({ message: `HTTP ${res.status}` }, res.status);
      if (body?.error) throw new RpcError(body.error, res.status);
      return body?.result;
    } catch (e) {
      if (e.name === "AbortError") throw new RpcError({ message: "timeout" });
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
}

async function getJSON(url) {
  const res = await fetch(url, { credentials: "same-origin", cache: "no-store" });
  if (!res.ok) throw new RpcError({ message: `HTTP ${res.status}` }, res.status);
  return res.json();
}

export function createApi() {
  const rpc = new Rpc("/api/rpc2");
  return {
    rpc,
    call: (method, params, timeout) => rpc.call(method, params, timeout),
    async publicInfo() {
      const body = await getJSON("/api/public");
      return body?.data ?? body;
    },
    async me() {
      try {
        const body = await getJSON("/api/me");
        return body?.data ?? body;
      } catch {
        return { logged_in: false };
      }
    },
    version: () => rpc.call("common:getVersion").catch(() => null),
    nodes: () => rpc.call("common:getNodes"),
    latest: () => rpc.call("common:getNodesLatestStatus"),
    async recent(uuid) {
      const body = await getJSON(`/api/recent/${encodeURIComponent(uuid)}`);
      return Array.isArray(body?.data) ? body.data : [];
    },
    queryMetrics: (params) => rpc.call("public:queryMetrics", params, 30000),
    pingTasks: () => rpc.call("public:getPublicPingTasks").catch(() => []),
    pingStats: (params) => rpc.call("public:getPingMetricStats", params, 30000),
  };
}
