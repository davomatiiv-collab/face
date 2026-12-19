import { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  ScanFace,
  Pencil,
  Trash2,
  X,
  User,
  Phone,
  Building2,
  CalendarClock,
  ShieldCheck,
} from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import type {
  AttendanceRecordItem,
  DepartmentItem,
  EmployeeItem,
  UserRole,
  WorkScheduleItem,
} from '../types/api.ts';
import { formatMinutesShort, formatTashkentDateTime, formatTashkentTime } from '../lib/attendance-math.ts';
import { FaceEnrollModal } from './FaceEnrollModal.tsx';

interface EmployeesViewProps {
  userRole: UserRole;
}

interface EmployeeFormState {
  firstName: string;
  lastName: string;
  phone: string;
  position: string;
  departmentId: string;
  workScheduleId: string;
  customStartTime: string;
  customEndTime: string;
  customBreakMinutes: string;
  status: 'active' | 'inactive';
  consentSigned: boolean;
  notes: string;
}

const EMPTY_FORM: EmployeeFormState = {
  firstName: '',
  lastName: '',
  phone: '+998 ',
  position: '',
  departmentId: '',
  workScheduleId: '',
  customStartTime: '',
  customEndTime: '',
  customBreakMinutes: '',
  status: 'active',
  consentSigned: false,
  notes: '',
};

export function EmployeesView({ userRole }: EmployeesViewProps) {
  const canEdit = userRole === 'admin' || userRole === 'hr_manager';
  const canDelete = userRole === 'admin';

  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [schedules, setSchedules] = useState<WorkScheduleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState('all');
  const [faceFilter, setFaceFilter] = useState<'all' | 'enrolled' | 'missing'>('all');

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<EmployeeItem | null>(null);
  const [form, setForm] = useState<EmployeeFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [enrollTarget, setEnrollTarget] = useState<EmployeeItem | null>(null);
  const [profileTarget, setProfileTarget] = useState<EmployeeItem | null>(null);
  const [profileHistory, setProfileHistory] = useState<AttendanceRecordItem[]>([]);
  const [profileLoading, setProfileLoading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<EmployeeItem | null>(null);

  const loadAll = async () => {
    setError(null);
    try {
      const [empRes, deptRes, schedRes] = await Promise.all([
        authFetch('/api/employees'),
        authFetch('/api/departments'),
        authFetch('/api/schedules'),
      ]);
      if (!empRes.ok || !deptRes.ok || !schedRes.ok) {
        throw new Error('Xodimlar ro‘yxatini yuklashda xatolik yuz berdi.');
      }
      const [empData, deptData, schedData] = await Promise.all([
        empRes.json(),
        deptRes.json(),
        schedRes.json(),
      ]);
      setEmployees(empData.employees ?? []);
      setDepartments(deptData.departments ?? []);
      setSchedules(schedData.schedules ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const openCreateModal = () => {
    const defSched = schedules.find((s) => s.isDefault) ?? schedules[0];
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      workScheduleId: defSched ? String(defSched.id) : '',
    });
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (emp: EmployeeItem) => {
    setEditing(emp);
    setForm({
      firstName: emp.firstName,
      lastName: emp.lastName,
      phone: emp.phone,
      position: emp.position,
      departmentId: emp.departmentId ? String(emp.departmentId) : '',
      workScheduleId: emp.workScheduleId ? String(emp.workScheduleId) : '',
      customStartTime: emp.customStartTime ?? '',
      customEndTime: emp.customEndTime ?? '',
      customBreakMinutes:
        emp.customBreakMinutes !== null && emp.customBreakMinutes !== undefined
          ? String(emp.customBreakMinutes)
          : '',
      status: emp.status,
      consentSigned: emp.consentSigned,
      notes: emp.notes ?? '',
    });
    setFormError(null);
    setFormOpen(true);
  };

  const openProfile = async (emp: EmployeeItem) => {
    setProfileTarget(emp);
    setProfileHistory([]);
    setProfileLoading(true);
    try {
      const res = await authFetch(`/api/employees/${emp.id}`);
      if (res.ok) {
        const body = await res.json();
        setProfileTarget(body.employee);
        setProfileHistory(body.recentAttendance ?? []);
      }
    } finally {
      setProfileLoading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const payload = {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        phone: form.phone.trim(),
        position: form.position.trim(),
        departmentId: form.departmentId ? Number(form.departmentId) : null,
        workScheduleId: form.workScheduleId ? Number(form.workScheduleId) : null,
        customStartTime: form.customStartTime || null,
        customEndTime: form.customEndTime || null,
        customBreakMinutes: form.customBreakMinutes !== '' ? Number(form.customBreakMinutes) : null,
        status: form.status,
        consentSigned: form.consentSigned,
        notes: form.notes.trim(),
      };
      const res = await authFetch(editing ? `/api/employees/${editing.id}` : '/api/employees', {
        method: editing ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'Saqlashda xatolik yuz berdi.');
      }
      setFormOpen(false);
      await loadAll();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await authFetch(`/api/employees/${deleteTarget.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'O‘chirishda xatolik yuz berdi.');
      }
      setDeleteTarget(null);
      if (profileTarget?.id === deleteTarget.id) setProfileTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    }
  };

  const handleRemoveFace = async (emp: EmployeeItem) => {
    try {
      const res = await authFetch(`/api/face/${emp.id}`, { method: 'DELETE' });
      if (res.ok) {
        await loadAll();
        if (profileTarget?.id === emp.id) {
          setProfileTarget({ ...profileTarget, hasFaceProfile: false, faceSampleCount: 0 });
        }
      }
    } catch {
      setError('Face ID profilini o‘chirishda xatolik yuz berdi.');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((emp) => {
      if (deptFilter !== 'all' && String(emp.departmentId ?? 'none') !== deptFilter) return false;
      if (faceFilter === 'enrolled' && !emp.hasFaceProfile) return false;
      if (faceFilter === 'missing' && emp.hasFaceProfile) return false;
      if (!q) return true;
      return (
        `${emp.firstName} ${emp.lastName}`.toLowerCase().includes(q) ||
        emp.employeeCode.toLowerCase().includes(q) ||
        emp.position.toLowerCase().includes(q) ||
        emp.phone.toLowerCase().includes(q)
      );
    });
  }, [employees, search, deptFilter, faceFilter]);

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Ism, lavozim yoki telefon..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">Barcha bo‘limlar</option>
            {departments.map((d) => (
              <option key={d.id} value={String(d.id)}>
                {d.name}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: 'all', label: 'Barchasi' },
                { id: 'enrolled', label: 'Face ID bor' },
                { id: 'missing', label: 'Face ID yo‘q' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFaceFilter(opt.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  faceFilter === opt.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0B1220] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            Xodim qo‘shish
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Employees Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="space-y-3 p-6">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <User className="h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-slate-800">
              {employees.length === 0 ? 'Hali xodimlar qo‘shilmagan' : 'Qidiruv bo‘yicha natija topilmadi'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {employees.length === 0
                ? 'Birinchi xodimni qo‘shing va Face ID orqali biometrik yuzini ro‘yxatga oling.'
                : 'Filtr yoki qidiruv so‘zini o‘zgartirib ko‘ring.'}
            </p>
            {canEdit && employees.length === 0 && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
              >
                <Plus className="h-4 w-4" />
                Birinchi xodimni qo‘shish
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Xodim</th>
                  <th className="px-4 py-3">Bo‘lim / Lavozim</th>
                  <th className="px-4 py-3">Ish grafigi</th>
                  <th className="px-4 py-3">Face ID</th>
                  <th className="px-4 py-3">Holat</th>
                  <th className="px-6 py-3 text-right">Amallar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((emp) => (
                  <tr key={emp.id} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3.5">
                      <button
                        type="button"
                        onClick={() => openProfile(emp)}
                        className="text-left group"
                      >
                        <div className="font-semibold text-slate-900 group-hover:text-blue-700">
                          {emp.firstName} {emp.lastName}
                        </div>
                        <div className="font-mono text-xs text-slate-500 tabular-nums">
                          {emp.employeeCode} · {emp.phone}
                        </div>
                      </button>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="text-sm text-slate-800">{emp.position}</div>
                      <div className="text-xs text-slate-500">
                        {emp.departmentName ?? 'Bo‘limsiz'}
                      </div>
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="text-xs font-medium text-slate-700">
                        {emp.workScheduleName ?? 'Standart grafik'}
                      </div>
                      {(emp.customStartTime || emp.customEndTime) && (
                        <div className="font-mono text-xs text-slate-500 tabular-nums">
                          {emp.customStartTime ?? '09:00'}–{emp.customEndTime ?? '18:00'}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      {emp.hasFaceProfile ? (
                        <span className="text-xs font-semibold text-emerald-700">
                          Faol ({emp.faceSampleCount} namuna)
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-slate-400">
                          Ro‘yxatdan o‘tmagan
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`text-xs font-medium ${
                          emp.status === 'active' ? 'text-slate-800' : 'text-slate-400'
                        }`}
                      >
                        {emp.status === 'active' ? 'Faol' : 'Nofaol'}
                      </span>
                    </td>
                    <td className="px-6 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => setEnrollTarget(emp)}
                              title="Face ID ro‘yxatga olish"
                              className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 whitespace-nowrap"
                            >
                              <ScanFace className="h-3.5 w-3.5" />
                              {emp.hasFaceProfile ? 'Yangilash' : 'Face ID'}
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(emp)}
                              title="Tahrirlash"
                              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                          </>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(emp)}
                            title="O‘chirish"
                            className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add/Edit Employee Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSave}
            className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="font-display text-lg font-semibold text-slate-900">
                {editing ? 'Xodimni tahrirlash' : 'Yangi xodim qo‘shish'}
              </h3>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 p-6">
              {formError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Ism *</label>
                  <input
                    required
                    value={form.firstName}
                    onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Familiya *</label>
                  <input
                    required
                    value={form.lastName}
                    onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Telefon *</label>
                  <input
                    required
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+998 90 123 45 67"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Lavozim *</label>
                  <input
                    required
                    value={form.position}
                    onChange={(e) => setForm({ ...form, position: e.target.value })}
                    placeholder="Dasturchi, Menejer..."
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Bo‘lim</label>
                  <select
                    value={form.departmentId}
                    onChange={(e) => setForm({ ...form, departmentId: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  >
                    <option value="">Bo‘limsiz</option>
                    {departments.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Ish grafigi</label>
                  <select
                    value={form.workScheduleId}
                    onChange={(e) => setForm({ ...form, workScheduleId: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  >
                    {schedules.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Individual boshlanish
                  </label>
                  <input
                    type="time"
                    value={form.customStartTime}
                    onChange={(e) => setForm({ ...form, customStartTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Individual tugash
                  </label>
                  <input
                    type="time"
                    value={form.customEndTime}
                    onChange={(e) => setForm({ ...form, customEndTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Tanaffus (daq)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={form.customBreakMinutes}
                    onChange={(e) => setForm({ ...form, customBreakMinutes: e.target.value })}
                    placeholder="Grafikdan"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Holat</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as 'active' | 'inactive' })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  >
                    <option value="active">Faol</option>
                    <option value="inactive">Nofaol</option>
                  </select>
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={form.consentSigned}
                  onChange={(e) => setForm({ ...form, consentSigned: e.target.checked })}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                <span>
                  Xodim biometrik ma‘lumotlardan foydalanish bo‘yicha xabardor qilingan va yozma
                  rozilik imzolangan.
                </span>
              </label>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Izoh</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#0B1220] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {saving ? 'Saqlanmoqda...' : editing ? 'Yangilash' : 'Qo‘shish'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Employee Profile Drawer */}
      {profileTarget && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-200 px-6 py-5">
              <div>
                <h3 className="font-display text-xl font-bold text-slate-900">
                  {profileTarget.firstName} {profileTarget.lastName}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  {profileTarget.employeeCode} · {profileTarget.position}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProfileTarget(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-6 overflow-y-auto p-6">
              <div className="grid grid-cols-2 gap-4 text-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-slate-500">
                    <Phone className="h-3.5 w-3.5" />
                    Telefon
                  </div>
                  <div className="font-mono font-medium text-slate-900 tabular-nums">
                    {profileTarget.phone}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-slate-500">
                    <Building2 className="h-3.5 w-3.5" />
                    Bo‘lim
                  </div>
                  <div className="font-medium text-slate-900">
                    {profileTarget.departmentName ?? 'Bo‘limsiz'}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-slate-500">
                    <CalendarClock className="h-3.5 w-3.5" />
                    Ish grafigi
                  </div>
                  <div className="font-medium text-slate-900">
                    {profileTarget.workScheduleName ?? 'Standart grafik'}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-slate-500">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Rozilik
                  </div>
                  <div className="font-medium text-slate-900">
                    {profileTarget.consentSigned ? 'Tasdiqlangan' : 'Imzolanmagan'}
                  </div>
                </div>
              </div>

              {/* Biometric Profile Block */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">Face ID biometrik holati</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {profileTarget.hasFaceProfile
                        ? `Ro‘yxatda (${profileTarget.faceSampleCount} ta shifrlangan namuna · ${formatTashkentDateTime(profileTarget.faceEnrolledAt)})`
                        : 'Hali yuz vektori ro‘yxatga olinmagan'}
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEnrollTarget(profileTarget)}
                        className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                      >
                        {profileTarget.hasFaceProfile ? 'Yangilash' : 'Ro‘yxatga olish'}
                      </button>
                      {profileTarget.hasFaceProfile && (
                        <button
                          type="button"
                          onClick={() => handleRemoveFace(profileTarget)}
                          className="rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          O‘chirish
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Recent 30 days history */}
              <div>
                <h4 className="mb-3 font-display text-sm font-semibold text-slate-900">
                  Oxirgi 30 kunlik davomat
                </h4>
                {profileLoading ? (
                  <div className="h-24 animate-pulse rounded-lg bg-slate-100" />
                ) : profileHistory.length === 0 ? (
                  <p className="text-xs text-slate-500">Ushbu xodim uchun davomat qaydlari yo‘q.</p>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                    {profileHistory.map((r) => (
                      <div key={r.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                        <span className="font-mono text-slate-700 tabular-nums">{r.workDate}</span>
                        <span className="font-mono text-slate-900 tabular-nums">
                          {formatTashkentTime(r.checkInAt)} — {formatTashkentTime(r.checkOutAt)}
                        </span>
                        <span className="font-mono text-slate-600 tabular-nums">
                          {r.workedMinutes > 0 ? formatMinutesShort(r.workedMinutes) : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Face Enroll Modal */}
      {enrollTarget && (
        <FaceEnrollModal
          employee={enrollTarget}
          onClose={() => setEnrollTarget(null)}
          onEnrolled={() => {
            void loadAll();
            if (profileTarget?.id === enrollTarget.id) {
              void openProfile(enrollTarget);
            }
          }}
        />
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="font-display text-lg font-semibold text-slate-900">
              Xodimni o‘chirish
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              <strong>
                {deleteTarget.firstName} {deleteTarget.lastName}
              </strong>{' '}
              va uning barcha biometrik Face ID ma‘lumotlari hamda davomat tarixi o‘chiriladi.
              Tasdiqlaysizmi?
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Bekor qilish
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800"
              >
                O‘chirish
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
