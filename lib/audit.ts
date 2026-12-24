import { db, type DbClient } from "@/db";
import { auditLogs } from "@/db/schema";

export async function audit(
  actorId: string | null,
  action: string,
  entity: string,
  entityId: string,
  diff?: unknown,
  client: DbClient = db
) {
  await client.insert(auditLogs).values({
    actorId,
    action,
    entity,
    entityId,
    diff: diff ? JSON.stringify(diff) : null,
  });
}
