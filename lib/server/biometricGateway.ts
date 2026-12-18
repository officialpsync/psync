// lib/server/biometricGateway.ts
// Shared server-side client & multi-tenant ownership helpers for psync -> psync-gateway.
import "./guard";

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function gatewayBase(): string {
  return (process.env.GATEWAY_API_URL || "").replace(/\/$/, "");
}

export function gatewayToken(): string {
  return process.env.GATEWAY_API_TOKEN || process.env.MGMT_API_TOKEN || "";
}

export function isGatewayConfigured(): boolean {
  return Boolean(gatewayBase() && gatewayToken());
}

export async function callGateway(path: string, init: RequestInit = {}) {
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

export async function verifyDeviceOwnership(
  deviceId: string,
  orgId: string
): Promise<{ ok: true; device: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const res = await callGateway(`/api/v1/devices/${deviceId}`);
  if (!res.ok) {
    return { ok: false, status: res.status, error: "Device lookup failed." };
  }
  const dev = (res.body as { device?: Record<string, unknown> })?.device;
  if (!dev || dev.gym_id !== orgId) {
    return { ok: false, status: 403, error: "Device does not belong to your organization." };
  }
  return { ok: true, device: dev };
}

export async function listOrgDevices(orgId: string) {
  const res = await callGateway(`/api/v1/devices?gym_id=${encodeURIComponent(orgId)}&limit=100`);
  if (!res.ok) return { ok: false as const, status: res.status, body: res.body, devices: [] as Array<{ id: string }> };
  const devices = ((res.body as { devices?: Array<{ id: string }> })?.devices) || [];
  return { ok: true as const, devices };
}
