import { type NextRequest } from "next/server";
import { getStaffContext } from "@/lib/server/auth";
import { fail, ok, readJson, sameOrigin } from "@/lib/server/http";
import { readCatalog, saveCatalog } from "@/lib/server/marketingCatalog";

async function catalog(req: NextRequest) {
  try {
    if (!sameOrigin(req)) return fail(403, "Access denied.");
    const auth = await getStaffContext(req.headers.get("authorization"));
    if (!auth.ok) return fail(auth.status, auth.error);
    const { orgId, permissions } = auth.ctx;
    if (!permissions.leads || req.headers.get("x-gym-id") !== orgId) return fail(403, "Access denied.");
    const kind = req.nextUrl.searchParams.get("kind");
    if (kind !== "products" && kind !== "programs") return fail(400, "Unknown catalog.");
    if (req.method === "GET") return ok(await readCatalog(orgId, kind));

    const body = await readJson(req, 4 * 1024 * 1024);
    const version = body?.version;
    const items = body?.items;
    if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0 ||
        !Array.isArray(items) || !items.every(item => item && typeof item.id === "string" && typeof item.name === "string")) {
      return fail(400, "Invalid catalog update.");
    }
    if (!await saveCatalog(orgId, kind, items, version)) {
      return fail(409, "The catalog changed on another device. Reopen the item to edit the latest version.");
    }
    return ok({ version: version + 1 });
  } catch (error) {
    console.error("Marketing catalog request failed", { code: (error as { code?: string })?.code });
    return fail(503, "Gym catalog sync is temporarily unavailable. Please retry.");
  }
}

export { catalog as GET, catalog as PUT };
