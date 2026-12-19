import { useEffect, useState } from 'react';
import { Calendar, Edit3, Plus, X, Clock } from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import type {
  AttendanceRecordItem,
  DepartmentItem,
  EmployeeItem,
  UserRole,
} from '../types/api.ts';
import {
  formatMinutesShort,
  formatTashkentTime,
  getTashkentDateString,
} from '../lib/attendance-math.ts';

interface AttendanceViewProps {
  userRole: UserRole;
}

function statusInfo(status: string) {
  switch (status) {
    case 'present':
      return { label: 'O‘z vaqtida', cls: 'text-emerald-700' };
    case 'late':
      return { label: 'Kechikkan', cls: 'text-amber-700' };
    case 'absent':
      return { label: 'Kelmagan', cls: 'text-red-700' };
    case 'excused':
      return { label: 'Sababli', cls: 'text-blue-700' };
    case 'day_off':
      return { label: 'Dam olish', cls: 'text-slate-500' };
    default:
      return { label: status, cls: 'text-slate-600' };
  }
}

export function AttendanceView({ userRole }: AttendanceViewProps) {
  const isAdmin = userRole === 'admin';
  const today = getTashkentDateString();

  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [departmentId, setDepartmentId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [records, setRecords] = useState<AttendanceRecordItem[]>([]);
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [manualOpen, setManualOpen] = useState(false);
  const [manualForm, setManualForm] = useState({
    employeeId: '',
    workDate: today,
    checkInTime: '09:00',
    checkOutTime: '18:00',
    status: 'present',
    note: '',
  });
  const [saving, setSaving] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);

  const loadMeta = async () => {
    try {
      const [deptRes, empRes] = await Promise.all([
        authFetch('/api/departments'),
        authFetch('/api/employees'),
      ]);
      if (deptRes.ok) {
        const d = await deptRes.json();
        setDepartments(d.departments ?? []);
      }
      if (empRes.ok) {
        const e = await empRes.json();
        setEmployees(e.employees ?? []);
      }
    } catch {
      // handled in table load
    }
  };

  const loadRecords = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ startDate, endDate });
      if (departmentId) params.set('departmentId', departmentId);
      if (statusFilter) params.set('status', statusFilter);
      const res = await authFetch(`/api/attendance?${params.toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'Davomat ma‘lumotlarini yuklashda xatolik.');
      }
      const data = await res.json();
      setRecords(data.records ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMeta();
  }, []);

  useEffect(() => {
    void loadRecords();
  }, [startDate, endDate, departmentId, statusFilter]);

  const openManualFromRow = (row: AttendanceRecordItem) => {
    const toHHMM = (iso: string | null) => {
      if (!iso) return '';
      const t = formatTashkentTime(iso);
      return t === '—' ? '' : t;
    };
    setManualForm({
      employeeId: String(row.employeeId),
      workDate: row.workDate,
      checkInTime: toHHMM(row.checkInAt),
      checkOutTime: toHHMM(row.checkOutAt),
      status: row.status,
      note: '',
    });
    setManualError(null);
    setManualOpen(true);
  };

  const openNewManual = () => {
    setManualForm({
      employeeId: employees[0] ? String(employees[0].id) : '',
      workDate: startDate,
      checkInTime: '09:00',
      checkOutTime: '18:00',
      status: 'present',
      note: '',
    });
    setManualError(null);
    setManualOpen(true);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualError(null);
    if (manualForm.note.trim().length < 5) {
      setManualError('Qo‘lda tuzatish uchun kamida 5 ta belgidan iborat izoh kiriting.');
      return;
    }
    setSaving(true);
    try {
      const res = await authFetch('/api/attendance/manual', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: Number(manualForm.employeeId),
          workDate: manualForm.workDate,
          checkInTime: manualForm.checkInTime || null,
          checkOutTime: manualForm.checkOutTime || null,
          status: manualForm.status,
          note: manualForm.note.trim(),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'Tuzatishni saqlashda xatolik yuz berdi.');
      }
      setManualOpen(false);
      await loadRecords();
    } catch (err) {
      setManualError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Filters Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <Calendar className="h-4 w-4 text-slate-400" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
            />
            <span>—</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="">Barcha bo‘limlar</option>
            {departments.map((d) => (
              <option key={d.id} value={String(d.id)}>
                {d.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="">Barcha holatlar</option>
            <option value="present">O‘z vaqtida</option>
            <option value="late">Kechikkan</option>
            <option value="absent">Kelmagan</option>
            <option value="excused">Sababli</option>
          </select>
        </div>

        {isAdmin && employees.length > 0 && (
          <button
            type="button"
            onClick={openNewManual}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0B1220] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Qo‘lda tuzatish
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Attendance Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="space-y-3 p-6">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-11 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : records.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <Clock className="h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-slate-800">
              Tanlangan sana oralig‘ida davomat qaydlari topilmadi
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Boshqa sana tanlang yoki Face ID terminalidan kirish qayd eting.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Xodim</th>
                  <th className="px-4 py-3">Sana</th>
                  <th className="px-4 py-3">Kirish</th>
                  <th className="px-4 py-3">Chiqish</th>
                  <th className="px-4 py-3 text-right">Ishlagan</th>
                  <th className="px-4 py-3 text-right">Kechikish</th>
                  <th className="px-4 py-3 text-right">Erta ketish</th>
                  <th className="px-4 py-3 text-right">Ortiqcha</th>
                  <th className="px-4 py-3">Holat / Manba</th>
                  {isAdmin && <th className="px-6 py-3 text-right">Tuzatish</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map((r) => {
                  const st = statusInfo(r.status);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-6 py-3">
                        <div className="font-semibold text-slate-900">
                          {r.firstName} {r.lastName}
                        </div>
                        <div className="text-xs text-slate-500">
                          {r.departmentName ?? 'Bo‘limsiz'} · {r.position}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums">
                        {r.workDate}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900 tabular-nums">
                        {formatTashkentTime(r.checkInAt)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-medium text-slate-900 tabular-nums">
                        {formatTashkentTime(r.checkOutAt)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-slate-800 tabular-nums">
                        {r.workedMinutes > 0 ? formatMinutesShort(r.workedMinutes) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {r.lateMinutes > 0 ? (
                          <span className="text-amber-700">{r.lateMinutes} daq</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {r.earlyLeaveMinutes > 0 ? (
                          <span className="text-red-700">{r.earlyLeaveMinutes} daq</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                        {r.overtimeMinutes > 0 ? (
                          <span className="text-blue-700">+{r.overtimeMinutes} daq</span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className={`text-xs font-semibold ${st.cls}`}>{st.label}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.source === 'face_id'
                            ? `Face ID${r.matchConfidence ? ` (${Math.round(r.matchConfidence * 100)}%)` : ''}`
                            : 'Qo‘lda tuzatilgan'}
                        </div>
                        {r.manualNote && (
                          <div className="mt-0.5 max-w-[180px] truncate text-[11px] text-slate-400" title={r.manualNote}>
                            Izoh: {r.manualNote}
                          </div>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="px-6 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openManualFromRow(r)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            Tuzatish
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Admin Manual Override Modal */}
      {manualOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleManualSubmit}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  Davomatni qo‘lda tuzatish
                </h3>
                <p className="text-xs text-slate-500">
                  Barcha o‘zgarishlar izoh bilan audit jurnalida saqlanadi.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 p-6">
              {manualError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  {manualError}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Xodim *</label>
                <select
                  required
                  value={manualForm.employeeId}
                  onChange={(e) => setManualForm({ ...manualForm, employeeId: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                >
                  {employees.map((emp) => (
                    <option key={emp.id} value={String(emp.id)}>
                      {emp.firstName} {emp.lastName} ({emp.employeeCode})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Sana *</label>
                  <input
                    required
                    type="date"
                    value={manualForm.workDate}
                    onChange={(e) => setManualForm({ ...manualForm, workDate: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Holat</label>
                  <select
                    value={manualForm.status}
                    onChange={(e) => setManualForm({ ...manualForm, status: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  >
                    <option value="present">O‘z vaqtida</option>
                    <option value="late">Kechikkan</option>
                    <option value="excused">Sababli</option>
                    <option value="absent">Kelmagan</option>
                    <option value="day_off">Dam olish</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Kirish vaqti
                  </label>
                  <input
                    type="time"
                    value={manualForm.checkInTime}
                    onChange={(e) => setManualForm({ ...manualForm, checkInTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Chiqish vaqti
                  </label>
                  <input
                    type="time"
                    value={manualForm.checkOutTime}
                    onChange={(e) => setManualForm({ ...manualForm, checkOutTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Tuzatish sababi (majburiy izoh) *
                </label>
                <textarea
                  required
                  rows={3}
                  value={manualForm.note}
                  onChange={(e) => setManualForm({ ...manualForm, note: e.target.value })}
                  placeholder="Masalan: Xizmat safari yoki kamera texnik nosozligi sababli qo‘lda kiritildi..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setManualOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#0B1220] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {saving ? 'Saqlanmoqda...' : 'Audit bilan saqlash'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
