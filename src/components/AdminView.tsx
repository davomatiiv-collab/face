import { useEffect, useState } from 'react';
import {
  Download,
  ShieldCheck,
  Users,
  History,
  Plus,
  KeyRound,
  Trash2,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/session-client.ts';
import type { AuditLogItem, UserProfile, UserRole } from '../types/api.ts';
import { formatTashkentDateTime } from '../lib/attendance-math.ts';

interface AdminViewProps {
  currentUser: UserProfile;
}

const ACTION_LABELS_UZ: Record<string, string> = {
  department_create: 'Bo‘lim qo‘shildi',
  department_update: 'Bo‘lim yangilandi',
  department_delete: 'Bo‘lim o‘chirildi',
  schedule_create: 'Grafik yaratildi',
  schedule_update: 'Grafik yangilandi',
  schedule_delete: 'Grafik o‘chirildi',
  employee_create: 'Xodim qo‘shildi',
  employee_update: 'Xodim yangilandi',
  employee_delete: 'Xodim o‘chirildi',
  face_enroll: 'Face ID ro‘yxatga olindi',
  face_delete: 'Face ID o‘chirildi',
  face_check_in: 'Face ID kirish',
  face_check_out: 'Face ID chiqish',
  unknown_face_alert: 'Noma‘lum shaxs ogohlantirishi',
  attendance_manual_override: 'Qo‘lda davomat tuzatish',
  user_login: 'Tizimga kirish',
  user_logout: 'Tizimdan chiqish',
  user_create: 'Yangi login yaratildi',
  user_password_reset: 'Parol yangilandi',
  user_status_update: 'Hisob holati o‘zgartirildi',
  user_delete: 'Hisob o‘chirildi',
  user_role_update: 'Rol o‘zgartirildi',
  backup_export: 'Zaxira nusxa eksporti',
};

export function AdminView({ currentUser }: AdminViewProps) {
  const isAdmin = currentUser.role === 'admin';
  const [tab, setTab] = useState<'users' | 'audit' | 'security'>('users');
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [actionFilter, setActionFilter] = useState('');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Create user modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    fullName: '',
    username: '',
    password: '',
    role: 'hr_manager' as UserRole,
  });
  const [creating, setCreating] = useState(false);

  // Reset password modal state
  const [passwordTarget, setPasswordTarget] = useState<UserProfile | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetting, setResetting] = useState(false);

  const loadData = async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const qs = actionFilter ? `?action=${encodeURIComponent(actionFilter)}` : '';
      const [logsRes, usersRes] = await Promise.all([
        authFetch(`/api/audit-logs${qs}`),
        authFetch('/api/users'),
      ]);
      if (!logsRes.ok || !usersRes.ok) {
        throw new Error('Admin ma‘lumotlarini yuklashda xatolik.');
      }
      const [lData, uData] = await Promise.all([logsRes.json(), usersRes.json()]);
      setLogs(lData.logs ?? []);
      setUsers(uData.users ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [actionFilter]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCreating(true);
    try {
      const res = await authFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          fullName: createForm.fullName.trim(),
          username: createForm.username.trim(),
          password: createForm.password,
          role: createForm.role,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error ?? 'Hisob yaratishda xatolik.');
      }
      setNotice(`Yangi foydalanuvchi yaratildi: ${body.user.username}`);
      setCreateOpen(false);
      setCreateForm({ fullName: '', username: '', password: '', role: 'hr_manager' });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setCreating(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordTarget) return;
    setError(null);
    setNotice(null);
    setResetting(true);
    try {
      const res = await authFetch(`/api/users/${passwordTarget.id}/password`, {
        method: 'PUT',
        body: JSON.stringify({ password: newPassword }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error ?? 'Parolni yangilashda xatolik.');
      }
      setNotice(`${passwordTarget.username} paroli muvaffaqiyatli yangilandi.`);
      setPasswordTarget(null);
      setNewPassword('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setResetting(false);
    }
  };

  const handleRoleChange = async (userId: number, role: UserRole) => {
    setError(null);
    try {
      const res = await authFetch(`/api/users/${userId}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'Rolni o‘zgartirishda xatolik.');
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    }
  };

  const handleToggleStatus = async (u: UserProfile) => {
    setError(null);
    try {
      const res = await authFetch(`/api/users/${u.id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !u.isActive }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'Holatni o‘zgartirishda xatolik.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    }
  };

  const handleDeleteUser = async (u: UserProfile) => {
    setError(null);
    try {
      const res = await authFetch(`/api/users/${u.id}`, { method: 'DELETE' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'O‘chirishda xatolik.');
      setNotice(`${u.username} hisobi o‘chirildi.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    }
  };

  const handleBackupDownload = async () => {
    setExporting(true);
    setError(null);
    try {
      const res = await authFetch('/api/backup/export');
      if (!res.ok) throw new Error('Zaxira nusxasini yuklab olishda xatolik.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `face-id-office-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setExporting(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
        <ShieldCheck className="mx-auto h-10 w-10 text-slate-300" />
        <h3 className="mt-3 font-display text-lg font-semibold text-slate-900">
          Faqat administratorlar uchun
        </h3>
        <p className="mt-1 text-sm text-slate-500">
          Login va parollar, rollar, audit jurnali hamda zaxira nusxalari faqat Admin huquqiga
          ega foydalanuvchilar uchun ochiq.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3.5">
        <div className="inline-flex rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
              tab === 'users' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Login va parollar
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
              tab === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Audit jurnali
          </button>
          <button
            type="button"
            onClick={() => setTab('security')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
              tab === 'security' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Xavfsizlik va zaxira
          </button>
        </div>

        <div className="flex items-center gap-2">
          {tab === 'users' && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setCreateOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Yangi login qo‘shish
            </button>
          )}
          <button
            type="button"
            onClick={handleBackupDownload}
            disabled={exporting}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0B1220] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            {exporting ? 'Tayyorlanmoqda...' : 'Zaxira nusxa'}
          </button>
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {tab === 'users' && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-6 py-3">Foydalanuvchi</th>
                  <th className="px-4 py-3">Login</th>
                  <th className="px-4 py-3">Holat</th>
                  <th className="px-4 py-3">Rol</th>
                  <th className="px-6 py-3 text-right">Parol va amallar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-6 py-3.5">
                      <div className="font-semibold text-slate-900">
                        {u.fullName || u.username}
                      </div>
                      <div className="font-mono text-xs text-slate-400 tabular-nums">
                        {formatTashkentDateTime(u.createdAt)}
                      </div>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs font-semibold text-slate-800">
                      {u.username}
                    </td>
                    <td className="px-4 py-3.5">
                      <button
                        type="button"
                        disabled={u.uid === currentUser.uid}
                        onClick={() => handleToggleStatus(u)}
                        className={`text-xs font-semibold disabled:opacity-70 ${
                          u.isActive ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {u.isActive ? 'Faol' : 'Bloklangan'}
                      </button>
                    </td>
                    <td className="px-4 py-3.5">
                      <select
                        value={u.role}
                        disabled={u.uid === currentUser.uid}
                        onChange={(e) => handleRoleChange(u.id, e.target.value as UserRole)}
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 disabled:opacity-60"
                      >
                        <option value="admin">Admin</option>
                        <option value="hr_manager">HR Menejer</option>
                        <option value="viewer">Kuzatuvchi</option>
                      </select>
                    </td>
                    <td className="px-6 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setPasswordTarget(u);
                            setNewPassword('');
                            setError(null);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Parolni o‘zgartirish
                        </button>
                        {u.uid !== currentUser.uid && (
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(u)}
                            title="Hisobni o‘chirish"
                            className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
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
        </div>
      )}

      {tab === 'audit' && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Oxirgi tizim harakatlari
            </h3>
            <select
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700"
            >
              <option value="">Barcha harakatlar</option>
              <option value="user_login">Tizimga kirishlar</option>
              <option value="user_create">Yangi loginlar</option>
              <option value="user_password_reset">Parol yangilashlar</option>
              <option value="unknown_face_alert">Noma‘lum shaxs ogohlantirishlari</option>
              <option value="attendance_manual_override">Qo‘lda tuzatishlar</option>
              <option value="face_check_in">Face ID kirish</option>
              <option value="face_check_out">Face ID chiqish</option>
            </select>
          </div>

          {loading ? (
            <div className="p-6 text-sm text-slate-500">Yuklanmoqda...</div>
          ) : logs.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-500">
              Audit yozuvlari topilmadi.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 font-medium text-slate-500">
                  <tr>
                    <th className="px-5 py-3">Vaqt</th>
                    <th className="px-4 py-3">Login</th>
                    <th className="px-4 py-3">Harakat</th>
                    <th className="px-5 py-3">Tafsilot / Izoh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                        {formatTashkentDateTime(log.createdAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800">{log.actorEmail || '—'}</div>
                        <div className="text-[11px] text-slate-400">{log.actorRole}</div>
                      </td>
                      <td
                        className={`px-4 py-3 font-semibold whitespace-nowrap ${
                          log.action === 'unknown_face_alert'
                            ? 'text-red-700'
                            : log.action === 'attendance_manual_override'
                              ? 'text-amber-700'
                              : 'text-slate-800'
                        }`}
                      >
                        {ACTION_LABELS_UZ[log.action] ?? log.action}
                      </td>
                      <td className="px-5 py-3 text-slate-600">{log.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'security' && (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Kirish va parollar xavfsizligi
            </h3>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-600">
              <li>· Barcha parollar tasodifiy salt bilan scrypt algoritmida shifrlangan holda PostgreSQL bazasida saqlanadi.</li>
              <li>· Sessiya tokeni faqat xotirada (in-memory) saqlanadi va HMAC-SHA256 bilan serverda imzolanadi.</li>
              <li>· Administrator istalgan payt yangi foydalanuvchiga login va parol berishi, parolni yangilashi yoki hisobni bloklashi mumkin.</li>
            </ul>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Biometrik himoya va audit
            </h3>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-600">
              <li>· Yuz rasmlari serverda saqlanmaydi — faqat AES-256-GCM bilan shifrlangan 128-D matematik vektorlar saqlanadi.</li>
              <li>· Har bir Face ID tekshiruvidan oldin jonlilik tekshiruvi (ko‘z pirpiratish / bosh burish) talab etiladi.</li>
              <li>· Barcha kirishlar, parol o‘zgarishlari va qo‘lda davomat tuzatishlari audit jurnaliga yoziladi.</li>
            </ul>
          </div>
        </div>
      )}

      {/* Create Login/Password User Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleCreateUser}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="font-display text-lg font-semibold text-slate-900">
                Yangi login va parol yaratish
              </h3>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4 p-6">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  Ism-familiya *
                </label>
                <input
                  required
                  value={createForm.fullName}
                  onChange={(e) => setCreateForm({ ...createForm, fullName: e.target.value })}
                  placeholder="Masalan: Jasur Karimov"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Login *</label>
                <input
                  required
                  value={createForm.username}
                  onChange={(e) => setCreateForm({ ...createForm, username: e.target.value })}
                  placeholder="Masalan: hr_jasur"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Parol *</label>
                <input
                  required
                  type="text"
                  minLength={4}
                  value={createForm.password}
                  onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                  placeholder="Kamida 4 ta belgi"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Rol</label>
                <select
                  value={createForm.role}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, role: e.target.value as UserRole })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none"
                >
                  <option value="admin">Admin (to‘liq huquq)</option>
                  <option value="hr_manager">HR Menejer (xodimlar va Face ID)</option>
                  <option value="viewer">Kuzatuvchi (faqat ko‘rish)</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-[#0B1220] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {creating ? 'Yaratilmoqda...' : 'Yaratish'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Reset Password Modal */}
      {passwordTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <form
            onSubmit={handleResetPassword}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h3 className="font-display text-lg font-semibold text-slate-900">
                  Parolni yangilash
                </h3>
                <p className="font-mono text-xs text-slate-500">{passwordTarget.username}</p>
              </div>
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="p-6">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Yangi parol *
              </label>
              <input
                required
                type="text"
                minLength={4}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Kamida 4 ta belgi"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
              <button
                type="button"
                onClick={() => setPasswordTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                disabled={resetting}
                className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60"
              >
                {resetting ? 'Saqlanmoqda...' : 'Parolni saqlash'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
