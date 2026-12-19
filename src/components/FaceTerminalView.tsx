import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  RefreshCw,
  Eye,
  ScanFace,
  Clock,
} from 'lucide-react';
import {
  detectSingleFaceWithBiometrics,
  drawFaceOverlay,
  getCameraErrorMessage,
  loadFaceModels,
} from '../lib/face-engine.ts';
import { authFetch } from '../lib/session-client.ts';
import type { RecognitionResponse } from '../types/api.ts';
import { formatTashkentTime } from '../lib/attendance-math.ts';

interface SessionLogItem {
  id: string;
  time: string;
  result: RecognitionResponse;
}

export function FaceTerminalView() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Liveness tracking refs across consecutive live video frames
  const earWindowRef = useRef<number[]>([]);
  const yawWindowRef = useRef<number[]>([]);
  const lastRecognitionMsRef = useRef<number>(0);
  const verifyingRef = useRef<boolean>(false);

  const [mode, setMode] = useState<'auto' | 'check_in' | 'check_out'>('auto');
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [modelMsg, setModelMsg] = useState('Face ID neyron modellari yuklanmoqda...');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [faceCount, setFaceCount] = useState(0);
  const [livenessProgress, setLivenessProgress] = useState(0);
  const [livenessVerified, setLivenessVerified] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const [lastResult, setLastResult] = useState<RecognitionResponse | null>(null);
  const [sessionLog, setSessionLog] = useState<SessionLogItem[]>([]);
  const [currentTime, setCurrentTime] = useState(() => new Date());

  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const t = window.setInterval(() => setCurrentTime(new Date()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
    earWindowRef.current = [];
    yawWindowRef.current = [];
    setLivenessVerified(false);
    setLivenessProgress(0);
  };

  const startCamera = async () => {
    setCameraError(null);
    stopCamera();
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('NO_CAMERA_API');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user',
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
    } catch (err) {
      setCameraError(getCameraErrorMessage(err));
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await loadFaceModels((msg) => {
          if (active) setModelMsg(msg);
        });
        if (!active) return;
        setModelStatus('ready');
        await startCamera();
      } catch (err) {
        console.error('Face model load error:', err);
        if (active) {
          setModelStatus('error');
          setModelMsg('Face ID modellarini yuklab bo‘lmadi. Sahifani yangilab qayta urining.');
        }
      }
    })();

    return () => {
      active = false;
      stopCamera();
    };
  }, []);

  const submitRecognition = async (descriptor: number[]) => {
    if (verifyingRef.current) return;
    verifyingRef.current = true;
    setVerifying(true);
    try {
      const res = await authFetch('/api/face/recognize', {
        method: 'POST',
        body: JSON.stringify({
          descriptor,
          livenessVerified: true,
          mode: modeRef.current,
        }),
      });
      const payload = (await res.json()) as RecognitionResponse & { error?: string };
      if (!res.ok) {
        setLastResult({
          matched: false,
          action: 'unknown',
          message: payload.error ?? 'Tekshiruvda xatolik yuz berdi.',
        });
      } else {
        setLastResult(payload);
        setSessionLog((prev) => [
          {
            id: `${Date.now()}-${Math.random()}`,
            time: formatTashkentTime(new Date()),
            result: payload,
          },
          ...prev.slice(0, 14),
        ]);
      }
      lastRecognitionMsRef.current = Date.now();
    } catch {
      setLastResult({
        matched: false,
        action: 'unknown',
        message: 'Server bilan aloqa uzildi. Qayta urinib ko‘ring.',
      });
    } finally {
      verifyingRef.current = false;
      setVerifying(false);
      // Reset liveness window so next person must also prove liveness
      earWindowRef.current = [];
      yawWindowRef.current = [];
      setLivenessVerified(false);
      setLivenessProgress(0);
    }
  };

  useEffect(() => {
    if (modelStatus !== 'ready' || !cameraActive) return;

    let cancelled = false;
    let rafId: number | null = null;
    let lastTick = 0;

    const loop = async (ts: number) => {
      if (cancelled) return;
      if (ts - lastTick >= 180 && videoRef.current && canvasRef.current) {
        lastTick = ts;
        try {
          const result = await detectSingleFaceWithBiometrics(videoRef.current);
          if (cancelled) return;
          setFaceCount(result.faceCount);

          if (!result.face || result.faceCount !== 1) {
            drawFaceOverlay(
              canvasRef.current,
              videoRef.current,
              result.face,
              result.faceCount > 1 ? '#ef4444' : '#3b82f6',
              true,
            );
            if (result.faceCount === 0) {
              earWindowRef.current = [];
              yawWindowRef.current = [];
              setLivenessProgress(0);
              setLivenessVerified(false);
            }
          } else {
            // Accumulate EAR (blink) and Yaw (head turn) across live frames
            const earWin = earWindowRef.current;
            const yawWin = yawWindowRef.current;
            earWin.push(result.face.ear);
            yawWin.push(result.face.yawRatio);
            if (earWin.length > 18) earWin.shift();
            if (yawWin.length > 18) yawWin.shift();

            const minEar = Math.min(...earWin);
            const maxEar = Math.max(...earWin);
            const earDelta = maxEar - minEar;

            const minYaw = Math.min(...yawWin);
            const maxYaw = Math.max(...yawWin);
            const yawDelta = maxYaw - minYaw;

            const blinkRatio = Math.min(1, earDelta / 0.055);
            const turnRatio = Math.min(1, yawDelta / 0.075);
            const progress = Math.round(Math.max(blinkRatio, turnRatio) * 100);
            setLivenessProgress(progress);

            const isLive = (earWin.length >= 4 && earDelta >= 0.055) || (yawWin.length >= 4 && yawDelta >= 0.075);
            setLivenessVerified(isLive);

            const frameColor = isLive ? '#22c55e' : '#3b82f6';
            drawFaceOverlay(canvasRef.current, videoRef.current, result.face, frameColor, true);

            const cooldownPassed = Date.now() - lastRecognitionMsRef.current > 4500;
            if (isLive && cooldownPassed && !verifyingRef.current && result.face.score >= 0.65) {
              void submitRecognition(result.face.descriptor);
            }
          }
        } catch {
          // ignore transient detection frame errors
        }
      }
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [modelStatus, cameraActive]);

  const resultTone = !lastResult
    ? null
    : lastResult.action === 'check_in' || lastResult.action === 'check_out'
      ? 'success'
      : lastResult.action === 'duplicate_blocked' || lastResult.action === 'already_completed'
        ? 'warning'
        : 'danger';

  return (
    <div className="space-y-6">
      {/* Terminal Controls Row */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="inline-flex rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: 'auto', label: 'Avtomatik' },
                { id: 'check_in', label: 'Faqat kirish' },
                { id: 'check_out', label: 'Faqat chiqish' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setMode(opt.id)}
                className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  mode === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="hidden items-center gap-2 font-mono text-sm font-medium text-slate-700 tabular-nums sm:flex">
            <Clock className="h-4 w-4 text-slate-400" />
            {currentTime.toLocaleTimeString('uz-UZ', {
              timeZone: 'Asia/Tashkent',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              hour12: false,
            })}
          </div>

          <button
            type="button"
            onClick={cameraActive ? stopCamera : startCamera}
            disabled={modelStatus !== 'ready'}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
              cameraActive
                ? 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                : 'bg-[#0B1220] text-white hover:bg-slate-800'
            }`}
          >
            {cameraActive ? <CameraOff className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
            {cameraActive ? 'Kamerani to‘xtatish' : 'Kamerani yoqish'}
          </button>
        </div>
      </div>

      {/* Main Split: Live Camera + Recognition Log */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-8">
          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-slate-200 bg-[#0B1220]">
            {modelStatus === 'loading' && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#0B1220] text-slate-200">
                <RefreshCw className="h-8 w-8 animate-spin text-blue-400" />
                <p className="text-sm font-medium">{modelMsg}</p>
              </div>
            )}

            {modelStatus === 'error' && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#0B1220] p-6 text-center text-slate-200">
                <ShieldAlert className="h-10 w-10 text-red-400" />
                <p className="max-w-md text-sm">{modelMsg}</p>
              </div>
            )}

            {cameraError && modelStatus === 'ready' && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-[#0B1220] p-6 text-center">
                <CameraOff className="h-10 w-10 text-red-400" />
                <div className="space-y-1">
                  <p className="text-base font-semibold text-white">Kameraga ulanib bo‘lmadi</p>
                  <p className="max-w-md text-sm text-slate-300">{cameraError}</p>
                </div>
                <button
                  type="button"
                  onClick={startCamera}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <RefreshCw className="h-4 w-4" />
                  Qayta ulanish
                </button>
              </div>
            )}

            {!cameraActive && !cameraError && modelStatus === 'ready' && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#0B1220] text-slate-300">
                <ScanFace className="h-12 w-12 text-slate-500" />
                <p className="text-sm">Kamera o‘chirilgan. Tanishni boshlash uchun kamerani yoqing.</p>
              </div>
            )}

            <video
              ref={videoRef}
              playsInline
              muted
              className="h-full w-full -scale-x-100 object-cover"
            />
            <canvas
              ref={canvasRef}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover"
            />

            {/* Measured bottom contrast scrim for live liveness guidance */}
            {cameraActive && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-5 py-4 text-white">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-sm font-medium">
                    <Eye className={`h-4 w-4 ${livenessVerified ? 'text-emerald-400' : 'text-blue-400'}`} />
                    <span>
                      {verifying
                        ? 'Biometrik ma‘lumot bazadan tekshirilmoqda...'
                        : faceCount === 0
                          ? 'Kameraga qarang — yuz kutilmoqda'
                          : faceCount > 1
                            ? 'Diqqat: bir vaqtda faqat 1 ta xodim tursin'
                            : livenessVerified
                              ? 'Jonlilik tasdiqlandi! Tekshirilmoqda...'
                              : 'Jonlilik tekshiruvi: ko‘zingizni pirpirating yoki boshingizni biroz buring'}
                    </span>
                  </div>
                  <span className="font-mono text-xs text-slate-200 tabular-nums">
                    Liveness: {livenessProgress}%
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                  <div
                    className={`h-full transition-all duration-150 ${
                      livenessVerified ? 'bg-emerald-400' : 'bg-blue-400'
                    }`}
                    style={{ width: `${livenessProgress}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Recognition Result Banner */}
          {lastResult && (
            <div
              className={`flex items-start gap-3.5 rounded-xl border p-4 ${
                resultTone === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                  : resultTone === 'warning'
                    ? 'border-amber-200 bg-amber-50 text-amber-950'
                    : 'border-red-200 bg-red-50 text-red-950'
              }`}
            >
              {resultTone === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
              ) : resultTone === 'warning' ? (
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
              ) : (
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
              )}
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-sm font-semibold">{lastResult.message}</p>
                <div className="flex flex-wrap items-center gap-3 text-xs opacity-80">
                  {lastResult.employee && (
                    <span>
                      {lastResult.employee.employeeCode} · {lastResult.employee.position}
                    </span>
                  )}
                  {lastResult.confidence !== undefined && (
                    <span className="font-mono tabular-nums">
                      Moslik: {Math.round(lastResult.confidence * 100)}%
                    </span>
                  )}
                  {lastResult.distance !== undefined && (
                    <span className="font-mono tabular-nums">
                      Masofa: {lastResult.distance.toFixed(3)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Side Log */}
        <div className="flex flex-col rounded-2xl border border-slate-200 bg-white xl:col-span-4">
          <div className="border-b border-slate-200 px-5 py-4">
            <h3 className="font-display text-base font-semibold text-slate-900">
              Joriy sessiya qaydlari
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Serverda tasdiqlangan Face ID natijalari
            </p>
          </div>

          <div className="flex-1 divide-y divide-slate-100 overflow-y-auto p-2">
            {sessionLog.length === 0 ? (
              <div className="flex h-64 flex-col items-center justify-center p-6 text-center text-xs text-slate-500">
                <ScanFace className="mb-2 h-8 w-8 text-slate-300" />
                Hali birorta tanish qayd etilmadi. Kamera oldiga o‘ting va ko‘zingizni pirpirating.
              </div>
            ) : (
              sessionLog.map((item) => {
                const isOk = item.result.action === 'check_in' || item.result.action === 'check_out';
                const isWarn =
                  item.result.action === 'duplicate_blocked' ||
                  item.result.action === 'already_completed';
                return (
                  <div key={item.id} className="rounded-lg px-3.5 py-3 hover:bg-slate-50">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-xs font-semibold ${
                          isOk ? 'text-emerald-700' : isWarn ? 'text-amber-700' : 'text-red-700'
                        }`}
                      >
                        {item.result.action === 'check_in'
                          ? 'Kirish'
                          : item.result.action === 'check_out'
                            ? 'Chiqish'
                            : item.result.action === 'duplicate_blocked'
                              ? 'Takroriy blok'
                              : item.result.action === 'already_completed'
                                ? 'Bajarilgan'
                                : 'Noma‘lum shaxs'}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {item.time}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-medium text-slate-800">
                      {item.result.employee?.fullName ?? 'Aniqlanmadi'}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500">{item.result.message}</p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
