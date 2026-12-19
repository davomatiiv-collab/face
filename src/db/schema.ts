import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export interface DayScheduleConfig {
  active: boolean;
  start: string; // HH:MM
  end: string; // HH:MM
  breakStart: string; // HH:MM
  breakEnd: string; // HH:MM
  breakMinutes: number;
}

export interface WeeklyScheduleConfig {
  monday: DayScheduleConfig;
  tuesday: DayScheduleConfig;
  wednesday: DayScheduleConfig;
  thursday: DayScheduleConfig;
  friday: DayScheduleConfig;
  saturday: DayScheduleConfig;
  sunday: DayScheduleConfig;
}

export type UserRole = 'admin' | 'hr_manager' | 'viewer';
export type EmployeeStatus = 'active' | 'inactive';
export type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused' | 'day_off';
export type AttendanceSource = 'face_id' | 'manual';

export const departments = pgTable('departments', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const workSchedules = pgTable('work_schedules', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description').default(''),
  weeklyConfig: jsonb('weekly_config').$type<WeeklyScheduleConfig>().notNull(),
  graceMinutes: integer('grace_minutes').default(10).notNull(),
  isDefault: boolean('is_default').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username').unique(),
  passwordHash: text('password_hash'),
  email: text('email').default('').notNull(),
  fullName: text('full_name').default('').notNull(),
  role: text('role').$type<UserRole>().default('viewer').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const employees = pgTable('employees', {
  id: serial('id').primaryKey(),
  employeeCode: text('employee_code').notNull().unique(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  phone: text('phone').notNull(),
  position: text('position').notNull(),
  departmentId: integer('department_id').references(() => departments.id, {
    onDelete: 'set null',
  }),
  workScheduleId: integer('work_schedule_id').references(() => workSchedules.id, {
    onDelete: 'set null',
  }),
  customStartTime: text('custom_start_time'), // HH:MM optional override
  customEndTime: text('custom_end_time'), // HH:MM optional override
  customBreakMinutes: integer('custom_break_minutes'),
  status: text('status').$type<EmployeeStatus>().default('active').notNull(),
  consentSigned: boolean('consent_signed').default(false).notNull(),
  consentSignedAt: timestamp('consent_signed_at'),
  notes: text('notes').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const faceProfiles = pgTable('face_profiles', {
  id: serial('id').primaryKey(),
  employeeId: integer('employee_id')
    .references(() => employees.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  encryptedDescriptor: text('encrypted_descriptor').notNull(),
  descriptorIv: text('descriptor_iv').notNull(),
  descriptorTag: text('descriptor_tag').notNull(),
  sampleCount: integer('sample_count').default(3).notNull(),
  modelVersion: text('model_version').default('face-api-ssd-128d-v1').notNull(),
  qualityScore: real('quality_score').default(0).notNull(),
  enrolledByUid: text('enrolled_by_uid').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const attendanceRecords = pgTable(
  'attendance_records',
  {
    id: serial('id').primaryKey(),
    employeeId: integer('employee_id')
      .references(() => employees.id, { onDelete: 'cascade' })
      .notNull(),
    workDate: text('work_date').notNull(), // YYYY-MM-DD (Asia/Tashkent)
    checkInAt: timestamp('check_in_at'),
    checkOutAt: timestamp('check_out_at'),
    workedMinutes: integer('worked_minutes').default(0).notNull(),
    lateMinutes: integer('late_minutes').default(0).notNull(),
    earlyLeaveMinutes: integer('early_leave_minutes').default(0).notNull(),
    overtimeMinutes: integer('overtime_minutes').default(0).notNull(),
    breakMinutes: integer('break_minutes').default(60).notNull(),
    status: text('status').$type<AttendanceStatus>().default('present').notNull(),
    source: text('source').$type<AttendanceSource>().default('face_id').notNull(),
    livenessVerified: boolean('liveness_verified').default(false).notNull(),
    matchConfidence: real('match_confidence'),
    manualNote: text('manual_note'),
    modifiedByUid: text('modified_by_uid'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('attendance_employee_date_idx').on(table.employeeId, table.workDate),
  ],
);

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorUid: text('actor_uid').notNull(),
  actorEmail: text('actor_email').default('').notNull(),
  actorRole: text('actor_role').default('viewer').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').default(''),
  note: text('note').default(''),
  previousData: jsonb('previous_data'),
  newData: jsonb('new_data'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const departmentsRelations = relations(departments, ({ many }) => ({
  employees: many(employees),
}));

export const workSchedulesRelations = relations(workSchedules, ({ many }) => ({
  employees: many(employees),
}));

export const employeesRelations = relations(employees, ({ one, many }) => ({
  department: one(departments, {
    fields: [employees.departmentId],
    references: [departments.id],
  }),
  workSchedule: one(workSchedules, {
    fields: [employees.workScheduleId],
    references: [workSchedules.id],
  }),
  faceProfile: one(faceProfiles, {
    fields: [employees.id],
    references: [faceProfiles.employeeId],
  }),
  attendanceRecords: many(attendanceRecords),
}));

export const faceProfilesRelations = relations(faceProfiles, ({ one }) => ({
  employee: one(employees, {
    fields: [faceProfiles.employeeId],
    references: [employees.id],
  }),
}));

export const attendanceRecordsRelations = relations(attendanceRecords, ({ one }) => ({
  employee: one(employees, {
    fields: [attendanceRecords.employeeId],
    references: [employees.id],
  }),
}));
