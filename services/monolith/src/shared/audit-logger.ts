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
}: AuditLogOptions, client: { auditLog: typeof prisma.auditLog } = prisma): Promise<void> {
  try {
    await client.auditLog.create({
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
  } catch (err) {
    console.error('[AuditLog] Failed to write audit log:', err);
  }
}
