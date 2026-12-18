import type { SupabaseClient } from "@supabase/supabase-js";
import type { gatewayPunchParams } from "@/lib/gatewayLogic";

type Punch = ReturnType<typeof gatewayPunchParams>;

// Older installations restrict attendance_logs.method to base methods. Their
// gateway RPC builds "biometric_fingerprint" from the verification detail and
// rolls back both the visit and its event. Retry only that specific constraint.
export async function processGatewayPunch(db: SupabaseClient, punch: Punch) {
  let result = await db.rpc("process_gateway_attendance", punch);
  if (!punch.p_branch_id && result.error?.code === "23502" &&
      result.error.message.includes('column "branch_id" of relation "attendance_logs"')) {
    // The RPC already prefers device, then member branch. Only infer a branch
    // when neither is set and the organization has exactly one choice.
    const { data } = await db.from("branches").select("id").eq("org_id", punch.p_org_id).limit(2);
    if (data?.length === 1) {
      punch = { ...punch, p_branch_id: data[0].id };
      result = await db.rpc("process_gateway_attendance", punch);
    }
  }
  const error = result.error;
  if (error?.code === "23514" && error.message.includes("attendance_logs_method_check") &&
      punch.p_verify_method && punch.p_verify_method !== "unknown") {
    result = await db.rpc("process_gateway_attendance", { ...punch, p_verify_method: null });
    if (result.data?.ok) {
      // The compatibility call omits the subtype. Keep it on the raw event.
      const detail = await db.from("gateway_attendance_events")
        .update({ verify_method: punch.p_verify_method })
        .eq("org_id", punch.p_org_id).eq("member_id", punch.p_member_id)
        .eq("source_event_id", punch.p_source_event_id).is("verify_method", null);
      if (detail.error) console.error("Could not save gateway verification detail", detail.error.code);
    }
  }
  return result;
}
