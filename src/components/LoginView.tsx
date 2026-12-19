import { useState } from 'react';
import { ShieldCheck, ScanFace, Lock, ArrowRight, Eye, EyeOff, User } from 'lucide-react';
import type { UserProfile } from '../types/api.ts';
import { setSessionToken } from '../lib/session-client.ts';

interface LoginViewProps {
  onLoginSuccess: (user: UserProfile) => void;
}

export function LoginView({ onLoginSuccess }: LoginViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('Login va parolni kiriting.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.trim(),
          password,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body.error ?? 'Login yoki parol noto‘g‘ri.');
      }
      setSessionToken(body.token);
      onLoginSuccess(body.user as UserProfile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tizimga kirishda xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[#0B1220]">
      {/* Left Architectural Visual Panel */}
      <div className="relative hidden lg:flex lg:col-span-7 flex-col justify-between overflow-hidden bg-[#0F172A] p-12">
        {!imgFailed ? (
          <img
            src="/src/assets/images/office_lobby_dark_1797656516882.jpg"
            alt="Zamonaviy korporativ ofis binosi"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center opacity-70"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#0B1220] via-[#10203E] to-[#1E3A8A]/40" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B1220] via-[#0B1220]/55 to-[#0B1220]/30" />

        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-600 text-white">
            <ScanFace className="h-5 w-5" />
          </div>
          <span className="font-display text-xl font-bold tracking-tight text-white">
            Face ID Office
          </span>
        </div>

        <div className="relative z-10 max-w-xl space-y-6">
          <h1 className="font-display text-4xl font-bold leading-tight tracking-tight text-white xl:text-5xl">
            Xodimlar davomatini aniq biometrik nazorat qiling.
          </h1>
          <p className="text-base leading-relaxed text-slate-200">
            Haqiqiy kamera orqali yuzni tanish, jonlilik tekshiruvi (liveness detection),
            avtomatik ish soatlari hisob-kitobi hamda PostgreSQL bazasidagi shifrlangan
            korporativ hisobotlar.
          </p>

          <div className="grid grid-cols-3 gap-6 border-t border-white/15 pt-6">
            <div>
              <div className="font-mono text-sm font-semibold text-white tabular-nums">128-D</div>
              <div className="mt-1 text-xs text-slate-300">Biometrik vektor</div>
            </div>
            <div>
              <div className="font-mono text-sm font-semibold text-white tabular-nums">AES-256</div>
              <div className="mt-1 text-xs text-slate-300">Shifrlangan saqlash</div>
            </div>
            <div>
              <div className="font-mono text-sm font-semibold text-white tabular-nums">UTC+5</div>
              <div className="mt-1 text-xs text-slate-300">Toshkent vaqti</div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Login + Password Form */}
      <div className="flex lg:col-span-5 flex-col justify-center bg-white px-6 py-12 sm:px-12 lg:px-16">
        <div className="mx-auto w-full max-w-md space-y-8">
          <div className="flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0B1220] text-white">
              <ScanFace className="h-5 w-5" />
            </div>
            <span className="font-display text-xl font-bold tracking-tight text-slate-900">
              Face ID Office
            </span>
          </div>

          <div className="space-y-2">
            <h2 className="font-display text-3xl font-bold tracking-tight text-slate-900">
              Admin panelga kirish
            </h2>
            <p className="text-sm leading-relaxed text-slate-600">
              Face ID Office boshqaruv paneli va admin bo‘limiga kirish uchun login va
              parolingizni kiriting.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="login-username"
                className="mb-1.5 block text-xs font-semibold text-slate-700"
              >
                Login
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Loginni kiriting"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-3 pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-xs font-semibold text-slate-700"
              >
                Parol
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Parolni kiriting"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-3 pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex w-full items-center justify-center gap-2.5 rounded-lg bg-[#0B1220] px-5 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="whitespace-nowrap">
                {loading ? 'Tekshirilmoqda...' : 'Kirish'}
              </span>
              {!loading && <ArrowRight className="h-4 w-4 shrink-0" />}
            </button>
          </form>

          <div className="space-y-4 border-t border-slate-200 pt-6">
            <div className="flex items-start gap-3 text-xs leading-relaxed text-slate-600">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
              <span>
                Yangi login va parollarni faqat Administrator panelida («Rollar va ruxsatlar»
                bo‘limi) yaratish va boshqarish mumkin.
              </span>
            </div>
            <div className="flex items-start gap-3 text-xs leading-relaxed text-slate-600">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
              <span>
                Barcha parollar serverda shifrlangan (scrypt hash) holda saqlanadi, biometrik
                ma‘lumotlar esa AES-256-GCM bilan himoyalangan.
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
