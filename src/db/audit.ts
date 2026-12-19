import { db } from './index.ts';
import { auditLogs } from './schema.ts';
import type { DbUser } from '../middleware/auth.ts';

export async function writeAuditLog(params: {
  actor:
    | Pick<DbUser, 'uid' | 'username' | 'email' | 'role'>
    | { uid: string; username?: string; email: string; role: string };
  action: string;
  entityType: string;
  entityId?: string | number;
  note?: string;
  previousData?: unknown;
  newData?: unknown;
}) {
  try {
    await db.insert(auditLogs).values({
      actorUid: params.actor.uid,
      actorEmail: params.actor.email || params.actor.username || '',
      actorRole: params.actor.role,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId !== undefined ? String(params.entityId) : '',
      note: params.note ?? '',
      previousData: params.previousData ?? null,
      newData: params.newData ?? null,
    });
  } catch (error) {
    console.error('Audit log insert failed:', error);
  }
}
