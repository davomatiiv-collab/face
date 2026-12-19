import { useEffect, useRef, useState } from 'react';
import { X, Camera, CheckCircle2, AlertCircle, ShieldCheck, RefreshCw } from 'lucide-react';
import {
  detectSingleFaceWithBiometrics,
  drawFaceOverlay,
  getCameraErrorMessage,
  loadFaceModels,
} from '../lib/face-engine.ts';
import { authFetch } from '../lib/session-client.ts';
import type { EmployeeItem } from '../types/api.ts';

interface FaceEnrollModalProps {
  employee: EmployeeItem;
  onClose: () => void;
  onEnrolled: () => void;
}

const SAMPLE_PROMPTS = [
  '1-namuna: Kameraga to‘g‘ri qarang',
  '2-namuna: Boshingizni biroz chapga buring',
  '3-namuna: Boshingizni biroz o‘ngga buring',
];

export function FaceEnrollModal({ employee, onClose, onEnrolled }: FaceEnrollModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [modelMsg, setModelMsg] = useState('Biometrik modellar yuklanmoqda...');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  const [consentConfirmed, setConsentConfirmed] = useState(employee.consentSigned);
  const [samples, setSamples] = useState<number[][]>([]);
  const [scores, setScores] = useState<number[]>([]);
  const [faceCount, setFaceCount] = useState(0);
  const [liveScore, setLiveScore] = useState(0);
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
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
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraReady(true);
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
        console.error('Model load error:', err);
        if (active) {
          setModelStatus('error');
          setModelMsg('Face ID modellarini yuklashda xatolik yuz berdi.');
        }
      }
    })();

    return () => {
      active = false;
      stopCamera();
    };
  }, []);

  useEffect(() => {
    if (modelStatus !== 'ready' || !cameraReady || success) return;

    let cancelled = false;
    let rafId: number | null = null;
    let lastTick = 0;

    const tick = async (ts: number) => {
      if (cancelled) return;
      if (ts - lastTick >= 220 && videoRef.current && canvasRef.current) {
        lastTick = ts;
        try {
          const result = await detectSingleFaceWithBiometrics(videoRef.current);
          if (cancelled) return;
          setFaceCount(result.faceCount);
          setLiveScore(result.face?.score ?? 0);
          const color =
            result.faceCount === 1 && (result.face?.score ?? 0) >= 0.7
              ? '#22c55e'
              : result.faceCount > 1
                ? '#ef4444'
                : '#f59e0b';
          drawFaceOverlay(canvasRef.current, videoRef.current, result.face, color, true);
        } catch {
          // ignore transient frame error
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [modelStatus, cameraReady, success]);

  const handleCapture = async () => {
    if (!videoRef.current || !consentConfirmed || samples.length >= 3) return;
    setError(null);
    setCapturing(true);
    try {
      const result = await detectSingleFaceWithBiometrics(videoRef.current);
      if (result.faceCount === 0 || !result.face) {
        setError('Kadrda yuz aniqlanmadi. Yuzingizni ramka markaziga qarating.');
        return;
      }
      if (result.faceCount > 1) {
        setError('Kadrda bir nechta shaxs bor. Ro‘yxatga olish paytida faqat bitta xodim bo‘lsin.');
        return;
      }
      if (result.face.score < 0.65) {
        setError('Yorug‘lik yetarli emas yoki yuz noaniq. Yaxshiroq yorug‘likda qayta urining.');
        return;
      }
      setSamples((prev) => [...prev, result.face!.descriptor]);
      setScores((prev) => [...prev, result.face!.score]);
    } catch {
      setError('Namuna olishda xatolik yuz berdi.');
    } finally {
      setCapturing(false);
    }
  };

  const handleSave = async () => {
    if (samples.length < 3 || !consentConfirmed) return;
    setSaving(true);
    setError(null);
    try {
      const avgScore = scores.reduce((a, b) => a + b, 0) / scores.length;
      const res = await authFetch('/api/face/enroll', {
        method: 'POST',
        body: JSON.stringify({
          employeeId: employee.id,
          descriptors: samples,
          qualityScore: Number(avgScore.toFixed(3)),
          consentConfirmed: true,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'Saqlashda xatolik yuz berdi.');
      }
      setSuccess(true);
      stopCamera();
      setTimeout(() => {
        onEnrolled();
        onClose();
      }, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Xatolik yuz berdi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs">
      <div className="relative w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h3 className="font-display text-lg font-semibold text-slate-900">
              Face ID ro‘yxatga olish
            </h3>
            <p className="text-xs text-slate-500">
              {employee.firstName} {employee.lastName} · {employee.employeeCode}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Yopish"
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-6">
          {/* Legal Consent Box */}
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={consentConfirmed}
              onChange={(e) => setConsentConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span>
              <strong className="font-semibold text-slate-900">Biometrik rozilik tasdig‘i:</strong>{' '}
              Xodim o‘z yuzining faqat shifrlangan matematik vektori (128-D) davomat maqsadida
              saqlanishiga rozilik bergan. Xom fotosurat serverga yuborilmaydi.
            </span>
          </label>

          {/* Camera Viewport */}
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-[#0B1220]">
            {modelStatus === 'loading' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-slate-200">
                <RefreshCw className="h-7 w-7 animate-spin text-blue-400" />
                <p className="text-sm">{modelMsg}</p>
              </div>
            )}

            {cameraError && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#0B1220] p-6 text-center">
                <AlertCircle className="h-8 w-8 text-red-400" />
                <p className="max-w-md text-sm text-slate-200">{cameraError}</p>
                <button
                  type="button"
                  onClick={startCamera}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Kamerani qayta ulash
                </button>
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

            {cameraReady && !success && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 via-black/40 to-transparent px-4 py-3 text-xs text-white">
                <span>
                  {samples.length < 3
                    ? SAMPLE_PROMPTS[samples.length]
                    : 'Barcha 3 ta namuna muvaffaqiyatli olindi'}
                </span>
                <span className="font-mono tabular-nums">
                  {faceCount === 1 ? `Aniqlik: ${Math.round(liveScore * 100)}%` : faceCount > 1 ? 'Ko‘p yuz' : 'Yuz kutilmoqda'}
                </span>
              </div>
            )}

            {success && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-emerald-950/85 text-white">
                <CheckCircle2 className="h-12 w-12 text-emerald-400" />
                <p className="text-base font-semibold">Shifrlangan Face ID saqlandi</p>
              </div>
            )}
          </div>

          {/* 3 Sample Steps Indicator */}
          <div className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map((idx) => {
              const done = idx < samples.length;
              return (
                <div
                  key={idx}
                  className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs ${
                    done
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-white text-slate-500'
                  }`}
                >
                  <span>Namuna {idx + 1}</span>
                  {done ? (
                    <span className="font-mono font-semibold tabular-nums">
                      {Math.round((scores[idx] ?? 0) * 100)}%
                    </span>
                  ) : (
                    <span>Kutilmoqda</span>
                  )}
                </div>
              );
            })}
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
              {error}
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <ShieldCheck className="h-4 w-4 text-blue-700" />
              <span>Faqat AES-256-GCM shifrlangan vektor</span>
            </div>

            <div className="flex items-center gap-2">
              {samples.length > 0 && !success && (
                <button
                  type="button"
                  onClick={() => {
                    setSamples([]);
                    setScores([]);
                    setError(null);
                  }}
                  className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Qaytadan
                </button>
              )}

              {samples.length < 3 ? (
                <button
                  type="button"
                  disabled={!consentConfirmed || !cameraReady || capturing || modelStatus !== 'ready'}
                  onClick={handleCapture}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0B1220] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Camera className="h-4 w-4" />
                  {capturing ? 'Olinmoqda...' : `Namuna olish (${samples.length}/3)`}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!consentConfirmed || saving || success}
                  onClick={handleSave}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {saving ? 'Shifrlanib saqlanmoqda...' : 'Bazaga saqlash'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
