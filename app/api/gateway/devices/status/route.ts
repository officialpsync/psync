// POST /api/gateway/devices/status
// Mirror device status & punch configuration from psync-gateway.
import { isUuid, requireGateway, unauthorizedGateway } from "@/lib/server/gateway";

const ALLOWED_MODES = new Set(["toggle", "in_only", "out_only", "device_state"]);

export async function POST(req: Request) {
  const admin = requireGateway(req);
  if (!admin) return unauthorizedGateway();

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }

  const deviceId = isUuid(body.device_id) ? body.device_id : null;
  const serialNumber = typeof body.serial_number === "string" && body.serial_number.trim()
    ? body.serial_number.trim()
    : null;

  if (!deviceId && !serialNumber) {
    return Response.json({ error: "device_id or serial_number required" }, { status: 400 });
  }

  const row: Record<string, unknown> = {
    device_id: deviceId,
    serial_number: serialNumber,
    org_id: isUuid(body.gym_id) ? body.gym_id : null,
    branch_id: isUuid(body.branch_id) ? body.branch_id : null,
    status: typeof body.status === "string" && body.status ? body.status : "UNKNOWN",
    last_seen_at: typeof body.last_seen_at === "string" ? body.last_seen_at : new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (typeof body.punch_mode === "string" && ALLOWED_MODES.has(body.punch_mode)) {
    row.punch_mode = body.punch_mode;
  }
  if (typeof body.debounce_seconds === "number" && body.debounce_seconds >= 0) {
    row.debounce_seconds = Math.floor(body.debounce_seconds);
  }
  if (typeof body.timezone === "string" && body.timezone.trim()) {
    row.timezone = body.timezone.trim();
  }

  const { error } = await admin.from("gateway_devices").upsert(row, {
    onConflict: row.device_id ? "device_id" : "serial_number",
  });
  if (error) {
    // Device-status mirror is optional; ACK anyway so the gateway can continue.
    return Response.json({ ok: true, stored: false });
  }
  return Response.json({ ok: true, stored: true });
}
