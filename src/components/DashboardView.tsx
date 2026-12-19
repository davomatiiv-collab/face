import { useEffect, useState } from 'react';
import {
  Users,
  UserCheck,
  Building2,
  UserX,
  Clock,
  Timer,
  AlertTriangle,
  ScanFace,
  ArrowUpRight,
  RefreshCw,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { authFetch } from '../lib/session-client.ts';
import type { DashboardPayload } from '../types/api.ts';
import { formatMinutesShort, formatTashkentDateTime, formatTashkentTime } from '../lib/attendance-math.ts';

interface DashboardViewProps {
  onNavigate: (tab: string) => void;
}

function statusMeta(status: string): { label: string; className: string } {
  switch (status) {
    case 'present':
      return { label: 'O‘z vaqtida', className: 'text-emerald-700' };
    case 'late':
      return { label: 'Kechikkan', className: 'text-amber-700' };
    case 'absent':
      return { label: 'Kelmagan', className: 'text-red-700' };
    case 'excused':
      return { label: 'Sababli', className: 'text-blue-700' };
    default:
      return { label: 'Dam olish', className: 'text-slate-500' };
  }
}

export function DashboardView({ onNavigate }: DashboardViewProps) {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = async () => {
    setError(null);
    try {
      const res = await authFetch('/api/dashboard');
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'Ma‘lumotlarni yuklashda xatolik yuz berdi.');
      }
      const payload = (await res.json()) as DashboardPayload;
      setData(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
    const timer = window.setInterval(loadDashboard, 30000);
    return () => window.clearInterval(timer);
  }, []);

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white p-5" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
          <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white xl:col-span-2" />
          <div className="h-80 animate-pulse rounded-xl border border-slate-200 bg-white" />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
        <p className="font-semibold">{error}</p>
        <button
          type="button"
          onClick={loadDashboard}
          className="mt-3 inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Qayta urinish
        </button>
      </div>
    );
  }

  const stats = data!.stats;
  const totalHoursText = `${(stats.totalWorkedMinutesToday / 60).toFixed(1)} soat`;

  const kpis = [
    {
      label: 'Jami xodimlar',
      value: String(stats.totalEmployees),
      sub: `${stats.enrolledFaces} nafar Face ID faol`,
      icon: Users,
      tone: 'text-slate-900',
      iconColor: 'text-blue-700 bg-blue-50',
    },
    {
      label: 'Bugun kelganlar',
      value: String(stats.presentToday),
      sub:
        stats.totalEmployees > 0
          ? `${Math.round((stats.presentToday / stats.totalEmployees) * 100)}% davomat`
          : '0% davomat',
      icon: UserCheck,
      tone: 'text-emerald-700',
      iconColor: 'text-emerald-700 bg-emerald-50',
    },
    {
      label: 'Hozir ofisda',
      value: String(stats.currentlyInOffice),
      sub: 'Chiqish qayd etilmagan',
      icon: Building2,
      tone: 'text-blue-700',
      iconColor: 'text-blue-700 bg-blue-50',
    },
    {
      label: 'Kelmaganlar',
      value: String(stats.absentToday),
      sub: 'Ish grafigi bo‘yicha kutilgan',
      icon: UserX,
      tone: stats.absentToday > 0 ? 'text-red-700' : 'text-slate-900',
      iconColor: 'text-red-700 bg-red-50',
    },
    {
      label: 'Kechikkanlar',
      value: String(stats.lateToday),
      sub: 'Ruxsat etilgan vaqtdan oshgan',
      icon: Clock,
      tone: stats.lateToday > 0 ? 'text-amber-700' : 'text-slate-900',
      iconColor: 'text-amber-700 bg-amber-50',
    },
    {
      label: 'Bugungi umumiy ish soatlari',
      value: totalHoursText,
      sub: 'Jonli hisob-kitob (Asia/Tashkent)',
      icon: Timer,
      tone: 'text-slate-900',
      iconColor: 'text-slate-700 bg-slate-100',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Empty onboarding banner if no employees yet */}
      {stats.totalEmployees === 0 && (
        <div className="flex flex-col gap-4 rounded-xl border border-blue-200 bg-blue-50/70 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Tizim ishlashga tayyor
            </h2>
            <p className="text-sm text-slate-600">
              Ishni boshlash uchun avval xodim qo‘shing va uning yuzini Face ID moduli orqali
              ro‘yxatdan o‘tkazing.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('employees')}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0B1220] px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              Xodim qo‘shish
              <ArrowUpRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {kpis.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.label}
              className="flex items-start justify-between rounded-xl border border-slate-200 bg-white p-5 transition-colors hover:border-slate-300"
            >
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-500">{item.label}</p>
                <p className={`font-mono text-3xl font-semibold tracking-tight tabular-nums ${item.tone}`}>
                  {item.value}
                </p>
                <p className="text-xs text-slate-500">{item.sub}</p>
              </div>
              <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${item.iconColor}`}>
                <Icon className="h-5 w-5" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-6 xl:col-span-2">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900">
                7 kunlik davomat dinamikasi
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                O‘z vaqtida · Kechikkan · Kelmagan xodimlar kesimida
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span>O‘z vaqtida (yashil)</span>
              <span>·</span>
              <span>Kechikkan (sariq)</span>
              <span>·</span>
              <span>Kelmagan (kulrang)</span>
            </div>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data!.weeklyTrend} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                    backgroundColor: '#ffffff',
                  }}
                />
                <Bar dataKey="present" name="O‘z vaqtida" stackId="a" fill="#16a34a" radius={[0, 0, 0, 0]} />
                <Bar dataKey="late" name="Kechikkan" stackId="a" fill="#d97706" radius={[0, 0, 0, 0]} />
                <Bar dataKey="absent" name="Kelmagan" stackId="a" fill="#cbd5e1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="mb-5">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Bo‘limlar bo‘yicha bugun
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Faol xodimlar taqsimoti
            </p>
          </div>

          {data!.departmentStats.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center text-center text-sm text-slate-500">
              Hali bo‘limlarga biriktirilgan xodimlar yo‘q.
            </div>
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data!.departmentStats}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={96}
                    tick={{ fontSize: 12, fill: '#334155' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="present" name="O‘z vaqtida" stackId="b" fill="#1d4ed8" />
                  <Bar dataKey="late" name="Kechikkan" stackId="b" fill="#d97706" />
                  <Bar dataKey="absent" name="Kelmagan" stackId="b" fill="#e2e8f0" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Recent Attendance & Unknown Person Security Alerts */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white xl:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Oxirgi davomat qaydlari
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="text-xs font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              Barchasini ko‘rish
            </button>
          </div>

          {data!.recentRecords.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
              <ScanFace className="h-8 w-8 text-slate-300" />
              <p className="mt-3 text-sm font-medium text-slate-700">
                Hozircha davomat qaydlari mavjud emas
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Face ID terminalini ochib birinchi kirishni qayd eting.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('face-terminal')}
                className="mt-4 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
              >
                Face ID terminalini ochish
              </button>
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
                    <th className="px-6 py-3 text-right">Holat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data!.recentRecords.map((row) => {
                    const meta = statusMeta(row.status);
                    return (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="px-6 py-3">
                          <div className="font-medium text-slate-900">
                            {row.firstName} {row.lastName}
                          </div>
                          <div className="text-xs text-slate-500">
                            {row.departmentName ?? 'Bo‘limsiz'} · {row.source === 'face_id' ? 'Face ID' : 'Qo‘lda'}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600 tabular-nums">
                          {row.workDate}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-800 tabular-nums">
                          {formatTashkentTime(row.checkInAt)}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-800 tabular-nums">
                          {formatTashkentTime(row.checkOutAt)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs text-slate-800 tabular-nums">
                          {row.workedMinutes > 0 ? formatMinutesShort(row.workedMinutes) : '—'}
                        </td>
                        <td className={`px-6 py-3 text-right text-xs font-semibold ${meta.className}`}>
                          {meta.label}
                          {row.lateMinutes > 0 && (
                            <span className="ml-1 font-mono font-normal tabular-nums">
                              (+{row.lateMinutes}d)
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Xavfsizlik ogohlantirishlari
            </h3>
            <AlertTriangle className="h-4 w-4 text-amber-600" />
          </div>

          {data!.recentAlerts.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500">
              Noma‘lum shaxs aniqlanmadi. Barcha kirish urinishlari toza.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {data!.recentAlerts.map((alert) => (
                <div key={alert.id} className="px-6 py-3.5">
                  <p className="text-xs font-medium text-red-700">Noma‘lum shaxs aniqlandi</p>
                  <p className="mt-1 text-xs text-slate-600">{alert.note}</p>
                  <p className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                    {formatTashkentDateTime(alert.createdAt)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
