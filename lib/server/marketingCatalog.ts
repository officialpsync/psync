import "./guard";
import { adminClient } from "./auth";
import { redis } from "./rateLimit";

export type CatalogKind = "products" | "programs";
export type CatalogItem = { id: string; name: string };
type Snapshot = { items: CatalogItem[] | null; version: number };
const empty: Snapshot = { items: null, version: 0 };

function keyFor(org: string, kind: CatalogKind) {
  return `psync:marketing:catalog:${org}:${kind}`;
}

async function readDatabase(org: string, kind: CatalogKind) {
  const { data, error } = await adminClient().from("marketing_catalogs")
    .select("items,version").eq("org_id", org).eq("kind", kind).maybeSingle();
  if (error?.code === "PGRST205") return null;
  if (error) throw error;
  return (data ?? empty) as Snapshot;
}

export async function readCatalog(org: string, kind: CatalogKind) {
  const key = keyFor(org, kind);
  const stored = redis ? await redis.get<Snapshot | "postgres">(key) : null;
  if (stored && stored !== "postgres") return { ...stored, backend: "redis" as const };

  const database = await readDatabase(org, kind);
  if (stored === "postgres" || !redis) {
    if (!database) throw new Error("Catalog database unavailable");
    return { ...database, backend: "postgres" as const };
  }

  // Select storage once per gym and catalog. Installing the SQL migration later
  // must not hide items that have already been saved in shared storage.
  const choice = database ? "postgres" : empty;
  if (!await redis.set(key, choice, { nx: true })) return readCatalog(org, kind);
  return database ? { ...database, backend: "postgres" as const } : { ...empty, backend: "redis" as const };
}

const compareAndSave = `
  local value = redis.call('GET', KEYS[1])
  if not value or value == 'postgres' then return 0 end
  if cjson.decode(value).version ~= tonumber(ARGV[1]) then return 0 end
  redis.call('SET', KEYS[1], ARGV[2])
  return 1
`;

export async function saveCatalog(org: string, kind: CatalogKind, items: CatalogItem[], version: number) {
  const current = await readCatalog(org, kind);
  if (current.version !== version) return false;
  const next = { items, version: version + 1 };
  if (current.backend === "redis") {
    return await redis!.eval(compareAndSave, [keyFor(org, kind)], [version, JSON.stringify(next)]) === 1;
  }
  const table = adminClient().from("marketing_catalogs");
  const write = version === 0
    ? table.insert({ org_id: org, kind, ...next })
    : table.update(next).eq("org_id", org).eq("kind", kind).eq("version", version);
  const { data, error } = await write.select("version").maybeSingle();
  if (error?.code === "23505") return false;
  if (error) throw error;
  return !!data;
}
