import { db } from "./db";

// LRV Alimenta — auditoria append-only
// reason é OBRIGATÓRIO em reabertura e suplemento (regra de edição do blueprint)
export async function sign(entry: {
  userId?: string;
  userName: string;
  action: string;
  entity: string;
  entityId?: string;
  detail?: unknown;
  reason?: string;
}) {
  try {
    await db.auditLog.create({
      data: {
        userId: entry.userId,
        userName: entry.userName,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        detail: entry.detail === undefined ? undefined : JSON.stringify(entry.detail),
        reason: entry.reason,
      },
    });
  } catch (e) {
    console.error("audit fail", e);
  }
}
