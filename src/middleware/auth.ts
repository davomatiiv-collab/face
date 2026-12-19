import type { Request, Response, NextFunction } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { users, type UserRole } from '../db/schema.ts';
import { verifySessionToken } from '../lib/password-auth.ts';

export interface DbUser {
  id: number;
  uid: string;
  username: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthRequest extends Request {
  dbUser?: DbUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Ruxsat berilmadi: tizimga kiring.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Ruxsat berilmadi: bo‘sh token.' });
    return;
  }

  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Sessiya muddati tugagan yoki token yaroqsiz.' });
    return;
  }

  try {
    const rows = await db
      .select({
        id: users.id,
        uid: users.uid,
        username: users.username,
        email: users.email,
        fullName: users.fullName,
        role: users.role,
        isActive: users.isActive,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
      })
      .from(users)
      .where(eq(users.id, payload.userId))
      .limit(1);

    if (rows.length === 0 || !rows[0].isActive) {
      res.status(401).json({ error: 'Hisob topilmadi yoki bloklangan.' });
      return;
    }

    const row = rows[0];
    req.dbUser = {
      ...row,
      username: row.username ?? row.email ?? `user-${row.id}`,
    };
    next();
  } catch (error) {
    console.error('Auth user lookup error:', error);
    res.status(500).json({ error: 'Autentifikatsiya tekshiruvida xatolik yuz berdi.' });
  }
};

export const requireRole = (allowed: UserRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.dbUser) {
      res.status(401).json({ error: 'Foydalanuvchi aniqlanmadi.' });
      return;
    }
    if (!allowed.includes(req.dbUser.role)) {
      res.status(403).json({
        error: 'Ushbu amalni bajarish uchun yetarli huquq mavjud emas.',
      });
      return;
    }
    next();
  };
};
