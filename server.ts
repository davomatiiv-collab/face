import 'dotenv/config';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { and, count, desc, eq, gte, lte } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import {
  attendanceRecords,
  auditLogs,
  departments,
  employees,
  faceProfiles,
  users,
  workSchedules,
  type WeeklyScheduleConfig,
} from './src/db/schema.ts';
import { writeAuditLog } from './src/db/audit.ts';
import { requireAuth, requireRole, type AuthRequest } from './src/middleware/auth.ts';
import {
  decryptDescriptorData,
  encryptDescriptorData,
  euclideanDistance,
} from './src/lib/biometric-crypto.ts';
import crypto from 'node:crypto';
import {
  DEFAULT_WEEKLY_SCHEDULE,
  calculateAttendanceMetrics,
  getTashkentDateString,
  listDatesInRange,
  resolveDaySchedule,
} from './src/lib/attendance-math.ts';
import {
  hashPassword,
  signSessionToken,
  verifyPassword,
} from './src/lib/password-auth.ts';

const PORT = Number(process.env['PORT'] ?? 3000);
const FACE_MATCH_THRESHOLD = 0.5;
const DUPLICATE_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes cooldown

const dayConfigSchema = z.object({
  active: z.boolean(),
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/),
  breakStart: z.string().regex(/^\d{2}:\d{2}$/),
  breakEnd: z.string().regex(/^\d{2}:\d{2}$/),
  breakMinutes: z.number().int().min(0).max(240),
});

const weeklyConfigSchema = z.object({
  monday: dayConfigSchema,
  tuesday: dayConfigSchema,
  wednesday: dayConfigSchema,
  thursday: dayConfigSchema,
  friday: dayConfigSchema,
  saturday: dayConfigSchema,
  sunday: dayConfigSchema,
});

const descriptorSchema = z.array(z.number().finite()).length(128);

function handleDbError(res: Response, error: unknown, fallbackMessage: string) {
  console.error(fallbackMessage, error);
  res.status(500).json({ error: fallbackMessage });
}

function parsePositiveInt(value: unknown): number | null {
  const num = Number(value);
  if (!Number.isInteger(num) || num <= 0) return null;
  return num;
}

async function ensureDefaultSchedule(): Promise<number | null> {
  const existing = await db.select().from(workSchedules).limit(1);
  if (existing.length > 0) {
    const def = existing.find((s) => s.isDefault) ?? existing[0];
    return def.id;
  }
  const inserted = await db
    .insert(workSchedules)
    .values({
      name: 'Standart ofis grafigi',
      description: 'Dushanba–Juma 09:00–18:00, Shanba 09:00–14:00, Yakshanba dam olish',
      weeklyConfig: DEFAULT_WEEKLY_SCHEDULE,
      graceMinutes: 10,
      isDefault: true,
    })
    .onConflictDoNothing()
    .returning();

  if (inserted.length > 0) return inserted[0].id;
  const retry = await db.select().from(workSchedules).limit(1);
  return retry[0]?.id ?? null;
}

const SAFE_USER_COLUMNS = {
  id: users.id,
  uid: users.uid,
  username: users.username,
  email: users.email,
  fullName: users.fullName,
  role: users.role,
  isActive: users.isActive,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

async function ensureAdminAccount(username: string, password: string): Promise<void> {
  const normalized = username.trim().toLowerCase();
  if (!normalized || !password) return;

  const existing = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.username, normalized))
    .limit(1);

  if (existing.length > 0) {
    if (!existing[0].passwordHash) {
      await db
        .update(users)
        .set({
          passwordHash: hashPassword(password),
          role: 'admin',
          isActive: true,
          updatedAt: new Date(),
        })
        .where(eq(users.id, existing[0].id));
    }
    return;
  }

  await db
    .insert(users)
    .values({
      uid: `local-${crypto.randomUUID()}`,
      username: normalized,
      passwordHash: hashPassword(password),
      email: '',
      fullName: 'Bosh Administrator',
      role: 'admin',
      isActive: true,
    })
    .onConflictDoNothing();
}

async function ensureInitialAdmin(): Promise<void> {
  const envUsername = (process.env['ADMIN_INITIAL_USERNAME'] ?? '').trim().toLowerCase();
  const envPassword = process.env['ADMIN_INITIAL_PASSWORD'] ?? '';
  if (envUsername && envPassword) {
    await ensureAdminAccount(envUsername, envPassword);
  }
  await ensureAdminAccount('davomat', '3003');
}

function computeAverageDescriptor(descriptors: number[][]): number[] {
  const dim = descriptors[0].length;
  const avg = new Array<number>(dim).fill(0);
  for (const descVec of descriptors) {
    for (let i = 0; i < dim; i++) {
      avg[i] += descVec[i];
    }
  }
  for (let i = 0; i < dim; i++) {
    avg[i] /= descriptors.length;
  }
  return avg;
}

function isValidDateString(str: unknown): str is string {
  return typeof str === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(str);
}

async function buildAttendanceItems(filters: {
  startDate: string;
  endDate: string;
  departmentId?: number | null;
  employeeId?: number | null;
  status?: string | null;
}) {
  const conditions = [
    gte(attendanceRecords.workDate, filters.startDate),
    lte(attendanceRecords.workDate, filters.endDate),
  ];
  if (filters.employeeId) {
    conditions.push(eq(attendanceRecords.employeeId, filters.employeeId));
  }
  if (filters.status && ['present', 'late', 'absent', 'excused', 'day_off'].includes(filters.status)) {
    conditions.push(
      eq(
        attendanceRecords.status,
        filters.status as 'present' | 'late' | 'absent' | 'excused' | 'day_off',
      ),
    );
  }

  const rows = await db
    .select({
      id: attendanceRecords.id,
      employeeId: attendanceRecords.employeeId,
      employeeCode: employees.employeeCode,
      firstName: employees.firstName,
      lastName: employees.lastName,
      position: employees.position,
      departmentId: employees.departmentId,
      departmentName: departments.name,
      workDate: attendanceRecords.workDate,
      checkInAt: attendanceRecords.checkInAt,
      checkOutAt: attendanceRecords.checkOutAt,
      workedMinutes: attendanceRecords.workedMinutes,
      lateMinutes: attendanceRecords.lateMinutes,
      earlyLeaveMinutes: attendanceRecords.earlyLeaveMinutes,
      overtimeMinutes: attendanceRecords.overtimeMinutes,
      breakMinutes: attendanceRecords.breakMinutes,
      status: attendanceRecords.status,
      source: attendanceRecords.source,
      livenessVerified: attendanceRecords.livenessVerified,
      matchConfidence: attendanceRecords.matchConfidence,
      manualNote: attendanceRecords.manualNote,
      modifiedByUid: attendanceRecords.modifiedByUid,
      updatedAt: attendanceRecords.updatedAt,
    })
    .from(attendanceRecords)
    .innerJoin(employees, eq(attendanceRecords.employeeId, employees.id))
    .leftJoin(departments, eq(employees.departmentId, departments.id))
    .where(and(...conditions))
    .orderBy(desc(attendanceRecords.workDate), desc(attendanceRecords.updatedAt));

  return filters.departmentId
    ? rows.filter((r) => r.departmentId === filters.departmentId)
    : rows;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

// Security headers suitable for AI Studio iframe preview
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Public health endpoint (no DB probe on boot)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timezone: 'Asia/Tashkent' });
});

// Password-based login (no Google OAuth required)
app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const parsed = z
      .object({
        username: z.string().trim().min(1, 'Loginni kiriting.').max(64),
        password: z.string().min(1, 'Parolni kiriting.').max(128),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Login va parol kiriting.' });
      return;
    }

    await ensureInitialAdmin();

    const normalizedUsername = parsed.data.username.trim().toLowerCase();
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.username, normalizedUsername))
      .limit(1);

    if (rows.length === 0) {
      res.status(401).json({ error: 'Login yoki parol noto‘g‘ri.' });
      return;
    }

    const userRow = rows[0];
    if (!userRow.isActive) {
      res.status(403).json({ error: 'Bu hisob administrator tomonidan bloklangan.' });
      return;
    }

    if (!verifyPassword(parsed.data.password, userRow.passwordHash)) {
      res.status(401).json({ error: 'Login yoki parol noto‘g‘ri.' });
      return;
    }

    const safeUsername = userRow.username ?? normalizedUsername;
    const token = signSessionToken({
      userId: userRow.id,
      uid: userRow.uid,
      username: safeUsername,
      role: userRow.role,
    });

    await writeAuditLog({
      actor: { uid: userRow.uid, email: safeUsername, role: userRow.role },
      action: 'user_login',
      entityType: 'user',
      entityId: userRow.id,
      note: `${safeUsername} tizimga kirdi.`,
    });

    res.json({
      token,
      user: {
        id: userRow.id,
        uid: userRow.uid,
        username: safeUsername,
        email: userRow.email,
        fullName: userRow.fullName,
        role: userRow.role,
        isActive: userRow.isActive,
        createdAt: userRow.createdAt,
      },
    });
  } catch (error) {
    handleDbError(res, error, 'Tizimga kirishda server xatoligi yuz berdi.');
  }
});

app.post('/api/auth/logout', requireAuth, async (req: AuthRequest, res) => {
  await writeAuditLog({
    actor: {
      uid: req.dbUser!.uid,
      email: req.dbUser!.username,
      role: req.dbUser!.role,
    },
    action: 'user_logout',
    entityType: 'user',
    entityId: req.dbUser!.id,
    note: `${req.dbUser!.username} tizimdan chiqdi.`,
  });
  res.json({ ok: true });
});

// Authenticated user profile
app.get('/api/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDefaultSchedule();
    res.json({ user: req.dbUser });
  } catch (error) {
    handleDbError(res, error, 'Foydalanuvchi ma\'lumotlarini olishda xatolik yuz berdi.');
  }
});

// Dashboard analytics
app.get('/api/dashboard', requireAuth, async (_req: AuthRequest, res) => {
  try {
    await ensureDefaultSchedule();
    const today = getTashkentDateString();

    const [allEmployees, allDepts, allSchedules, allFaces, todayRecords] = await Promise.all([
      db.select().from(employees),
      db.select().from(departments),
      db.select().from(workSchedules),
      db.select({ employeeId: faceProfiles.employeeId }).from(faceProfiles),
      db.select().from(attendanceRecords).where(eq(attendanceRecords.workDate, today)),
    ]);

    const activeEmployees = allEmployees.filter((e) => e.status === 'active');
    const activeIds = new Set(activeEmployees.map((e) => e.id));
    const enrolledSet = new Set(allFaces.map((f) => f.employeeId).filter((id) => activeIds.has(id)));
    const scheduleMap = new Map(allSchedules.map((s) => [s.id, s]));

    const todayByEmp = new Map(todayRecords.map((r) => [r.employeeId, r]));

    let presentToday = 0;
    let currentlyInOffice = 0;
    let lateToday = 0;
    let absentToday = 0;
    let totalWorkedMinutesToday = 0;
    const nowMs = Date.now();

    for (const emp of activeEmployees) {
      const rec = todayByEmp.get(emp.id);
      const sched = emp.workScheduleId ? scheduleMap.get(emp.workScheduleId) : undefined;
      const dayCfg = resolveDaySchedule(
        sched?.weeklyConfig ?? DEFAULT_WEEKLY_SCHEDULE,
        today,
        emp.customStartTime,
        emp.customEndTime,
        emp.customBreakMinutes,
      );

      if (rec && rec.checkInAt) {
        presentToday++;
        if (rec.status === 'late') lateToday++;
        if (!rec.checkOutAt) {
          currentlyInOffice++;
          const liveRawMin = Math.max(0, Math.round((nowMs - rec.checkInAt.getTime()) / 60000));
          const liveBreak = liveRawMin >= 240 ? rec.breakMinutes : 0;
          totalWorkedMinutesToday += Math.max(0, liveRawMin - liveBreak);
        } else {
          totalWorkedMinutesToday += rec.workedMinutes;
        }
      } else if (dayCfg.active && rec?.status !== 'excused') {
        absentToday++;
      }
    }

    // Weekly trend (last 7 days ending today)
    const endDt = new Date(`${today}T12:00:00Z`);
    const startDt = new Date(endDt);
    startDt.setUTCDate(startDt.getUTCDate() - 6);
    const startDate = startDt.toISOString().slice(0, 10);
    const weekDates = listDatesInRange(startDate, today);

    const weekRecords = await db
      .select()
      .from(attendanceRecords)
      .where(and(gte(attendanceRecords.workDate, startDate), lte(attendanceRecords.workDate, today)));

    const weekMap = new Map<string, typeof weekRecords>();
    for (const r of weekRecords) {
      const list = weekMap.get(r.workDate) ?? [];
      list.push(r);
      weekMap.set(r.workDate, list);
    }

    const weekdayShortUz = ['Yak', 'Du', 'Se', 'Cho', 'Pa', 'Ju', 'Sha'];
    const weeklyTrend = weekDates.map((d) => {
      const recs = weekMap.get(d) ?? [];
      const dt = new Date(`${d}T12:00:00Z`);
      const label = `${weekdayShortUz[dt.getUTCDay()]} ${d.slice(8, 10)}`;
      let present = 0;
      let late = 0;
      let workedMins = 0;
      const presentSet = new Set<number>();

      for (const r of recs) {
        if (r.checkInAt && activeIds.has(r.employeeId)) {
          presentSet.add(r.employeeId);
          present++;
          if (r.status === 'late') late++;
          workedMins += r.workedMinutes;
        }
      }

      let expectedToday = 0;
      for (const emp of activeEmployees) {
        const sched = emp.workScheduleId ? scheduleMap.get(emp.workScheduleId) : undefined;
        const cfg = resolveDaySchedule(
          sched?.weeklyConfig ?? DEFAULT_WEEKLY_SCHEDULE,
          d,
          emp.customStartTime,
          emp.customEndTime,
          emp.customBreakMinutes,
        );
        if (cfg.active) expectedToday++;
      }

      return {
        date: d,
        label,
        present: present - late,
        late,
        absent: Math.max(0, expectedToday - presentSet.size),
        workedHours: Math.round((workedMins / 60) * 10) / 10,
      };
    });

    // Department stats for today
    const deptStatsMap = new Map<
      string,
      { name: string; total: number; present: number; late: number; absent: number }
    >();
    for (const dept of allDepts) {
      deptStatsMap.set(String(dept.id), {
        name: dept.name,
        total: 0,
        present: 0,
        late: 0,
        absent: 0,
      });
    }
    for (const emp of activeEmployees) {
      const key = emp.departmentId ? String(emp.departmentId) : 'unassigned';
      if (!deptStatsMap.has(key)) {
        deptStatsMap.set(key, { name: 'Bo‘limsiz', total: 0, present: 0, late: 0, absent: 0 });
      }
      const bucket = deptStatsMap.get(key)!;
      bucket.total++;
      const rec = todayByEmp.get(emp.id);
      if (rec && rec.checkInAt) {
        if (rec.status === 'late') bucket.late++;
        else bucket.present++;
      } else {
        const sched = emp.workScheduleId ? scheduleMap.get(emp.workScheduleId) : undefined;
        const cfg = resolveDaySchedule(
          sched?.weeklyConfig ?? DEFAULT_WEEKLY_SCHEDULE,
          today,
          emp.customStartTime,
          emp.customEndTime,
          emp.customBreakMinutes,
        );
        if (cfg.active) bucket.absent++;
      }
    }

    const recentRecords = (await buildAttendanceItems({ startDate, endDate: today })).slice(0, 8);
    const recentAlerts = await db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, 'unknown_face_alert'))
      .orderBy(desc(auditLogs.createdAt))
      .limit(5);

    res.json({
      today,
      stats: {
        totalEmployees: activeEmployees.length,
        enrolledFaces: enrolledSet.size,
        presentToday,
        currentlyInOffice,
        absentToday,
        lateToday,
        totalWorkedMinutesToday,
      },
      weeklyTrend,
      departmentStats: Array.from(deptStatsMap.values()).filter((d) => d.total > 0),
      recentRecords,
      recentAlerts,
    });
  } catch (error) {
    handleDbError(res, error, 'Dashboard statistikalarini yuklashda xatolik yuz berdi.');
  }
});

// Departments CRUD
app.get('/api/departments', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const rows = await db.select().from(departments).orderBy(departments.name);
    const counts = await db
      .select({ departmentId: employees.departmentId, cnt: count() })
      .from(employees)
      .groupBy(employees.departmentId);
    const countMap = new Map(counts.map((c) => [c.departmentId, Number(c.cnt)]));
    res.json({
      departments: rows.map((d) => ({
        ...d,
        employeeCount: countMap.get(d.id) ?? 0,
      })),
    });
  } catch (error) {
    handleDbError(res, error, 'Bo‘limlarni yuklashda xatolik yuz berdi.');
  }
});

app.post('/api/departments', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(100),
        description: z.string().trim().max(300).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Bo‘lim nomi kamida 2 ta belgidan iborat bo‘lishi kerak.' });
      return;
    }

    const inserted = await db
      .insert(departments)
      .values({
        name: parsed.data.name,
        description: parsed.data.description ?? '',
      })
      .returning();

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'department_create',
      entityType: 'department',
      entityId: inserted[0].id,
      note: `Yangi bo‘lim qo‘shildi: ${inserted[0].name}`,
      newData: inserted[0],
    });

    res.status(201).json({ department: { ...inserted[0], employeeCount: 0 } });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;
    if (code === '23505') {
      res.status(409).json({ error: 'Bu nomli bo‘lim allaqachon mavjud.' });
      return;
    }
    handleDbError(res, error, 'Bo‘lim yaratishda xatolik yuz berdi.');
  }
});

app.put('/api/departments/:id', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri bo‘lim ID.' });
      return;
    }
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(100),
        description: z.string().trim().max(300).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Ma‘lumotlar noto‘g‘ri kiritilgan.' });
      return;
    }

    const prev = await db.select().from(departments).where(eq(departments.id, id)).limit(1);
    if (prev.length === 0) {
      res.status(404).json({ error: 'Bo‘lim topilmadi.' });
      return;
    }

    const updated = await db
      .update(departments)
      .set({ name: parsed.data.name, description: parsed.data.description ?? '' })
      .where(eq(departments.id, id))
      .returning();

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'department_update',
      entityType: 'department',
      entityId: id,
      note: `Bo‘lim yangilandi: ${updated[0].name}`,
      previousData: prev[0],
      newData: updated[0],
    });

    res.json({ department: updated[0] });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;
    if (code === '23505') {
      res.status(409).json({ error: 'Bu nomli bo‘lim allaqachon mavjud.' });
      return;
    }
    handleDbError(res, error, 'Bo‘limni yangilashda xatolik yuz berdi.');
  }
});

app.delete('/api/departments/:id', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri bo‘lim ID.' });
      return;
    }
    const deleted = await db.delete(departments).where(eq(departments.id, id)).returning();
    if (deleted.length === 0) {
      res.status(404).json({ error: 'Bo‘lim topilmadi.' });
      return;
    }

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'department_delete',
      entityType: 'department',
      entityId: id,
      note: `Bo‘lim o‘chirildi: ${deleted[0].name}`,
      previousData: deleted[0],
    });

    res.json({ ok: true });
  } catch (error) {
    handleDbError(res, error, 'Bo‘limni o‘chirishda xatolik yuz berdi.');
  }
});

// Work Schedules CRUD
app.get('/api/schedules', requireAuth, async (_req: AuthRequest, res) => {
  try {
    await ensureDefaultSchedule();
    const rows = await db.select().from(workSchedules).orderBy(desc(workSchedules.isDefault), workSchedules.name);
    const counts = await db
      .select({ workScheduleId: employees.workScheduleId, cnt: count() })
      .from(employees)
      .groupBy(employees.workScheduleId);
    const countMap = new Map(counts.map((c) => [c.workScheduleId, Number(c.cnt)]));

    res.json({
      schedules: rows.map((s) => ({
        ...s,
        employeeCount: countMap.get(s.id) ?? 0,
      })),
    });
  } catch (error) {
    handleDbError(res, error, 'Ish grafiklarini yuklashda xatolik yuz berdi.');
  }
});

app.post('/api/schedules', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(120),
        description: z.string().trim().max(300).optional(),
        weeklyConfig: weeklyConfigSchema,
        graceMinutes: z.number().int().min(0).max(120).default(10),
        isDefault: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Ish grafigi ma‘lumotlari noto‘g‘ri.' });
      return;
    }

    if (parsed.data.isDefault) {
      await db.update(workSchedules).set({ isDefault: false });
    }

    const inserted = await db
      .insert(workSchedules)
      .values({
        name: parsed.data.name,
        description: parsed.data.description ?? '',
        weeklyConfig: parsed.data.weeklyConfig as WeeklyScheduleConfig,
        graceMinutes: parsed.data.graceMinutes,
        isDefault: parsed.data.isDefault ?? false,
      })
      .returning();

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'schedule_create',
      entityType: 'work_schedule',
      entityId: inserted[0].id,
      note: `Ish grafigi yaratildi: ${inserted[0].name}`,
      newData: inserted[0],
    });

    res.status(201).json({ schedule: { ...inserted[0], employeeCount: 0 } });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;
    if (code === '23505') {
      res.status(409).json({ error: 'Bu nomli ish grafigi allaqachon mavjud.' });
      return;
    }
    handleDbError(res, error, 'Ish grafigini yaratishda xatolik yuz berdi.');
  }
});

app.put('/api/schedules/:id', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri grafik ID.' });
      return;
    }
    const parsed = z
      .object({
        name: z.string().trim().min(2).max(120),
        description: z.string().trim().max(300).optional(),
        weeklyConfig: weeklyConfigSchema,
        graceMinutes: z.number().int().min(0).max(120),
        isDefault: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Ish grafigi ma‘lumotlari noto‘g‘ri.' });
      return;
    }

    const prev = await db.select().from(workSchedules).where(eq(workSchedules.id, id)).limit(1);
    if (prev.length === 0) {
      res.status(404).json({ error: 'Ish grafigi topilmadi.' });
      return;
    }

    if (parsed.data.isDefault) {
      await db.update(workSchedules).set({ isDefault: false });
    }

    const updated = await db
      .update(workSchedules)
      .set({
        name: parsed.data.name,
        description: parsed.data.description ?? '',
        weeklyConfig: parsed.data.weeklyConfig as WeeklyScheduleConfig,
        graceMinutes: parsed.data.graceMinutes,
        isDefault: parsed.data.isDefault ?? prev[0].isDefault,
        updatedAt: new Date(),
      })
      .where(eq(workSchedules.id, id))
      .returning();

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'schedule_update',
      entityType: 'work_schedule',
      entityId: id,
      note: `Ish grafigi yangilandi: ${updated[0].name}`,
      previousData: prev[0],
      newData: updated[0],
    });

    res.json({ schedule: updated[0] });
  } catch (error) {
    handleDbError(res, error, 'Ish grafigini yangilashda xatolik yuz berdi.');
  }
});

app.delete('/api/schedules/:id', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri grafik ID.' });
      return;
    }
    const deleted = await db.delete(workSchedules).where(eq(workSchedules.id, id)).returning();
    if (deleted.length === 0) {
      res.status(404).json({ error: 'Ish grafigi topilmadi.' });
      return;
    }
    await writeAuditLog({
      actor: req.dbUser!,
      action: 'schedule_delete',
      entityType: 'work_schedule',
      entityId: id,
      note: `Ish grafigi o‘chirildi: ${deleted[0].name}`,
      previousData: deleted[0],
    });
    res.json({ ok: true });
  } catch (error) {
    handleDbError(res, error, 'Ish grafigini o‘chirishda xatolik yuz berdi.');
  }
});

// Employees CRUD
app.get('/api/employees', requireAuth, async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select({
        id: employees.id,
        employeeCode: employees.employeeCode,
        firstName: employees.firstName,
        lastName: employees.lastName,
        phone: employees.phone,
        position: employees.position,
        departmentId: employees.departmentId,
        departmentName: departments.name,
        workScheduleId: employees.workScheduleId,
        workScheduleName: workSchedules.name,
        customStartTime: employees.customStartTime,
        customEndTime: employees.customEndTime,
        customBreakMinutes: employees.customBreakMinutes,
        status: employees.status,
        consentSigned: employees.consentSigned,
        consentSignedAt: employees.consentSignedAt,
        notes: employees.notes,
        faceProfileId: faceProfiles.id,
        faceSampleCount: faceProfiles.sampleCount,
        faceQualityScore: faceProfiles.qualityScore,
        faceEnrolledAt: faceProfiles.updatedAt,
        createdAt: employees.createdAt,
        updatedAt: employees.updatedAt,
      })
      .from(employees)
      .leftJoin(departments, eq(employees.departmentId, departments.id))
      .leftJoin(workSchedules, eq(employees.workScheduleId, workSchedules.id))
      .leftJoin(faceProfiles, eq(employees.id, faceProfiles.employeeId))
      .orderBy(desc(employees.createdAt));

    res.json({
      employees: rows.map((r) => ({
        id: r.id,
        employeeCode: r.employeeCode,
        firstName: r.firstName,
        lastName: r.lastName,
        phone: r.phone,
        position: r.position,
        departmentId: r.departmentId,
        departmentName: r.departmentName,
        workScheduleId: r.workScheduleId,
        workScheduleName: r.workScheduleName,
        customStartTime: r.customStartTime,
        customEndTime: r.customEndTime,
        customBreakMinutes: r.customBreakMinutes,
        status: r.status,
        consentSigned: r.consentSigned,
        consentSignedAt: r.consentSignedAt,
        notes: r.notes ?? '',
        hasFaceProfile: Boolean(r.faceProfileId),
        faceSampleCount: r.faceSampleCount ?? 0,
        faceQualityScore: r.faceQualityScore,
        faceEnrolledAt: r.faceEnrolledAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      })),
    });
  } catch (error) {
    handleDbError(res, error, 'Xodimlarni yuklashda xatolik yuz berdi.');
  }
});

app.get('/api/employees/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri xodim ID.' });
      return;
    }

    const rows = await db
      .select({
        id: employees.id,
        employeeCode: employees.employeeCode,
        firstName: employees.firstName,
        lastName: employees.lastName,
        phone: employees.phone,
        position: employees.position,
        departmentId: employees.departmentId,
        departmentName: departments.name,
        workScheduleId: employees.workScheduleId,
        workScheduleName: workSchedules.name,
        customStartTime: employees.customStartTime,
        customEndTime: employees.customEndTime,
        customBreakMinutes: employees.customBreakMinutes,
        status: employees.status,
        consentSigned: employees.consentSigned,
        consentSignedAt: employees.consentSignedAt,
        notes: employees.notes,
        faceProfileId: faceProfiles.id,
        faceSampleCount: faceProfiles.sampleCount,
        faceQualityScore: faceProfiles.qualityScore,
        faceEnrolledAt: faceProfiles.updatedAt,
        createdAt: employees.createdAt,
        updatedAt: employees.updatedAt,
      })
      .from(employees)
      .leftJoin(departments, eq(employees.departmentId, departments.id))
      .leftJoin(workSchedules, eq(employees.workScheduleId, workSchedules.id))
      .leftJoin(faceProfiles, eq(employees.id, faceProfiles.employeeId))
      .where(eq(employees.id, id))
      .limit(1);

    if (rows.length === 0) {
      res.status(404).json({ error: 'Xodim topilmadi.' });
      return;
    }

    const r = rows[0];
    const today = getTashkentDateString();
    const pastDt = new Date(`${today}T12:00:00Z`);
    pastDt.setUTCDate(pastDt.getUTCDate() - 30);
    const recentAttendance = await buildAttendanceItems({
      startDate: pastDt.toISOString().slice(0, 10),
      endDate: today,
      employeeId: id,
    });

    res.json({
      employee: {
        id: r.id,
        employeeCode: r.employeeCode,
        firstName: r.firstName,
        lastName: r.lastName,
        phone: r.phone,
        position: r.position,
        departmentId: r.departmentId,
        departmentName: r.departmentName,
        workScheduleId: r.workScheduleId,
        workScheduleName: r.workScheduleName,
        customStartTime: r.customStartTime,
        customEndTime: r.customEndTime,
        customBreakMinutes: r.customBreakMinutes,
        status: r.status,
        consentSigned: r.consentSigned,
        consentSignedAt: r.consentSignedAt,
        notes: r.notes ?? '',
        hasFaceProfile: Boolean(r.faceProfileId),
        faceSampleCount: r.faceSampleCount ?? 0,
        faceQualityScore: r.faceQualityScore,
        faceEnrolledAt: r.faceEnrolledAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      },
      recentAttendance,
    });
  } catch (error) {
    handleDbError(res, error, 'Xodim profilini yuklashda xatolik yuz berdi.');
  }
});

const employeeBodySchema = z.object({
  firstName: z.string().trim().min(2).max(80),
  lastName: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(7).max(30),
  position: z.string().trim().min(2).max(100),
  departmentId: z.number().int().positive().nullable().optional(),
  workScheduleId: z.number().int().positive().nullable().optional(),
  customStartTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional()
    .or(z.literal('')),
  customEndTime: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .nullable()
    .optional()
    .or(z.literal('')),
  customBreakMinutes: z.number().int().min(0).max(240).nullable().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  consentSigned: z.boolean().optional(),
  notes: z.string().trim().max(500).optional(),
});

app.post('/api/employees', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthRequest, res) => {
  try {
    const parsed = employeeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Xodim ma‘lumotlari noto‘g‘ri yoki to‘liq kiritilmagan.' });
      return;
    }

    const defaultScheduleId = await ensureDefaultSchedule();
    const randomCode = `EMP-${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 90 + 10)}`;

    const inserted = await db
      .insert(employees)
      .values({
        employeeCode: randomCode,
        firstName: parsed.data.firstName,
        lastName: parsed.data.lastName,
        phone: parsed.data.phone,
        position: parsed.data.position,
        departmentId: parsed.data.departmentId ?? null,
        workScheduleId: parsed.data.workScheduleId ?? defaultScheduleId,
        customStartTime: parsed.data.customStartTime ? parsed.data.customStartTime : null,
        customEndTime: parsed.data.customEndTime ? parsed.data.customEndTime : null,
        customBreakMinutes: parsed.data.customBreakMinutes ?? null,
        status: parsed.data.status ?? 'active',
        consentSigned: parsed.data.consentSigned ?? false,
        consentSignedAt: parsed.data.consentSigned ? new Date() : null,
        notes: parsed.data.notes ?? '',
      })
      .returning();

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'employee_create',
      entityType: 'employee',
      entityId: inserted[0].id,
      note: `Yangi xodim qo‘shildi: ${inserted[0].firstName} ${inserted[0].lastName}`,
      newData: inserted[0],
    });

    res.status(201).json({ employee: inserted[0] });
  } catch (error) {
    handleDbError(res, error, 'Xodim qo‘shishda xatolik yuz berdi.');
  }
});

app.put('/api/employees/:id', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri xodim ID.' });
      return;
    }
    const parsed = employeeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Xodim ma‘lumotlari noto‘g‘ri.' });
      return;
    }

    const prevRows = await db.select().from(employees).where(eq(employees.id, id)).limit(1);
    if (prevRows.length === 0) {
      res.status(404).json({ error: 'Xodim topilmadi.' });
      return;
    }
    const prev = prevRows[0];

    const updated = await db
      .update(employees)
      .set({
        firstName: parsed.data.firstName,
        lastName: parsed.data.lastName,
        phone: parsed.data.phone,
        position: parsed.data.position,
        departmentId: parsed.data.departmentId ?? null,
        workScheduleId: parsed.data.workScheduleId ?? prev.workScheduleId,
        customStartTime: parsed.data.customStartTime ? parsed.data.customStartTime : null,
        customEndTime: parsed.data.customEndTime ? parsed.data.customEndTime : null,
        customBreakMinutes:
          parsed.data.customBreakMinutes !== undefined ? parsed.data.customBreakMinutes : null,
        status: parsed.data.status ?? prev.status,
        consentSigned: parsed.data.consentSigned ?? prev.consentSigned,
        consentSignedAt:
          parsed.data.consentSigned && !prev.consentSignedAt
            ? new Date()
            : parsed.data.consentSigned
              ? prev.consentSignedAt
              : null,
        notes: parsed.data.notes ?? prev.notes,
        updatedAt: new Date(),
      })
      .where(eq(employees.id, id))
      .returning();

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'employee_update',
      entityType: 'employee',
      entityId: id,
      note: `Xodim tahrirlandi: ${updated[0].firstName} ${updated[0].lastName}`,
      previousData: prev,
      newData: updated[0],
    });

    res.json({ employee: updated[0] });
  } catch (error) {
    handleDbError(res, error, 'Xodimni yangilashda xatolik yuz berdi.');
  }
});

app.delete('/api/employees/:id', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri xodim ID.' });
      return;
    }
    const deleted = await db.delete(employees).where(eq(employees.id, id)).returning();
    if (deleted.length === 0) {
      res.status(404).json({ error: 'Xodim topilmadi.' });
      return;
    }

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'employee_delete',
      entityType: 'employee',
      entityId: id,
      note: `Xodim o‘chirildi: ${deleted[0].firstName} ${deleted[0].lastName}`,
      previousData: deleted[0],
    });

    res.json({ ok: true });
  } catch (error) {
    handleDbError(res, error, 'Xodimni o‘chirishda xatolik yuz berdi.');
  }
});

// Face ID Enrollment (Stores ONLY AES-256-GCM encrypted 128-D descriptors, zero raw photos)
app.post('/api/face/enroll', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        employeeId: z.number().int().positive(),
        descriptors: z.array(descriptorSchema).min(1).max(5),
        qualityScore: z.number().min(0).max(1).default(0.85),
        consentConfirmed: z.literal(true),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: 'Biometrik rozilik va haqiqiy 128 o‘lchamli yuz deskriptorlari talab qilinadi.',
      });
      return;
    }

    const empRows = await db
      .select()
      .from(employees)
      .where(eq(employees.id, parsed.data.employeeId))
      .limit(1);
    if (empRows.length === 0) {
      res.status(404).json({ error: 'Xodim topilmadi.' });
      return;
    }

    const average = computeAverageDescriptor(parsed.data.descriptors);
    const payloadToEncrypt = [...parsed.data.descriptors, average];
    const encrypted = encryptDescriptorData(payloadToEncrypt);

    await db
      .update(employees)
      .set({
        consentSigned: true,
        consentSignedAt: empRows[0].consentSignedAt ?? new Date(),
        updatedAt: new Date(),
      })
      .where(eq(employees.id, parsed.data.employeeId));

    const upserted = await db
      .insert(faceProfiles)
      .values({
        employeeId: parsed.data.employeeId,
        encryptedDescriptor: encrypted.ciphertext,
        descriptorIv: encrypted.iv,
        descriptorTag: encrypted.tag,
        sampleCount: parsed.data.descriptors.length,
        modelVersion: 'face-api-ssd-128d-v1',
        qualityScore: parsed.data.qualityScore,
        enrolledByUid: req.dbUser!.uid,
      })
      .onConflictDoUpdate({
        target: faceProfiles.employeeId,
        set: {
          encryptedDescriptor: encrypted.ciphertext,
          descriptorIv: encrypted.iv,
          descriptorTag: encrypted.tag,
          sampleCount: parsed.data.descriptors.length,
          qualityScore: parsed.data.qualityScore,
          enrolledByUid: req.dbUser!.uid,
          updatedAt: new Date(),
        },
      })
      .returning({
        id: faceProfiles.id,
        employeeId: faceProfiles.employeeId,
        sampleCount: faceProfiles.sampleCount,
        qualityScore: faceProfiles.qualityScore,
        updatedAt: faceProfiles.updatedAt,
      });

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'face_enroll',
      entityType: 'face_profile',
      entityId: upserted[0].id,
      note: `${empRows[0].firstName} ${empRows[0].lastName} uchun shifrlangan Face ID profili ro‘yxatga olindi (${parsed.data.descriptors.length} ta namuna).`,
      newData: { employeeId: parsed.data.employeeId, sampleCount: parsed.data.descriptors.length },
    });

    res.json({ ok: true, profile: upserted[0] });
  } catch (error) {
    handleDbError(res, error, 'Face ID profilini saqlashda xatolik yuz berdi.');
  }
});

app.delete('/api/face/:employeeId', requireAuth, requireRole(['admin', 'hr_manager']), async (req: AuthRequest, res) => {
  try {
    const employeeId = parsePositiveInt(req.params.employeeId);
    if (!employeeId) {
      res.status(400).json({ error: 'Noto‘g‘ri xodim ID.' });
      return;
    }

    const deleted = await db
      .delete(faceProfiles)
      .where(eq(faceProfiles.employeeId, employeeId))
      .returning({ id: faceProfiles.id });
    if (deleted.length === 0) {
      res.status(404).json({ error: 'Biometrik profil topilmadi.' });
      return;
    }

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'face_delete',
      entityType: 'face_profile',
      entityId: deleted[0].id,
      note: `Xodim (ID: ${employeeId}) Face ID ma‘lumotlari o‘chirildi.`,
    });

    res.json({ ok: true });
  } catch (error) {
    handleDbError(res, error, 'Face ID profilini o‘chirishda xatolik yuz berdi.');
  }
});

// Face ID Recognition & Attendance Recording (Server-side encrypted descriptor matching)
app.post('/api/face/recognize', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        descriptor: descriptorSchema,
        livenessVerified: z.boolean(),
        mode: z.enum(['auto', 'check_in', 'check_out']).default('auto'),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Yaroqli 128 o‘lchamli yuz deskriptori yuborilmadi.' });
      return;
    }

    if (!parsed.data.livenessVerified) {
      res.status(400).json({
        error: 'Jonlilik tekshiruvi (Liveness detection) tasdiqlanmadi. Iltimos, ko‘zingizni pirpirating yoki boshingizni biroz buring.',
      });
      return;
    }

    const profiles = await db
      .select({
        profileId: faceProfiles.id,
        encryptedDescriptor: faceProfiles.encryptedDescriptor,
        descriptorIv: faceProfiles.descriptorIv,
        descriptorTag: faceProfiles.descriptorTag,
        employeeId: employees.id,
        employeeCode: employees.employeeCode,
        firstName: employees.firstName,
        lastName: employees.lastName,
        position: employees.position,
        status: employees.status,
        departmentName: departments.name,
        workScheduleId: employees.workScheduleId,
        customStartTime: employees.customStartTime,
        customEndTime: employees.customEndTime,
        customBreakMinutes: employees.customBreakMinutes,
      })
      .from(faceProfiles)
      .innerJoin(employees, eq(faceProfiles.employeeId, employees.id))
      .leftJoin(departments, eq(employees.departmentId, departments.id))
      .where(eq(employees.status, 'active'));

    if (profiles.length === 0) {
      res.json({
        matched: false,
        action: 'unknown',
        message: 'Bazaga birorta ham faol Face ID profili ro‘yxatga olinmagan.',
      });
      return;
    }

    let bestMatch: (typeof profiles)[number] | null = null;
    let bestDistance = Infinity;

    for (const profile of profiles) {
      try {
        const storedVectors = decryptDescriptorData({
          ciphertext: profile.encryptedDescriptor,
          iv: profile.descriptorIv,
          tag: profile.descriptorTag,
        });
        for (const vec of storedVectors) {
          const dist = euclideanDistance(parsed.data.descriptor, vec);
          if (dist < bestDistance) {
            bestDistance = dist;
            bestMatch = profile;
          }
        }
      } catch (err) {
        console.error(`Descriptor decrypt failed for employee ${profile.employeeId}:`, err);
      }
    }

    if (!bestMatch || bestDistance > FACE_MATCH_THRESHOLD) {
      await writeAuditLog({
        actor: req.dbUser!,
        action: 'unknown_face_alert',
        entityType: 'face_terminal',
        note: `Noma'lum shaxs aniqlandi (eng yaqin masofa: ${Number.isFinite(bestDistance) ? bestDistance.toFixed(3) : '—'}).`,
        newData: { distance: Number.isFinite(bestDistance) ? Number(bestDistance.toFixed(4)) : null },
      });

      res.json({
        matched: false,
        action: 'unknown',
        distance: Number.isFinite(bestDistance) ? Number(bestDistance.toFixed(4)) : undefined,
        message: 'Noma‘lum shaxs! Yuz bazadagi xodimlardan birortasiga mos kelmadi.',
      });
      return;
    }

    const confidence = Math.max(0, Math.min(1, 1 - bestDistance));
    const now = new Date();
    const today = getTashkentDateString(now);

    const schedRows = bestMatch.workScheduleId
      ? await db
          .select()
          .from(workSchedules)
          .where(eq(workSchedules.id, bestMatch.workScheduleId))
          .limit(1)
      : [];
    const schedule = schedRows[0];

    const existingRows = await db
      .select()
      .from(attendanceRecords)
      .where(
        and(eq(attendanceRecords.employeeId, bestMatch.employeeId), eq(attendanceRecords.workDate, today)),
      )
      .limit(1);

    const existing = existingRows[0];
    const fullName = `${bestMatch.firstName} ${bestMatch.lastName}`;
    const employeeInfo = {
      id: bestMatch.employeeId,
      employeeCode: bestMatch.employeeCode,
      fullName,
      position: bestMatch.position,
      departmentName: bestMatch.departmentName,
    };

    // Determine action & prevent duplicate recordings
    if (!existing || !existing.checkInAt) {
      if (parsed.data.mode === 'check_out') {
        res.json({
          matched: true,
          action: 'duplicate_blocked',
          distance: Number(bestDistance.toFixed(4)),
          confidence: Number(confidence.toFixed(3)),
          employee: employeeInfo,
          message: `${fullName} hali bugun kirish qayd etmagan. Avval kirish (Check-in) qayd etilishi kerak.`,
        });
        return;
      }

      const metrics = calculateAttendanceMetrics({
        workDate: today,
        checkInAt: now,
        checkOutAt: null,
        weeklyConfig: schedule?.weeklyConfig,
        graceMinutes: schedule?.graceMinutes ?? 10,
        customStartTime: bestMatch.customStartTime,
        customEndTime: bestMatch.customEndTime,
        customBreakMinutes: bestMatch.customBreakMinutes,
      });

      const saved = await db
        .insert(attendanceRecords)
        .values({
          employeeId: bestMatch.employeeId,
          workDate: today,
          checkInAt: now,
          checkOutAt: null,
          workedMinutes: metrics.workedMinutes,
          lateMinutes: metrics.lateMinutes,
          earlyLeaveMinutes: metrics.earlyLeaveMinutes,
          overtimeMinutes: metrics.overtimeMinutes,
          breakMinutes: metrics.breakMinutes,
          status: metrics.status,
          source: 'face_id',
          livenessVerified: true,
          matchConfidence: Number(confidence.toFixed(3)),
        })
        .onConflictDoUpdate({
          target: [attendanceRecords.employeeId, attendanceRecords.workDate],
          set: {
            checkInAt: now,
            workedMinutes: metrics.workedMinutes,
            lateMinutes: metrics.lateMinutes,
            earlyLeaveMinutes: metrics.earlyLeaveMinutes,
            overtimeMinutes: metrics.overtimeMinutes,
            breakMinutes: metrics.breakMinutes,
            status: metrics.status,
            source: 'face_id',
            livenessVerified: true,
            matchConfidence: Number(confidence.toFixed(3)),
            updatedAt: new Date(),
          },
        })
        .returning();

      await writeAuditLog({
        actor: req.dbUser!,
        action: 'face_check_in',
        entityType: 'attendance',
        entityId: saved[0].id,
        note: `${fullName} Face ID orqali ishga keldi${metrics.lateMinutes > 0 ? ` (${metrics.lateMinutes} daq kechikish)` : ''}.`,
        newData: saved[0],
      });

      res.json({
        matched: true,
        action: 'check_in',
        distance: Number(bestDistance.toFixed(4)),
        confidence: Number(confidence.toFixed(3)),
        employee: employeeInfo,
        record: saved[0],
        message:
          metrics.lateMinutes > 0
            ? `${fullName} — Kirish qayd etildi (${metrics.lateMinutes} daqiqa kechikish).`
            : `${fullName} — Xush kelibsiz! Kirish o‘z vaqtida qayd etildi.`,
      });
      return;
    }

    // Already checked in today
    if (existing.checkOutAt) {
      res.json({
        matched: true,
        action: 'already_completed',
        distance: Number(bestDistance.toFixed(4)),
        confidence: Number(confidence.toFixed(3)),
        employee: employeeInfo,
        record: existing,
        message: `${fullName} uchun bugungi kirish va chiqish allaqachon qayd etilgan.`,
      });
      return;
    }

    if (parsed.data.mode === 'check_in') {
      res.json({
        matched: true,
        action: 'duplicate_blocked',
        distance: Number(bestDistance.toFixed(4)),
        confidence: Number(confidence.toFixed(3)),
        employee: employeeInfo,
        record: existing,
        message: `${fullName} bugun allaqachon ishga kelgan. Takroriy kirish cheklangan.`,
      });
      return;
    }

    const elapsedMs = now.getTime() - existing.checkInAt.getTime();
    if (elapsedMs < DUPLICATE_COOLDOWN_MS) {
      const waitSec = Math.ceil((DUPLICATE_COOLDOWN_MS - elapsedMs) / 1000);
      res.json({
        matched: true,
        action: 'duplicate_blocked',
        distance: Number(bestDistance.toFixed(4)),
        confidence: Number(confidence.toFixed(3)),
        employee: employeeInfo,
        record: existing,
        message: `Takroriy qayd cheklandi: ${fullName} hozirgina kirgan. Chiqish uchun ${Math.ceil(waitSec / 60)} daqiqa kuting.`,
      });
      return;
    }

    const metrics = calculateAttendanceMetrics({
      workDate: today,
      checkInAt: existing.checkInAt,
      checkOutAt: now,
      weeklyConfig: schedule?.weeklyConfig,
      graceMinutes: schedule?.graceMinutes ?? 10,
      customStartTime: bestMatch.customStartTime,
      customEndTime: bestMatch.customEndTime,
      customBreakMinutes: bestMatch.customBreakMinutes,
    });

    const updated = await db
      .update(attendanceRecords)
      .set({
        checkOutAt: now,
        workedMinutes: metrics.workedMinutes,
        lateMinutes: metrics.lateMinutes,
        earlyLeaveMinutes: metrics.earlyLeaveMinutes,
        overtimeMinutes: metrics.overtimeMinutes,
        breakMinutes: metrics.breakMinutes,
        status: metrics.status,
        livenessVerified: true,
        matchConfidence: Number(confidence.toFixed(3)),
        updatedAt: new Date(),
      })
      .where(eq(attendanceRecords.id, existing.id))
      .returning();

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'face_check_out',
      entityType: 'attendance',
      entityId: updated[0].id,
      note: `${fullName} Face ID orqali ishdan chiqdi (${metrics.workedMinutes} daqiqa ishladi).`,
      previousData: existing,
      newData: updated[0],
    });

    res.json({
      matched: true,
      action: 'check_out',
      distance: Number(bestDistance.toFixed(4)),
      confidence: Number(confidence.toFixed(3)),
      employee: employeeInfo,
      record: updated[0],
      message: `${fullName} — Chiqish qayd etildi. Xayrli kech!`,
    });
  } catch (error) {
    handleDbError(res, error, 'Face ID tekshiruvida server xatoligi yuz berdi.');
  }
});

// Attendance records listing
app.get('/api/attendance', requireAuth, async (req: AuthRequest, res) => {
  try {
    const today = getTashkentDateString();
    const startDate = isValidDateString(req.query.startDate)
      ? req.query.startDate
      : isValidDateString(req.query.date)
        ? req.query.date
        : today;
    const endDate = isValidDateString(req.query.endDate)
      ? req.query.endDate
      : isValidDateString(req.query.date)
        ? req.query.date
        : today;
    const departmentId = req.query.departmentId ? parsePositiveInt(req.query.departmentId) : null;
    const employeeId = req.query.employeeId ? parsePositiveInt(req.query.employeeId) : null;
    const status = typeof req.query.status === 'string' ? req.query.status : null;

    const records = await buildAttendanceItems({
      startDate,
      endDate,
      departmentId,
      employeeId,
      status,
    });

    res.json({ records });
  } catch (error) {
    handleDbError(res, error, 'Davomat yozuvlarini yuklashda xatolik yuz berdi.');
  }
});

// Manual attendance correction (Admin only, mandatory comment + full audit log)
app.post('/api/attendance/manual', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        employeeId: z.number().int().positive(),
        workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        checkInTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional().or(z.literal('')),
        checkOutTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional().or(z.literal('')),
        status: z.enum(['present', 'late', 'absent', 'excused', 'day_off']).optional(),
        note: z.string().trim().min(5, 'Qo‘lda tuzatish uchun kamida 5 ta belgidan iborat izoh majburiy.').max(500),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Ma‘lumotlar noto‘g‘ri kiritilgan.',
      });
      return;
    }

    const empRows = await db
      .select()
      .from(employees)
      .where(eq(employees.id, parsed.data.employeeId))
      .limit(1);
    if (empRows.length === 0) {
      res.status(404).json({ error: 'Xodim topilmadi.' });
      return;
    }
    const emp = empRows[0];

    const schedRows = emp.workScheduleId
      ? await db
          .select()
          .from(workSchedules)
          .where(eq(workSchedules.id, emp.workScheduleId))
          .limit(1)
      : [];
    const schedule = schedRows[0];

    // Asia/Tashkent is UTC+05:00
    const checkInAt = parsed.data.checkInTime
      ? new Date(`${parsed.data.workDate}T${parsed.data.checkInTime}:00+05:00`)
      : null;
    const checkOutAt = parsed.data.checkOutTime
      ? new Date(`${parsed.data.workDate}T${parsed.data.checkOutTime}:00+05:00`)
      : null;

    if (checkInAt && checkOutAt && checkOutAt.getTime() < checkInAt.getTime()) {
      res.status(400).json({ error: 'Chiqish vaqti kirish vaqtidan oldin bo‘lishi mumkin emas.' });
      return;
    }

    const metrics = calculateAttendanceMetrics({
      workDate: parsed.data.workDate,
      checkInAt,
      checkOutAt,
      weeklyConfig: schedule?.weeklyConfig,
      graceMinutes: schedule?.graceMinutes ?? 10,
      customStartTime: emp.customStartTime,
      customEndTime: emp.customEndTime,
      customBreakMinutes: emp.customBreakMinutes,
    });

    const prevRows = await db
      .select()
      .from(attendanceRecords)
      .where(
        and(
          eq(attendanceRecords.employeeId, parsed.data.employeeId),
          eq(attendanceRecords.workDate, parsed.data.workDate),
        ),
      )
      .limit(1);
    const prev = prevRows[0] ?? null;

    const finalStatus =
      parsed.data.status === 'excused' || parsed.data.status === 'day_off'
        ? parsed.data.status
        : !checkInAt
          ? (parsed.data.status ?? metrics.status)
          : metrics.status;

    const saved = await db
      .insert(attendanceRecords)
      .values({
        employeeId: parsed.data.employeeId,
        workDate: parsed.data.workDate,
        checkInAt,
        checkOutAt,
        workedMinutes: metrics.workedMinutes,
        lateMinutes: finalStatus === 'excused' || finalStatus === 'day_off' ? 0 : metrics.lateMinutes,
        earlyLeaveMinutes:
          finalStatus === 'excused' || finalStatus === 'day_off' ? 0 : metrics.earlyLeaveMinutes,
        overtimeMinutes: metrics.overtimeMinutes,
        breakMinutes: metrics.breakMinutes,
        status: finalStatus,
        source: 'manual',
        livenessVerified: false,
        manualNote: parsed.data.note,
        modifiedByUid: req.dbUser!.uid,
      })
      .onConflictDoUpdate({
        target: [attendanceRecords.employeeId, attendanceRecords.workDate],
        set: {
          checkInAt,
          checkOutAt,
          workedMinutes: metrics.workedMinutes,
          lateMinutes: finalStatus === 'excused' || finalStatus === 'day_off' ? 0 : metrics.lateMinutes,
          earlyLeaveMinutes:
            finalStatus === 'excused' || finalStatus === 'day_off' ? 0 : metrics.earlyLeaveMinutes,
          overtimeMinutes: metrics.overtimeMinutes,
          breakMinutes: metrics.breakMinutes,
          status: finalStatus,
          source: 'manual',
          manualNote: parsed.data.note,
          modifiedByUid: req.dbUser!.uid,
          updatedAt: new Date(),
        },
      })
      .returning();

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'attendance_manual_override',
      entityType: 'attendance',
      entityId: saved[0].id,
      note: `${emp.firstName} ${emp.lastName} (${parsed.data.workDate}) qo‘lda tuzatildi: ${parsed.data.note}`,
      previousData: prev,
      newData: saved[0],
    });

    res.json({ record: saved[0] });
  } catch (error) {
    handleDbError(res, error, 'Davomatni qo‘lda tuzatishda xatolik yuz berdi.');
  }
});

// Reports Summary
app.get('/api/reports/summary', requireAuth, async (req: AuthRequest, res) => {
  try {
    const today = getTashkentDateString();
    const startDate = isValidDateString(req.query.startDate) ? req.query.startDate : today.slice(0, 8) + '01';
    const endDate = isValidDateString(req.query.endDate) ? req.query.endDate : today;
    const departmentId = req.query.departmentId ? parsePositiveInt(req.query.departmentId) : null;

    const [empRows, deptRows, schedRows, records] = await Promise.all([
      db.select().from(employees).orderBy(employees.lastName, employees.firstName),
      db.select().from(departments),
      db.select().from(workSchedules),
      db
        .select()
        .from(attendanceRecords)
        .where(and(gte(attendanceRecords.workDate, startDate), lte(attendanceRecords.workDate, endDate))),
    ]);

    const deptMap = new Map(deptRows.map((d) => [d.id, d.name]));
    const schedMap = new Map(schedRows.map((s) => [s.id, s]));
    const dates = listDatesInRange(startDate, endDate);

    const recordMap = new Map<string, (typeof records)[number]>();
    for (const r of records) {
      recordMap.set(`${r.employeeId}:${r.workDate}`, r);
    }

    const filteredEmployees = departmentId
      ? empRows.filter((e) => e.departmentId === departmentId)
      : empRows;

    const summary = filteredEmployees.map((emp) => {
      const sched = emp.workScheduleId ? schedMap.get(emp.workScheduleId) : undefined;
      let totalWorkDays = 0;
      let presentDays = 0;
      let absentDays = 0;
      let lateCount = 0;
      let totalLateMinutes = 0;
      let totalEarlyLeaveMinutes = 0;
      let totalWorkedMinutes = 0;
      let totalOvertimeMinutes = 0;

      for (const d of dates) {
        const dayCfg = resolveDaySchedule(
          sched?.weeklyConfig ?? DEFAULT_WEEKLY_SCHEDULE,
          d,
          emp.customStartTime,
          emp.customEndTime,
          emp.customBreakMinutes,
        );
        const rec = recordMap.get(`${emp.id}:${d}`);
        if (dayCfg.active) {
          totalWorkDays++;
          if (rec && rec.checkInAt) {
            presentDays++;
            if (rec.status === 'late' || rec.lateMinutes > 0) {
              lateCount++;
              totalLateMinutes += rec.lateMinutes;
            }
            totalEarlyLeaveMinutes += rec.earlyLeaveMinutes;
            totalWorkedMinutes += rec.workedMinutes;
            totalOvertimeMinutes += rec.overtimeMinutes;
          } else if (rec?.status !== 'excused') {
            absentDays++;
          }
        } else if (rec && rec.checkInAt) {
          totalWorkedMinutes += rec.workedMinutes;
          totalOvertimeMinutes += rec.overtimeMinutes;
        }
      }

      const attendanceRate =
        totalWorkDays > 0 ? Math.round((presentDays / totalWorkDays) * 100) : 0;

      return {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        fullName: `${emp.firstName} ${emp.lastName}`,
        position: emp.position,
        departmentName: emp.departmentId ? (deptMap.get(emp.departmentId) ?? 'Bo‘limsiz') : 'Bo‘limsiz',
        scheduleName: sched?.name ?? 'Standart grafik',
        totalWorkDays,
        presentDays,
        absentDays,
        lateCount,
        totalLateMinutes,
        totalEarlyLeaveMinutes,
        totalWorkedMinutes,
        totalOvertimeMinutes,
        attendanceRate,
      };
    });

    res.json({
      startDate,
      endDate,
      summary,
      detailedRecords: await buildAttendanceItems({ startDate, endDate, departmentId }),
    });
  } catch (error) {
    handleDbError(res, error, 'Hisobotlarni shakllantirishda xatolik yuz berdi.');
  }
});

// Audit Logs (Admin only)
app.get('/api/audit-logs', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const action = typeof req.query.action === 'string' && req.query.action.trim() ? req.query.action.trim() : null;
    const rows = action
      ? await db
          .select()
          .from(auditLogs)
          .where(eq(auditLogs.action, action))
          .orderBy(desc(auditLogs.createdAt))
          .limit(200)
      : await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(200);
    res.json({ logs: rows });
  } catch (error) {
    handleDbError(res, error, 'Audit jurnalini yuklashda xatolik yuz berdi.');
  }
});

// Users & RBAC (Admin only — create/manage login+password accounts, never expose passwordHash)
app.get('/api/users', requireAuth, requireRole(['admin']), async (_req: AuthRequest, res) => {
  try {
    const rows = await db
      .select(SAFE_USER_COLUMNS)
      .from(users)
      .orderBy(users.createdAt);
    res.json({
      users: rows.map((u) => ({
        ...u,
        username: u.username ?? u.email ?? `user-${u.id}`,
      })),
    });
  } catch (error) {
    handleDbError(res, error, 'Foydalanuvchilarni yuklashda xatolik yuz berdi.');
  }
});

app.post('/api/users', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const parsed = z
      .object({
        username: z
          .string()
          .trim()
          .min(3, 'Login kamida 3 ta belgidan iborat bo‘lishi kerak.')
          .max(50)
          .regex(/^[a-zA-Z0-9._-]+$/, 'Login faqat lotin harflari, raqamlar va . _ - belgilaridan iborat bo‘lsin.'),
        password: z
          .string()
          .min(4, 'Parol kamida 4 ta belgidan iborat bo‘lishi kerak.')
          .max(128),
        fullName: z.string().trim().min(2, 'Ism-familiya kiriting.').max(120),
        role: z.enum(['admin', 'hr_manager', 'viewer']),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Ma‘lumotlar noto‘g‘ri.' });
      return;
    }

    const normalizedUsername = parsed.data.username.toLowerCase();
    const inserted = await db
      .insert(users)
      .values({
        uid: `local-${crypto.randomUUID()}`,
        username: normalizedUsername,
        passwordHash: hashPassword(parsed.data.password),
        email: '',
        fullName: parsed.data.fullName,
        role: parsed.data.role,
        isActive: true,
      })
      .returning(SAFE_USER_COLUMNS);

    await writeAuditLog({
      actor: {
        uid: req.dbUser!.uid,
        email: req.dbUser!.username,
        role: req.dbUser!.role,
      },
      action: 'user_create',
      entityType: 'user',
      entityId: inserted[0].id,
      note: `Yangi hisob yaratildi: ${normalizedUsername} (${parsed.data.role})`,
      newData: { username: normalizedUsername, role: parsed.data.role, fullName: parsed.data.fullName },
    });

    res.status(201).json({
      user: { ...inserted[0], username: inserted[0].username ?? normalizedUsername },
    });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code;
    if (code === '23505') {
      res.status(409).json({ error: 'Bunday login allaqachon mavjud. Boshqa login tanlang.' });
      return;
    }
    handleDbError(res, error, 'Foydalanuvchi yaratishda xatolik yuz berdi.');
  }
});

app.put('/api/users/:id/password', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri foydalanuvchi ID.' });
      return;
    }
    const parsed = z
      .object({
        password: z
          .string()
          .min(4, 'Yangi parol kamida 4 ta belgidan iborat bo‘lishi kerak.')
          .max(128),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Parol noto‘g‘ri.' });
      return;
    }

    const updated = await db
      .update(users)
      .set({
        passwordHash: hashPassword(parsed.data.password),
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning(SAFE_USER_COLUMNS);

    if (updated.length === 0) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }

    await writeAuditLog({
      actor: {
        uid: req.dbUser!.uid,
        email: req.dbUser!.username,
        role: req.dbUser!.role,
      },
      action: 'user_password_reset',
      entityType: 'user',
      entityId: id,
      note: `${updated[0].username ?? updated[0].email} paroli administrator tomonidan yangilandi.`,
    });

    res.json({ ok: true });
  } catch (error) {
    handleDbError(res, error, 'Parolni yangilashda xatolik yuz berdi.');
  }
});

app.put('/api/users/:id/status', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri foydalanuvchi ID.' });
      return;
    }
    const parsed = z.object({ isActive: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Noto‘g‘ri holat.' });
      return;
    }
    if (id === req.dbUser!.id && !parsed.data.isActive) {
      res.status(400).json({ error: 'O‘z hisobingizni bloklay olmaysiz.' });
      return;
    }

    const updated = await db
      .update(users)
      .set({ isActive: parsed.data.isActive, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning(SAFE_USER_COLUMNS);
    if (updated.length === 0) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }

    await writeAuditLog({
      actor: {
        uid: req.dbUser!.uid,
        email: req.dbUser!.username,
        role: req.dbUser!.role,
      },
      action: 'user_status_update',
      entityType: 'user',
      entityId: id,
      note: `${updated[0].username ?? updated[0].email} hisobi ${parsed.data.isActive ? 'faollashtirildi' : 'bloklandi'}.`,
    });

    res.json({ user: updated[0] });
  } catch (error) {
    handleDbError(res, error, 'Hisob holatini o‘zgartirishda xatolik yuz berdi.');
  }
});

app.delete('/api/users/:id', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri foydalanuvchi ID.' });
      return;
    }
    if (id === req.dbUser!.id) {
      res.status(400).json({ error: 'O‘z hisobingizni o‘chira olmaysiz.' });
      return;
    }
    const deleted = await db
      .delete(users)
      .where(eq(users.id, id))
      .returning(SAFE_USER_COLUMNS);
    if (deleted.length === 0) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }

    await writeAuditLog({
      actor: {
        uid: req.dbUser!.uid,
        email: req.dbUser!.username,
        role: req.dbUser!.role,
      },
      action: 'user_delete',
      entityType: 'user',
      entityId: id,
      note: `${deleted[0].username ?? deleted[0].email} hisobi o‘chirildi.`,
    });

    res.json({ ok: true });
  } catch (error) {
    handleDbError(res, error, 'Foydalanuvchini o‘chirishda xatolik yuz berdi.');
  }
});

app.put('/api/users/:id/role', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Noto‘g‘ri foydalanuvchi ID.' });
      return;
    }
    const parsed = z
      .object({
        role: z.enum(['admin', 'hr_manager', 'viewer']),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Noto‘g‘ri rol tanlandi.' });
      return;
    }

    const prev = await db.select(SAFE_USER_COLUMNS).from(users).where(eq(users.id, id)).limit(1);
    if (prev.length === 0) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    if (prev[0].uid === req.dbUser!.uid && parsed.data.role !== 'admin') {
      res.status(400).json({ error: 'O‘zingizdan admin huquqini olib tashlay olmaysiz.' });
      return;
    }

    const updated = await db
      .update(users)
      .set({ role: parsed.data.role, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning(SAFE_USER_COLUMNS);

    await writeAuditLog({
      actor: {
        uid: req.dbUser!.uid,
        email: req.dbUser!.username,
        role: req.dbUser!.role,
      },
      action: 'user_role_update',
      entityType: 'user',
      entityId: id,
      note: `${updated[0].username ?? updated[0].email} roli ${prev[0].role} → ${parsed.data.role} ga o‘zgartirildi.`,
      previousData: { role: prev[0].role },
      newData: { role: updated[0].role },
    });

    res.json({ user: updated[0] });
  } catch (error) {
    handleDbError(res, error, 'Foydalanuvchi rolini yangilashda xatolik yuz berdi.');
  }
});

// Encrypted Data Backup Export (Admin only)
app.get('/api/backup/export', requireAuth, requireRole(['admin']), async (req: AuthRequest, res) => {
  try {
    const [deptRows, schedRows, empRows, faceRows, attRows, logRows] = await Promise.all([
      db.select().from(departments),
      db.select().from(workSchedules),
      db.select().from(employees),
      db.select().from(faceProfiles),
      db.select().from(attendanceRecords),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(1000),
    ]);

    await writeAuditLog({
      actor: req.dbUser!,
      action: 'backup_export',
      entityType: 'system',
      note: 'Ma‘lumotlar bazasi zaxira nusxasi yuklab olindi (biometrik vektorlar shifrlangan holda).',
    });

    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="face-id-office-backup-${getTashkentDateString()}.json"`,
    );
    res.json({
      exportedAt: new Date().toISOString(),
      timezone: 'Asia/Tashkent',
      tables: {
        departments: deptRows,
        work_schedules: schedRows,
        employees: empRows,
        face_profiles_encrypted: faceRows,
        attendance_records: attRows,
        audit_logs: logRows,
      },
    });
  } catch (error) {
    handleDbError(res, error, 'Zaxira nusxasini tayyorlashda xatolik yuz berdi.');
  }
});

// Ensure API 404 never falls through to SPA HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API manzili topilmadi.' });
});

async function startServer() {
  const isProd = process.env['NODE_ENV'] === 'production';
  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Face ID Office server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
