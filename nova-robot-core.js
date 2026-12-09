// Pure, DOM-independent kinematics and animation math for the Nova 3D Robot theme.
// Tested via node:test in nova-robot-core.test.js.

export const NOVA_CAMERA_STATES = Object.freeze({
  intro: Object.freeze({
    camZ: 11.6,
    camY: 1.1,
    lookY: 0.55,
    bodyYaw: -0.18,
    headYaw: -0.22,
    headPitch: 0.12,
    headRoll: 0.18,
  }),
  product: Object.freeze({
    camZ: 6.9,
    camY: 1.95,
    lookY: 1.72,
    bodyYaw: -0.1,
    headYaw: 0.04,
    headPitch: 0.03,
    headRoll: 0,
  }),
  reviews: Object.freeze({
    camZ: 6.9,
    camY: 1.95,
    lookY: 1.72,
    bodyYaw: -0.1,
    headYaw: 0.04,
    headPitch: 0.03,
    headRoll: 0,
  }),
});

export const NOVA_QUOTE_MODE_THRESHOLD = 1.55;

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function easeInOutCubic(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

/**
 * Computes normalized scroll progress p in [0, 2] across a document of arbitrary height.
 * For 3-section layouts or multi-section landings, maps scrollY/innerHeight clamped [0, 2],
 * ensuring scrolling to the bottom of the page always reaches p = 2 (Reviews / Quote mode).
 */
export function computeScrollProgress(scrollY, innerHeight, docScrollHeight = 0) {
  const vh = Math.max(1, Number(innerHeight) || 1);
  const y = Math.max(0, Number(scrollY) || 0);
  const maxScroll = Math.max(0, (Number(docScrollHeight) || 0) - vh);
  if (maxScroll > 0) {
    const ratio = clamp(y / maxScroll, 0, 1);
    // Blend viewport-based progression with total-page ratio so long pages smoothly hit
    // Intro (0) -> Mid-page Close-up (1) -> Lower/Reviews Quote Mode (2).
    return clamp(ratio * 2, 0, 2);
  }
  return clamp(y / vh, 0, 2);
}

/**
 * Evaluates the blended camera and robot pose for smoothed scroll progress p in [0, 2],
 * viewport width, smoothed pointer (-1..1), and elapsed time t (seconds).
 */
export function evaluateRobotPose({
  progress = 0,
  viewportWidth = 1440,
  pointerX = 0,
  pointerY = 0,
  elapsedSec = 0,
} = {}) {
  const p = clamp(Number(progress) || 0, 0, 2);
  const px = clamp(Number(pointerX) || 0, -1, 1);
  const py = clamp(Number(pointerY) || 0, -1, 1);
  const t = Number(elapsedSec) || 0;

  let fromState = NOVA_CAMERA_STATES.intro;
  let toState = NOVA_CAMERA_STATES.product;
  let localT = p;

  if (p >= 1) {
    fromState = NOVA_CAMERA_STATES.product;
    toState = NOVA_CAMERA_STATES.reviews;
    localT = p - 1;
  }

  const eased = easeInOutCubic(localT);
  const mobileZMult = viewportWidth < 900 ? 1.25 : 1;

  const baseCamZ = lerp(fromState.camZ, toState.camZ, eased) * mobileZMult;
  const baseCamY = lerp(fromState.camY, toState.camY, eased);
  const lookY = lerp(fromState.lookY, toState.lookY, eased);

  const baseBodyYaw = lerp(fromState.bodyYaw, toState.bodyYaw, eased);
  const baseHeadYaw = lerp(fromState.headYaw, toState.headYaw, eased);
  const baseHeadPitch = lerp(fromState.headPitch, toState.headPitch, eased);
  const baseHeadRoll = lerp(fromState.headRoll, toState.headRoll, eased);

  return {
    camX: px * 0.25,
    camY: baseCamY - py * 0.1,
    camZ: baseCamZ,
    lookY,
    bodyY: Math.sin(1.4 * t) * 0.02,
    bodyYaw: baseBodyYaw + px * 0.08,
    headYaw: baseHeadYaw + px * 0.24,
    headPitch: baseHeadPitch + py * 0.14 + Math.sin(0.9 * t) * 0.02,
    headRoll: baseHeadRoll + Math.sin(0.7 * t) * 0.02,
    leftShoulderSwing: Math.sin(1.4 * t - 1) * 0.05,
    rightShoulderSwing: Math.sin(1.4 * t + 1) * 0.05,
    leftForearmSwing: Math.sin(1.4 * t - 1) * 0.06,
    rightForearmSwing: Math.sin(1.4 * t + 1) * 0.06,
    quoteMode: p > NOVA_QUOTE_MODE_THRESHOLD,
    sectionIndex: p < 0.55 ? 0 : p < 1.45 ? 1 : 2,
  };
}

/**
 * Evaluates eye vertical scale during a 0.18s blink cycle (squashes to 0.10 at midpoint).
 */
export function evaluateBlinkScaleY(blinkElapsedSec, blinkDurationSec = 0.18) {
  if (blinkElapsedSec < 0 || blinkElapsedSec > blinkDurationSec) return 1;
  const half = blinkDurationSec / 2;
  const phase = blinkElapsedSec <= half
    ? blinkElapsedSec / half
    : 1 - (blinkElapsedSec - half) / half;
  return lerp(1, 0.1, clamp(phase, 0, 1));
}

/**
 * Returns the active rail top offset percentage (0%, 31%, or 62%) and label for section index 0..2.
 */
export function getNovaRailState(sectionIndex) {
  const idx = clamp(Math.round(Number(sectionIndex) || 0), 0, 2);
  const offsets = [0, 31, 62];
  const labels = ['INTRO', 'LAYANAN', 'ULASAN'];
  return {
    index: idx,
    topPercent: offsets[idx],
    label: labels[idx],
  };
}

export const NOVA_PROMPT_LIST = Object.freeze([
  'Rencanakan produksi event corporate & dokumentasi multicam full day.',
  'Hitung estimasi paket foto, video highlight & live streaming studio.',
  'Cek ketersediaan jadwal booking tim visual untuk acara bulan depan.',
  'Siapkan akses file Google Drive & invoice terverifikasi untuk klien.',
]);

export const NOVA_CAROUSEL_TABS = Object.freeze([
  'Event Production',
  'Multicam Live',
  'Visual Documentation',
  'Cinematic Aftermovie',
  'Studio Photography',
  'LED & Stage Visual',
  'Client Portal & Drive',
  'Instant Quotation',
  'Schedule Booking',
  'Event Production',
]);

export const NOVA_EDITORIAL_REVIEWS = Object.freeze([
  {
    id: '01',
    quote: '“Koordinasi dokumentasi event & pengiriman hasil Drive kini selesai jauh lebih cepat, semua jadwal dan invoice klien langsung terpantau rapi.',
    name: 'Ilan Brooks',
    role: 'FOUNDER OF HALDEN CAPITAL',
  },
  {
    id: '02',
    quote: '“Kualitas visual multicam dan sistem portal klien membuat seluruh tim produksi dan manajemen bekerja sinkron tanpa hambatan.',
    name: 'Rhea Okafor',
    role: 'CO-FOUNDER OF TESSEL NETWORK',
  },
  {
    id: '03',
    quote: '“Cara tercepat bagi tim kami untuk merencanakan konsep visual, memverifikasi quotation, hingga menerima master file acara tepat waktu.',
    name: 'Mara Elling',
    role: 'CREATIVE LEAD AT NORTHLINE LABS',
  },
]);
