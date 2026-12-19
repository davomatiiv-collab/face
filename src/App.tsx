import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  ScanFace,
  Users,
  ClipboardCheck,
  BarChart3,
  CalendarClock,
  ShieldCheck,
  LogOut,
  Menu,
  X,
  Clock,
} from 'lucide-react';
import type { UserProfile } from './types/api.ts';
import {
  authFetch,
  clearSessionToken,
  setUnauthorizedHandler,
} from './lib/session-client.ts';
import { LoginView } from './components/LoginView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { FaceTerminalView } from './components/FaceTerminalView.tsx';
import { EmployeesView } from './components/EmployeesView.tsx';
import { AttendanceView } from './components/AttendanceView.tsx';
import { ReportsView } from './components/ReportsView.tsx';
import { SchedulesView } from './components/SchedulesView.tsx';
import { AdminView } from './components/AdminView.tsx';

type NavTab =
  | 'dashboard'
  | 'face-terminal'
  | 'employees'
  | 'attendance'
  | 'reports'
  | 'schedules'
  | 'admin';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Boshqaruv paneli', icon: LayoutDashboard },
  { id: 'face-terminal', label: 'Face ID terminal', icon: ScanFace },
  { id: 'employees', label: 'Xodimlar', icon: Users },
  { id: 'attendance', label: 'Davomat jurnali', icon: ClipboardCheck },
  { id: 'reports', label: 'Hisobotlar', icon: BarChart3 },
  { id: 'schedules', label: 'Grafik va bo‘limlar', icon: CalendarClock },
  { id: 'admin', label: 'Admin panel', icon: ShieldCheck },
];

const ROLE_LABELS_UZ: Record<string, string> = {
  admin: 'Administrator',
  hr_manager: 'HR menejer',
  viewer: 'Kuzatuvchi',
};

export default function App() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')
      ? 'admin'
      : 'dashboard',
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    const t = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSessionToken();
      setProfile(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const handleLogout = async () => {
    try {
      await authFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore logout error
    }
    clearSessionToken();
    setProfile(null);
    setActiveTab('dashboard');
  };

  if (!profile) {
    return (
      <LoginView
        onLoginSuccess={(user) => {
          setProfile(user);
          if (user.role === 'admin') {
            setActiveTab('admin');
          } else {
            setActiveTab('dashboard');
          }
        }}
      />
    );
  }

  const currentNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  const handleSelectTab = (tab: string) => {
    setActiveTab(tab as NavTab);
    setMobileMenuOpen(false);
  };

  return (
    <div className="flex min-h-screen bg-[#F4F6FA] text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Dark Navy Corporate Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col bg-[#0B1220] text-slate-300 transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-white/10 px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <ScanFace className="h-4.5 w-4.5" />
            </div>
            <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
              Face ID Office
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:bg-white/8 hover:text-white'
                }`}
              >
                <Icon className="h-4.5 w-4.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-white/10 p-4">
          <div className="mb-3 space-y-0.5 px-1">
            <p className="truncate text-sm font-semibold text-white">
              {profile.fullName || profile.username}
            </p>
            <p className="truncate text-xs text-slate-400">
              {profile.username} · {ROLE_LABELS_UZ[profile.role] ?? profile.role}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10"
          >
            <LogOut className="h-4 w-4" />
            Chiqish
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur-xs sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Menyuni ochish"
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="truncate font-display text-lg font-bold tracking-tight text-slate-900">
              {currentNav.label}
            </h1>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <div className="hidden items-center gap-2 font-mono text-xs font-medium text-slate-600 tabular-nums sm:flex">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              <span>
                {clock.toLocaleDateString('uz-UZ', {
                  timeZone: 'Asia/Tashkent',
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                })}
              </span>
              <span>·</span>
              <span>
                {clock.toLocaleTimeString('uz-UZ', {
                  timeZone: 'Asia/Tashkent',
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                  hour12: false,
                })}
              </span>
            </div>

            {activeTab !== 'face-terminal' && (
              <button
                type="button"
                onClick={() => setActiveTab('face-terminal')}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
              >
                <ScanFace className="h-4 w-4" />
                Face ID
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto max-w-[1440px]">
            {activeTab === 'dashboard' && <DashboardView onNavigate={handleSelectTab} />}
            {activeTab === 'face-terminal' && <FaceTerminalView />}
            {activeTab === 'employees' && <EmployeesView userRole={profile.role} />}
            {activeTab === 'attendance' && <AttendanceView userRole={profile.role} />}
            {activeTab === 'reports' && <ReportsView />}
            {activeTab === 'schedules' && <SchedulesView userRole={profile.role} />}
            {activeTab === 'admin' && <AdminView currentUser={profile} />}
          </div>
        </main>
      </div>
    </div>
  );
}
