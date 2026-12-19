import type {
  AttendanceSource,
  AttendanceStatus,
  DayScheduleConfig,
  EmployeeStatus,
  UserRole,
  WeeklyScheduleConfig,
} from '../db/schema.ts';

export type {
  AttendanceSource,
  AttendanceStatus,
  DayScheduleConfig,
  EmployeeStatus,
  UserRole,
  WeeklyScheduleConfig,
};

export interface UserProfile {
  id: number;
  uid: string;
  username: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
}

export interface DepartmentItem {
  id: number;
  name: string;
  description: string;
  employeeCount?: number;
  createdAt: string;
}

export interface WorkScheduleItem {
  id: number;
  name: string;
  description: string;
  weeklyConfig: WeeklyScheduleConfig;
  graceMinutes: number;
  isDefault: boolean;
  employeeCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeItem {
  id: number;
  employeeCode: string;
  firstName: string;
  lastName: string;
  phone: string;
  position: string;
  departmentId: number | null;
  departmentName: string | null;
  workScheduleId: number | null;
  workScheduleName: string | null;
  customStartTime: string | null;
  customEndTime: string | null;
  customBreakMinutes: number | null;
  status: EmployeeStatus;
  consentSigned: boolean;
  consentSignedAt: string | null;
  notes: string;
  hasFaceProfile: boolean;
  faceSampleCount: number;
  faceQualityScore: number | null;
  faceEnrolledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceRecordItem {
  id: number;
  employeeId: number;
  employeeCode: string;
  firstName: string;
  lastName: string;
  position: string;
  departmentName: string | null;
  workDate: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  workedMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  breakMinutes: number;
  status: AttendanceStatus;
  source: AttendanceSource;
  livenessVerified: boolean;
  matchConfidence: number | null;
  manualNote: string | null;
  modifiedByUid: string | null;
  updatedAt: string;
}

export interface DashboardPayload {
  today: string;
  stats: {
    totalEmployees: number;
    enrolledFaces: number;
    presentToday: number;
    currentlyInOffice: number;
    absentToday: number;
    lateToday: number;
    totalWorkedMinutesToday: number;
  };
  weeklyTrend: Array<{
    date: string;
    label: string;
    present: number;
    late: number;
    absent: number;
    workedHours: number;
  }>;
  departmentStats: Array<{
    name: string;
    total: number;
    present: number;
    late: number;
    absent: number;
  }>;
  recentRecords: AttendanceRecordItem[];
  recentAlerts: AuditLogItem[];
}

export interface ReportSummaryRow {
  employeeId: number;
  employeeCode: string;
  fullName: string;
  position: string;
  departmentName: string;
  scheduleName: string;
  totalWorkDays: number;
  presentDays: number;
  absentDays: number;
  lateCount: number;
  totalLateMinutes: number;
  totalEarlyLeaveMinutes: number;
  totalWorkedMinutes: number;
  totalOvertimeMinutes: number;
  attendanceRate: number;
}

export interface AuditLogItem {
  id: number;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  note: string;
  previousData: unknown;
  newData: unknown;
  createdAt: string;
}

export interface RecognitionResponse {
  matched: boolean;
  action?: 'check_in' | 'check_out' | 'duplicate_blocked' | 'already_completed' | 'unknown';
  message: string;
  distance?: number;
  confidence?: number;
  employee?: {
    id: number;
    employeeCode: string;
    fullName: string;
    position: string;
    departmentName: string | null;
  };
  record?: {
    id: number;
    workDate: string;
    checkInAt: string | null;
    checkOutAt: string | null;
    workedMinutes: number;
    lateMinutes: number;
    earlyLeaveMinutes: number;
    overtimeMinutes: number;
    status: AttendanceStatus;
  };
}
