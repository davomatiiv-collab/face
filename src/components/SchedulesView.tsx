import { useEffect, useState } from 'react';
import { Plus, Trash2, Pencil, Building2, CalendarClock, X } from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import type {
  DepartmentItem,
  UserRole,
  WeeklyScheduleConfig,
  WorkScheduleItem,
} from '../types/api.ts';
import { DAY_LABELS_UZ, DEFAULT_WEEKLY_SCHEDULE } from '../lib/attendance-math.ts';

interface SchedulesViewProps {
  userRole: UserRole;
}

const ORDERED_DAYS: Array<keyof WeeklyScheduleConfig> = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

export function SchedulesView({ userRole }: SchedulesViewProps) {
  const canEdit = userRole === 'admin' || userRole === 'hr_manager';
  const canDelete = userRole === 'admin';

  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [schedules, setSchedules] = useState<WorkScheduleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [deptName, setDeptName] = useState('');
  const [deptDesc, setDeptDesc] = useState('');
  const [deptSaving, setDeptSaving] = useState(false);

  const [schedModalOpen, setSchedModalOpen] = useState(false);
  const [editingSched, setEditingSched] = useState<WorkScheduleItem | null>(null);
  const [schedName, setSchedName] = useState('');
  const [schedDesc, setSchedDesc] = useState('');
  const [graceMinutes, setGraceMinutes] = useState(10);
  const [isDefault, setIsDefault] = useState(false);
  const [weeklyConfig, setWeeklyConfig] = useState<WeeklyScheduleConfig>(DEFAULT_WEEKLY_SCHEDULE);
  const [schedSaving, setSchedSaving] = useState(false);

  const loadAll = async () => {
    setError(null);
    try {
      const [deptRes, schedRes] = await Promise.all([
        authFetch('/api/departments'),
        authFetch('/api/schedules'),
      ]);
      if (!deptRes.ok || !schedRes.ok) throw new Error('Ma‘lumotlarni yuklashda xatolik.');
      const [dData, sData] = await Promise.all([deptRes.json(), schedRes.json()]);
      setDepartments(dData.departments ?? []);
      setSchedules(sData.schedules ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleAddDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deptName.trim()) return;
    setDeptSaving(true);
    setError(null);
    try {
      const res = await authFetch('/api/departments', {
        method: 'POST',
        body: JSON.stringify({ name: deptName.trim(), description: deptDesc.trim() }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'Bo‘lim qo‘shishda xatolik.');
      }
      setDeptName('');
      setDeptDesc('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setDeptSaving(false);
    }
  };

  const handleDeleteDepartment = async (id: number) => {
    try {
      const res = await authFetch(`/api/departments/${id}`, { method: 'DELETE' });
      if (res.ok) await loadAll();
    } catch {
      setError('Bo‘limni o‘chirishda xatolik.');
    }
  };

  const openCreateSchedule = () => {
    setEditingSched(null);
    setSchedName('');
    setSchedDesc('');
    setGraceMinutes(10);
    setIsDefault(false);
    setWeeklyConfig(structuredClone(DEFAULT_WEEKLY_SCHEDULE));
    setSchedModalOpen(true);
  };

  const openEditSchedule = (sched: WorkScheduleItem) => {
    setEditingSched(sched);
    setSchedName(sched.name);
    setSchedDesc(sched.description ?? '');
    setGraceMinutes(sched.graceMinutes);
    setIsDefault(sched.isDefault);
    setWeeklyConfig(structuredClone(sched.weeklyConfig));
    setSchedModalOpen(true);
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSchedSaving(true);
    setError(null);
    try {
      const res = await authFetch(
        editingSched ? `/api/schedules/${editingSched.id}` : '/api/schedules',
        {
          method: editingSched ? 'PUT' : 'POST',
          body: JSON.stringify({
            name: schedName.trim(),
            description: schedDesc.trim(),
            graceMinutes: Number(graceMinutes),
            isDefault,
            weeklyConfig,
          }),
        },
      );
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'Ish grafigini saqlashda xatolik.');
      }
      setSchedModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setSchedSaving(false);
    }
  };

  const handleDeleteSchedule = async (id: number) => {
    try {
      const res = await authFetch(`/api/schedules/${id}`, { method: 'DELETE' });
      if (res.ok) await loadAll();
    } catch {
      setError('Grafikni o‘chirishda xatolik.');
    }
  };

  const updateDay = (
    day: keyof WeeklyScheduleConfig,
    patch: Partial<WeeklyScheduleConfig[keyof WeeklyScheduleConfig]>,
  ) => {
    setWeeklyConfig((prev) => ({
      ...prev,
      [day]: { ...prev[day], ...patch },
    }));
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Work Schedules */}
        <div className="space-y-4 xl:col-span-7">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-5 w-5 text-blue-700" />
              <h3 className="font-display text-lg font-semibold text-slate-900">
                Ish grafiklari
              </h3>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={openCreateSchedule}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1220] px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                Yangi grafik
              </button>
            )}
          </div>

          {loading ? (
            <div className="h-40 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ) : (
            <div className="space-y-4">
              {schedules.map((sched) => (
                <div
                  key={sched.id}
                  className="rounded-xl border border-slate-200 bg-white p-5"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-display text-base font-semibold text-slate-900">
                          {sched.name}
                        </h4>
                        {sched.isDefault && (
                          <span className="text-xs font-semibold text-blue-700">· Asosiy</span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        {sched.description || 'Maxsus haftalik jadval'} · Ruxsat etilgan kechikish:{' '}
                        <span className="font-mono tabular-nums">{sched.graceMinutes} daq</span> ·{' '}
                        <span className="font-mono tabular-nums">{sched.employeeCount ?? 0}</span> xodim
                      </p>
                    </div>
                    {canEdit && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditSchedule(sched)}
                          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        {canDelete && !sched.isDefault && (
                          <button
                            type="button"
                            onClick={() => handleDeleteSchedule(sched.id)}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100 text-xs">
                    {ORDERED_DAYS.map((dayKey) => {
                      const cfg = sched.weeklyConfig[dayKey];
                      return (
                        <div key={dayKey} className="flex items-center justify-between py-2">
                          <span className="font-medium text-slate-700">
                            {DAY_LABELS_UZ[dayKey]}
                          </span>
                          {cfg.active ? (
                            <span className="font-mono text-slate-800 tabular-nums">
                              {cfg.start}–{cfg.end}
                              {cfg.breakMinutes > 0 && (
                                <span className="ml-2 text-slate-400">
                                  (tanaffus {cfg.breakMinutes} daq)
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="text-slate-400">Dam olish kuni</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Departments */}
        <div className="space-y-4 xl:col-span-5">
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-blue-700" />
            <h3 className="font-display text-lg font-semibold text-slate-900">Bo‘limlar</h3>
          </div>

          {canEdit && (
            <form
              onSubmit={handleAddDepartment}
              className="space-y-3 rounded-xl border border-slate-200 bg-white p-5"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Yangi bo‘lim nomi
                </label>
                <input
                  required
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                  placeholder="Masalan: Dasturlash, Savdo, Moliya"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Tavsif (ixtiyoriy)
                </label>
                <input
                  value={deptDesc}
                  onChange={(e) => setDeptDesc(e.target.value)}
                  placeholder="Bo‘lim faoliyati haqida qisqacha..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={deptSaving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B1220] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                {deptSaving ? 'Qo‘shilmoqda...' : 'Bo‘lim qo‘shish'}
              </button>
            </form>
          )}

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {departments.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-slate-500">
                Hali bo‘limlar yaratilmagan. Yuqoridagi forma orqali qo‘shishingiz mumkin.
              </div>
            ) : (
              departments.map((d) => (
                <div key={d.id} className="flex items-center justify-between px-5 py-3.5">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{d.name}</div>
                    <div className="text-xs text-slate-500">
                      {d.description || 'Tavsif kiritilmagan'} ·{' '}
                      <span className="font-mono tabular-nums">{d.employeeCount ?? 0}</span> xodim
                    </div>
                  </div>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => handleDeleteDepartment(d.id)}
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Schedule Create/Edit Modal */}
      {schedModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSaveSchedule}
            className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="font-display text-lg font-semibold text-slate-900">
                {editingSched ? 'Ish grafigini tahrirlash' : 'Yangi ish grafigi'}
              </h3>
              <button
                type="button"
                onClick={() => setSchedModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 p-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">Nomi *</label>
                  <input
                    required
                    value={schedName}
                    onChange={(e) => setSchedName(e.target.value)}
                    placeholder="Masalan: 5 kunlik grafik"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Kechikish uchun ruxsat (daqiqa)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={graceMinutes}
                    onChange={(e) => setGraceMinutes(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Tavsif</label>
                <input
                  value={schedDesc}
                  onChange={(e) => setSchedDesc(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={isDefault}
                  onChange={(e) => setIsDefault(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-700"
                />
                Asosiy standart grafik sifatida belgilash
              </label>

              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
                {ORDERED_DAYS.map((day) => {
                  const cfg = weeklyConfig[day];
                  return (
                    <div
                      key={day}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    >
                      <label className="flex w-32 cursor-pointer items-center gap-2 font-medium text-slate-800">
                        <input
                          type="checkbox"
                          checked={cfg.active}
                          onChange={(e) => updateDay(day, { active: e.target.checked })}
                          className="h-4 w-4 rounded border-slate-300 text-blue-700"
                        />
                        {DAY_LABELS_UZ[day]}
                      </label>

                      {cfg.active ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="time"
                            value={cfg.start}
                            onChange={(e) => updateDay(day, { start: e.target.value })}
                            className="rounded border border-slate-200 px-2 py-1 font-mono"
                          />
                          <span>—</span>
                          <input
                            type="time"
                            value={cfg.end}
                            onChange={(e) => updateDay(day, { end: e.target.value })}
                            className="rounded border border-slate-200 px-2 py-1 font-mono"
                          />
                          <span className="ml-2 text-slate-500">Tanaffus:</span>
                          <input
                            type="number"
                            min={0}
                            max={240}
                            value={cfg.breakMinutes}
                            onChange={(e) =>
                              updateDay(day, { breakMinutes: Number(e.target.value) })
                            }
                            className="w-16 rounded border border-slate-200 px-2 py-1 font-mono"
                          />
                          <span className="text-slate-400">daq</span>
                        </div>
                      ) : (
                        <span className="text-slate-400">Dam olish kuni</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setSchedModalOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                disabled={schedSaving}
                className="rounded-lg bg-[#0B1220] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {schedSaving ? 'Saqlanmoqda...' : 'Saqlash'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
