import { prisma } from './db';

interface AuditLogOptions {
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  before?: any;
  after?: any;
  reason?: string;
}

export async function writeAuditLog({
  actorId,
  action,
  entityType,
  entityId,
  before,
  after,
  reason,
}: AuditLogOptions): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actor_id: actorId,
        action,
        entity_type: entityType,
        entity_id: entityId,
        before: before ? JSON.stringify(before) : null,
        after: after ? JSON.stringify(after) : null,
        reason,
      },
    });
    console.log(`[AuditLog] Logged action "${action}" on ${entityType} (${entityId}) by Staff ${actorId}`);
  } catch (err) {
    console.error('[AuditLog] Failed to write audit log:', err);
  }
}
