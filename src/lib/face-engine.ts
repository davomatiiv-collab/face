import * as faceapi from '@vladmandic/face-api';

let modelsPromise: Promise<void> | null = null;
let modelsLoaded = false;

export interface Point2D {
  x: number;
  y: number;
}

export interface DetectedFaceResult {
  box: { x: number; y: number; width: number; height: number };
  score: number;
  descriptor: number[];
  landmarks: Point2D[];
  ear: number; // Eye Aspect Ratio for blink liveness detection
  yawRatio: number; // Head horizontal pose ratio for turn liveness detection
}

export async function loadFaceModels(onProgress?: (msg: string) => void): Promise<void> {
  if (modelsLoaded) return;
  if (modelsPromise) return modelsPromise;

  modelsPromise = (async () => {
    const modelUrl = '/models';
    onProgress?.('Yuzni aniqlash moduli yuklanmoqda...');
    await faceapi.nets.ssdMobilenetv1.loadFromUri(modelUrl);
    onProgress?.('68 nuqtali yuz konturi moduli yuklanmoqda...');
    await faceapi.nets.faceLandmark68Net.loadFromUri(modelUrl);
    onProgress?.('Biometrik vektor (128-D) modeli yuklanmoqda...');
    await faceapi.nets.faceRecognitionNet.loadFromUri(modelUrl);
    modelsLoaded = true;
    onProgress?.('Face ID moduli tayyor.');
  })();

  try {
    await modelsPromise;
  } catch (err) {
    modelsPromise = null;
    modelsLoaded = false;
    throw err;
  }
}

export function areFaceModelsLoaded(): boolean {
  return modelsLoaded;
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function computeEyeAspectRatio(eye: Point2D[]): number {
  if (eye.length < 6) return 0.3;
  const v1 = dist(eye[1], eye[5]);
  const v2 = dist(eye[2], eye[4]);
  const h = dist(eye[0], eye[3]);
  if (h < 1e-4) return 0.3;
  return (v1 + v2) / (2 * h);
}

function computeHeadYawRatio(jaw: Point2D[], nose: Point2D[]): number {
  if (jaw.length < 17 || nose.length < 4) return 0.5;
  const leftEdge = jaw[0].x;
  const rightEdge = jaw[16].x;
  const width = Math.max(1, rightEdge - leftEdge);
  const noseTip = nose[3].x;
  return (noseTip - leftEdge) / width;
}

export async function detectSingleFaceWithBiometrics(
  video: HTMLVideoElement,
): Promise<{ face: DetectedFaceResult | null; faceCount: number }> {
  if (!modelsLoaded || video.readyState < 2 || video.videoWidth === 0) {
    return { face: null, faceCount: 0 };
  }

  const detections = await faceapi
    .detectAllFaces(video, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.55 }))
    .withFaceLandmarks()
    .withFaceDescriptors();

  if (detections.length === 0) {
    return { face: null, faceCount: 0 };
  }

  // Pick largest face if multiple appear
  const sorted = [...detections].sort(
    (a, b) => b.detection.box.width * b.detection.box.height - a.detection.box.width * a.detection.box.height,
  );
  const best = sorted[0];

  const leftEye = best.landmarks.getLeftEye();
  const rightEye = best.landmarks.getRightEye();
  const jaw = best.landmarks.getJawOutline();
  const nose = best.landmarks.getNose();

  const ear = (computeEyeAspectRatio(leftEye) + computeEyeAspectRatio(rightEye)) / 2;
  const yawRatio = computeHeadYawRatio(jaw, nose);

  return {
    faceCount: detections.length,
    face: {
      box: {
        x: best.detection.box.x,
        y: best.detection.box.y,
        width: best.detection.box.width,
        height: best.detection.box.height,
      },
      score: best.detection.score,
      descriptor: Array.from(best.descriptor),
      landmarks: best.landmarks.positions.map((p: { x: number; y: number }) => ({ x: p.x, y: p.y })),
      ear,
      yawRatio,
    },
  };
}

export function descriptorDistance(a: number[], b: number[]): number {
  if (a.length !== b.length) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function getCameraErrorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
      return 'Kameraga ruxsat berilmadi. Brauzer sozlamalaridan kamera ruxsatini yoqing va qayta urinib ko‘ring.';
    }
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
      return 'Qurilmada kamera topilmadi. Iltimos, veb-kamera ulanganligini tekshiring.';
    }
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
      return 'Kamera boshqa dastur tomonidan band qilingan. Boshqa ilovalarni yopib qayta urining.';
    }
    if (error.name === 'OverconstrainedError') {
      return 'Tanlangan kamera parametrlari qo‘llab-quvvatlanmadi.';
    }
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return 'Ushbu brauzer kamera API ni qo‘llab-quvvatlamaydi yoki HTTPS ulanish talab qilinadi.';
  }
  return 'Kamerani ishga tushirishda kutilmagan xatolik yuz berdi.';
}

export function drawFaceOverlay(
  canvas: HTMLCanvasElement,
  video: HTMLVideoElement,
  face: DetectedFaceResult | null,
  statusColor: string,
  mirror = true,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const vw = video.videoWidth || canvas.width;
  const vh = video.videoHeight || canvas.height;
  if (canvas.width !== vw || canvas.height !== vh) {
    canvas.width = vw;
    canvas.height = vh;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (!face) return;

  const { x, y, width, height } = face.box;
  const drawX = mirror ? canvas.width - x - width : x;

  // Clean corner brackets (corporate biometric frame)
  const corner = Math.max(18, Math.min(34, width * 0.16));
  ctx.strokeStyle = statusColor;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';

  // Top-left
  ctx.beginPath();
  ctx.moveTo(drawX, y + corner);
  ctx.lineTo(drawX, y);
  ctx.lineTo(drawX + corner, y);
  ctx.stroke();

  // Top-right
  ctx.beginPath();
  ctx.moveTo(drawX + width - corner, y);
  ctx.lineTo(drawX + width, y);
  ctx.lineTo(drawX + width, y + corner);
  ctx.stroke();

  // Bottom-left
  ctx.beginPath();
  ctx.moveTo(drawX, y + height - corner);
  ctx.lineTo(drawX, y + height);
  ctx.lineTo(drawX + corner, y + height);
  ctx.stroke();

  // Bottom-right
  ctx.beginPath();
  ctx.moveTo(drawX + width - corner, y + height);
  ctx.lineTo(drawX + width, y + height);
  ctx.lineTo(drawX + width, y + height - corner);
  ctx.stroke();

  // Subtle landmark dots
  ctx.fillStyle = statusColor;
  for (let i = 0; i < face.landmarks.length; i++) {
    const p = face.landmarks[i];
    const px = mirror ? canvas.width - p.x : p.x;
    ctx.beginPath();
    ctx.arc(px, p.y, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }
}
