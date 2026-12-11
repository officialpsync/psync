// app/api/biometric/[...path]/route.ts
// Staff-authenticated proxy from psync dashboard -> psync-gateway management API.
// Scopes every request to the signed-in staff member's organization (ctx.orgId).
import { type NextRequest } from "next/server";
import { getStaffContext } from "@/lib/server/auth";
import { fail, sameOrigin } from "@/lib/server/http";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function gatewayBase(): string {
  return (process.env.GATEWAY_API_URL || "").replace(/\/$/, "");
}

function gatewayToken(): string {
  return process.env.GATEWAY_API_TOKEN || "";
}

async function callGateway(path: string, init: RequestInit = {}) {
  const base = gatewayBase();
  const token = gatewayToken();
  if (!base || !token) {
    return {
      ok: false as const,
      status: 503,
      body: { error: "Biometric gateway is not configured (GATEWAY_API_URL / GATEWAY_API_TOKEN)." },
    };
  }
  try {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
      cache: "no-store",
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { ok: res.ok, status: res.status, body: json };
  } catch (err) {
    return {
      ok: false as const,
      status: 502,
      body: { error: err instanceof Error ? err.message : "Gateway unreachable" },
    };
  }
}

async function verifyDeviceOwnership(deviceId: string, orgId: string): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const res = await callGateway(`/api/v1/devices/${deviceId}`);
  if (!res.ok) {
    return { ok: false, status: res.status, error: "Device lookup failed." };
  }
  const dev = (res.body as { device?: { gym_id?: string | null } })?.device;
  if (!dev || dev.gym_id !== orgId) {
    return { ok: false, status: 403, error: "Device does not belong to your organization." };
  }
  return { ok: true };
}

async function handle(req: NextRequest, pathSegments: string[]) {
  if (!sameOrigin(req)) return fail(403, "Cross-origin requests are forbidden.");

  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);
  const { ctx } = auth;

  const rel = pathSegments.join("/");
  const url = new URL(req.url);

  // Scoped collection endpoints
  if (rel === "devices" && req.method === "GET") {
    const q = new URLSearchParams(url.searchParams);
    q.set("gym_id", ctx.orgId);
    const r = await callGateway(`/api/v1/devices?${q.toString()}`);
    return Response.json(r.body, { status: r.status });
  }

  if (rel === "devices/discovered" && req.method === "GET") {
    const q = new URLSearchParams(url.searchParams);
    q.delete("gym_id");
    const r = await callGateway(`/api/v1/devices/discovered?${q.toString()}`);
    return Response.json(r.body, { status: r.status });
  }

  if (rel === "devices/claim" && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return fail(400, "Invalid JSON.");
    }
    const r = await callGateway("/api/v1/devices/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, gym_id: ctx.orgId }),
    });
    return Response.json(r.body, { status: r.status });
  }

  if ((rel === "attendance/unmatched" || rel === "attendance/failed") && req.method === "GET") {
    const q = new URLSearchParams(url.searchParams);
    q.set("gym_id", ctx.orgId);
    const r = await callGateway(`/api/v1/${rel}?${q.toString()}`);
    return Response.json(r.body, { status: r.status });
  }

  if (rel === "alerts" && req.method === "GET") {
    const q = new URLSearchParams(url.searchParams);
    q.set("gym_id", ctx.orgId);
    const r = await callGateway(`/api/v1/alerts?${q.toString()}`);
    return Response.json(r.body, { status: r.status });
  }

  // Device-scoped routes: devices/:id[/sub]
  const devMatch = rel.match(/^devices\/([^/]+)(?:\/(.+))?$/);
  if (devMatch && UUID_RE.test(devMatch[1])) {
    const deviceId = devMatch[1];
    const sub = devMatch[2] || "";
    const allowedSubs = new Set([
      "",
      "attendance",
      "users",
      "members",
      "auto-map",
      "sync",
      "commands",
      "config",
      "health",
      "statistics",
      "heartbeats",
    ]);
    const isDeleteMember = sub.startsWith("members/") && req.method === "DELETE";
    if (!allowedSubs.has(sub) && !isDeleteMember) {
      return fail(404, "Endpoint not found.");
    }

    const own = await verifyDeviceOwnership(deviceId, ctx.orgId);
    if (!own.ok) return fail(own.status, own.error);

    const headers: Record<string, string> = {};
    let body: string | undefined;
    if (req.method !== "GET" && req.method !== "HEAD") {
      const ct = req.headers.get("content-type");
      if (ct) headers["content-type"] = ct;
      body = await req.text();
    }

    const r = await callGateway(`/api/v1/${rel}${url.search}`, {
      method: req.method,
      headers,
      body,
    });
    return Response.json(r.body, { status: r.status });
  }

  return fail(404, "Unsupported biometric route.");
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return handle(req, path);
}
export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return handle(req, path);
}
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return handle(req, path);
}
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  return handle(req, path);
}
