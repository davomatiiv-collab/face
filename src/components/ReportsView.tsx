import { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText, BarChart3 } from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import type {
  AttendanceRecordItem,
  DepartmentItem,
  ReportSummaryRow,
} from '../types/api.ts';
import { formatMinutesShort, getTashkentDateString } from '../lib/attendance-math.ts';
import { exportReportToExcel, exportReportToPdf } from '../lib/exports.ts';

type Preset = 'daily' | 'weekly' | 'monthly' | 'custom';

function computePresetDates(preset: Preset): { start: string; end: string } {
  const today = getTashkentDateString();
  if (preset === 'daily') return { start: today, end: today };
  if (preset === 'weekly') {
    const dt = new Date(`${today}T12:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() - 6);
    return { start: dt.toISOString().slice(0, 10), end: today };
  }
  if (preset === 'monthly') {
    return { start: `${today.slice(0, 8)}01`, end: today };
  }
  return { start: `${today.slice(0, 8)}01`, end: today };
}

export function ReportsView() {
  const initial = computePresetDates('monthly');
  const [preset, setPreset] = useState<Preset>('monthly');
  const [startDate, setStartDate] = useState(initial.start);
  const [endDate, setEndDate] = useState(initial.end);
  const [departmentId, setDepartmentId] = useState('');

  const [departments, setDepartments] = useState<DepartmentItem[]>([]);
  const [summary, setSummary] = useState<ReportSummaryRow[]>([]);
  const [detailed, setDetailed] = useState<AttendanceRecordItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDepartments = async () => {
    try {
      const res = await authFetch('/api/departments');
      if (res.ok) {
        const data = await res.json();
        setDepartments(data.departments ?? []);
      }
    } catch {
      // ignore
    }
  };

  const loadReport = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ startDate, endDate });
      if (departmentId) params.set('departmentId', departmentId);
      const res = await authFetch(`/api/reports/summary?${params.toString()}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'Hisobotni shakllantirishda xatolik.');
      }
      const data = await res.json();
      setSummary(data.summary ?? []);
      setDetailed(data.detailedRecords ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDepartments();
  }, []);

  useEffect(() => {
    void loadReport();
  }, [startDate, endDate, departmentId]);

  const handlePreset = (next: Preset) => {
    setPreset(next);
    if (next !== 'custom') {
      const range = computePresetDates(next);
      setStartDate(range.start);
      setEndDate(range.end);
    }
  };

  const totals = summary.reduce(
    (acc, r) => ({
      present: acc.present + r.presentDays,
      absent: acc.absent + r.absentDays,
      late: acc.late + r.lateCount,
      worked: acc.worked + r.totalWorkedMinutes,
      overtime: acc.overtime + r.totalOvertimeMinutes,
    }),
    { present: 0, absent: 0, late: 0, worked: 0, overtime: 0 },
  );

  return (
    <div className="space-y-5">
      {/* Controls Bar */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: 'daily', label: 'Kunlik' },
                { id: 'weekly', label: 'Haftalik' },
                { id: 'monthly', label: 'Oylik' },
                { id: 'custom', label: 'Ixtiyoriy' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handlePreset(opt.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  preset === opt.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-600">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setPreset('custom');
                setStartDate(e.target.value);
              }}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs text-slate-800"
            />
            <span>—</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setPreset('custom');
                setEndDate(e.target.value);
              }}
              className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs text-slate-800"
            />
          </div>

          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="">Barcha bo‘limlar</option>
            {departments.map((d) => (
              <option key={d.id} value={String(d.id)}>
                {d.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={summary.length === 0}
            onClick={() => exportReportToExcel({ startDate, endDate, summary, detailed })}
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Excel (.xlsx)
          </button>
          <button
            type="button"
            disabled={summary.length === 0}
            onClick={() => exportReportToPdf({ startDate, endDate, summary })}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0B1220] px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <FileText className="h-4 w-4" />
            PDF yuklash
          </button>
        </div>
      </div>

      {/* Aggregate Totals Strip */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Jami kelgan kunlar</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
            {totals.present}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Jami kelmaganlar</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-red-700 tabular-nums">
            {totals.absent}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Kechikishlar soni</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {totals.late}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Umumiy ish soati</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMinutesShort(totals.worked)}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Ortiqcha ish soati</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-blue-700 tabular-nums">
            {formatMinutesShort(totals.overtime)}
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Report Table */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        {loading ? (
          <div className="space-y-3 p-6">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : summary.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <BarChart3 className="h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-slate-800">
              Hisobot uchun xodimlar ma‘lumoti mavjud emas
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Xodimlar qo‘shilgach, ushbu bo‘limda avtomatik hisob-kitob va eksport ishlaydi.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Xodim</th>
                  <th className="px-4 py-3">Bo‘lim</th>
                  <th className="px-4 py-3 text-right">Ish kunlari</th>
                  <th className="px-4 py-3 text-right">Kelgan</th>
                  <th className="px-4 py-3 text-right">Kelmagan</th>
                  <th className="px-4 py-3 text-right">Kechikishlar</th>
                  <th className="px-4 py-3 text-right">Ishlagan soat</th>
                  <th className="px-4 py-3 text-right">Ortiqcha</th>
                  <th className="px-6 py-3 text-right">Davomat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.map((row) => (
                  <tr key={row.employeeId} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3">
                      <div className="font-semibold text-slate-900">{row.fullName}</div>
                      <div className="text-xs text-slate-500">
                        {row.position} · {row.employeeCode}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{row.departmentName}</td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                      {row.totalWorkDays}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-emerald-700 tabular-nums">
                      {row.presentDays}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold text-red-700 tabular-nums">
                      {row.absentDays}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                      {row.lateCount > 0 ? (
                        <span className="text-amber-700">
                          {row.lateCount} ({row.totalLateMinutes}d)
                        </span>
                      ) : (
                        <span className="text-slate-400">0</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-medium text-slate-900 tabular-nums">
                      {formatMinutesShort(row.totalWorkedMinutes)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums">
                      {row.totalOvertimeMinutes > 0 ? (
                        <span className="text-blue-700">+{formatMinutesShort(row.totalOvertimeMinutes)}</span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="px-6 py-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {row.attendanceRate}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
