/* =============================================
   DRAINWATCH — CORE REAL-TIME & DYNAMIC JAVASCRIPT
   Computer Vision YOLOv8 + IoT Telemetry + Predictive Modeling
   ============================================= */

'use strict';

// ──────────────────────────────────────────────
//  GLOBAL STATE & CONFIGURATION
// ──────────────────────────────────────────────
//  GLOBAL STATE & CONFIGURATION
// ──────────────────────────────────────────────
const DW_STATE = {
  simSpeed: 1,             // 0 = Pause, 1 = 1x, 2 = 2x, 5 = 5x
  isStorm: false,          // Storm event trigger
  autoPump: false,         // Auto drainage pump
  audioEnabled: true,      // Sound alerts
  autoScrollLogs: true,    // Log terminal autoscroll
  activeCamId: 1,          // Current camera (1..4)
  confThreshold: 0.65,     // YOLO min confidence
  activeFilters: new Set(['all', 'plastic', 'debris', 'sediment', 'blockage']),
  selectedSensorId: 'S-01',// Selected IoT sensor node
  webcamActive: false,     // User webcam stream active
  webcamStream: null,      // MediaStream reference
  cameraFacingMode: 'user',// 'user' (depan) or 'environment' (belakang/saluran)
  cvVisualMode: 'yolo',    // 'yolo', 'edge', 'heatmap', 'waterline'
  uploadedImage: null,     // User uploaded image for detection
  simTimer: null,          // Real-time interval timer
  weatherTimer: null,      // Open-Meteo polling timer
  audioCtx: null,          // Web Audio context
  lastFpsTime: performance.now(),
  frameCount: 0,
  currentFps: 30.1,
  currentLatency: 15.2,
  liveWeather: {
    rain_mm_h: null,
    temp_c: null,
    humid_pct: null,
    pressure_hpa: null,
    lastUpdate: 'Menghubungkan...',
    forecastRain: []
  }
};

// ──────────────────────────────────────────────
//  SENSOR TELEMETRY DATA REPOSITORY (BOJONGSOANG & BANDUNG RAYA)
// ──────────────────────────────────────────────
const SENSOR_DATA = [
  { id: 'S-01', location: 'Jembatan Citarum Bojongsoang KM 2.5', zone: 'Zona A', level: 87.2, flow: 2.3, blockage: 89, status: 'critical', temp: 28.4, ph: 6.8, turb: 145, time: 'Baru saja' },
  { id: 'S-02', location: 'Drainase Sukabirus - Telkom University', zone: 'Zona C', level: 62.4, flow: 4.1, blockage: 47, status: 'warning', temp: 27.9, ph: 7.1, turb: 92, time: '1 mnt lalu' },
  { id: 'S-03', location: 'Polder Retensi Cieunteung Baleendah', zone: 'Zona B', level: 31.0, flow: 6.8, blockage: 12, status: 'normal', temp: 26.8, ph: 7.3, turb: 45, time: 'Baru saja' },
  { id: 'S-04', location: 'Pintu Air Dayeuhkolot (Cikapundung Kolot)', zone: 'Zona A', level: 28.5, flow: 7.2, blockage: 8, status: 'normal', temp: 27.1, ph: 7.2, turb: 38, time: '2 mnt lalu' },
  { id: 'S-05', location: 'Saluran Drainase Ciganitri Bojongsoang', zone: 'Zona C', level: 45.3, flow: 5.5, blockage: 22, status: 'normal', temp: 27.5, ph: 7.0, turb: 55, time: '1 mnt lalu' },
  { id: 'S-06', location: 'Kolam Retensi Gedebage Bandung', zone: 'Zona D', level: 39.8, flow: 6.1, blockage: 15, status: 'normal', temp: 27.2, ph: 7.1, turb: 48, time: '3 mnt lalu' },
  { id: 'S-07', location: 'Pintu Air Kolam Retensi Andir Baleendah', zone: 'Zona B', level: 83.1, flow: 1.8, blockage: 82, status: 'critical', temp: 29.1, ph: 6.6, turb: 168, time: 'Baru saja' },
  { id: 'S-08', location: 'Saluran Primer Ciwastra Buahbatu', zone: 'Zona C', level: 52.6, flow: 4.9, blockage: 35, status: 'warning', temp: 27.8, ph: 7.0, turb: 78, time: '2 mnt lalu' },
  { id: 'S-09', location: 'Irigasi Sapan Tegalluar Bojongsoang', zone: 'Zona D', level: 24.2, flow: 7.5, blockage: 6, status: 'normal', temp: 26.5, ph: 7.4, turb: 32, time: '1 mnt lalu' },
  { id: 'S-10', location: 'Bunderan Bojongsoang - Podomoro Park', zone: 'Zona A', level: 71.4, flow: 3.2, blockage: 58, status: 'warning', temp: 28.2, ph: 6.9, turb: 110, time: '4 mnt lalu' },
  { id: 'S-11', location: 'Jembatan Cipurut Dayeuhkolot', zone: 'Zona A', level: 19.5, flow: 7.8, blockage: 4, status: 'normal', temp: 26.2, ph: 7.5, turb: 28, time: '1 mnt lalu' },
  { id: 'S-12', location: 'Sungai Citepus Pasirluyu Buahbatu', zone: 'Zona C', level: 33.7, flow: 6.4, blockage: 11, status: 'normal', temp: 27.0, ph: 7.2, turb: 42, time: '2 mnt lalu' },
  { id: 'S-13', location: 'Saluran Pembuang Cijagra Bojongsoang', zone: 'Zona A', level: 81.0, flow: 2.1, blockage: 79, status: 'critical', temp: 28.9, ph: 6.7, turb: 155, time: 'Baru saja' },
  { id: 'S-14', location: 'Tanggul Citarum Cisirung Dayeuhkolot', zone: 'Zona A', level: 64.8, flow: 3.8, blockage: 51, status: 'warning', temp: 28.0, ph: 6.9, turb: 98, time: '3 mnt lalu' },
  { id: 'S-15', location: 'Saluran Buangan Kopo - Citarum Hilir', zone: 'Zona B', level: 26.3, flow: 7.1, blockage: 9, status: 'normal', temp: 26.7, ph: 7.3, turb: 36, time: '2 mnt lalu' },
];

let filteredData = [...SENSOR_DATA];

// ──────────────────────────────────────────────
//  ROLLING TIME-SERIES FOR REAL-TIME CHARTS
// ──────────────────────────────────────────────
const CHART_HISTORY = {
  times: Array.from({length: 24}, (_, i) => `${String(i).padStart(2,'0')}:00`),
  zonaA: [28, 30, 35, 42, 38, 32, 45, 58, 71, 78, 82, 87, 85, 79, 73, 68, 63, 58, 52, 49, 45, 42, 38, 35],
  zonaB: [22, 24, 26, 30, 28, 25, 32, 44, 52, 60, 65, 70, 68, 62, 58, 54, 50, 46, 42, 40, 37, 35, 32, 29],
  zonaC: [18, 20, 22, 24, 22, 20, 25, 33, 40, 46, 50, 54, 52, 48, 45, 42, 38, 35, 32, 30, 28, 26, 24, 21],
  predHorizon: 24
};

// ──────────────────────────────────────────────
//  CAMERA PRESETS & DETECTIONS (BOJONGSOANG & BANDUNG)
// ──────────────────────────────────────────────
const CAM_PRESETS = {
  1: {
    id: 1,
    name: 'CAM-01 · Jembatan Citarum Bojongsoang KM 2.5',
    sensorId: 'S-01',
    status: 'critical',
    blockage: 89,
    flowSpeed: 0.6,
    baseObjects: [
      { id: 101, class: 'blockage', label: 'Penyumbatan Parah (Sampah/Kayu)', baseConf: 0.942, color: '#ef4444', x: 0.30, y: 0.45, w: 0.28, h: 0.32, vx: 0.001, vy: 0.002, t: 0 },
      { id: 102, class: 'plastic', label: 'Sampah Plastik (Kemasan/Botol)', baseConf: 0.914, color: '#a855f7', x: 0.62, y: 0.52, w: 0.18, h: 0.22, vx: -0.002, vy: 0.001, t: 1 },
      { id: 103, class: 'debris', label: 'Debris Organik (Ranting Citarum)', baseConf: 0.875, color: '#22c55e', x: 0.48, y: 0.38, w: 0.22, h: 0.18, vx: 0.0015, vy: -0.001, t: 2 },
      { id: 104, class: 'sediment', label: 'Sedimentasi Lumpur Sungai', baseConf: 0.783, color: '#f59e0b', x: 0.22, y: 0.62, w: 0.24, h: 0.20, vx: 0.0005, vy: 0.001, t: 3 },
    ]
  },
  2: {
    id: 2,
    name: 'CAM-02 · Drainase Sukabirus - Telkom Univ',
    sensorId: 'S-02',
    status: 'warning',
    blockage: 47,
    flowSpeed: 1.1,
    baseObjects: [
      { id: 201, class: 'debris', label: 'Ranting & Sampah Apung', baseConf: 0.865, color: '#22c55e', x: 0.35, y: 0.42, w: 0.25, h: 0.20, vx: 0.003, vy: 0.001, t: 0 },
      { id: 202, class: 'plastic', label: 'Plastik Makanan Ringan', baseConf: 0.762, color: '#a855f7', x: 0.58, y: 0.50, w: 0.16, h: 0.16, vx: -0.001, vy: 0.002, t: 1 },
      { id: 203, class: 'sediment', label: 'Lapisan Endapan Saluran', baseConf: 0.710, color: '#f59e0b', x: 0.20, y: 0.65, w: 0.26, h: 0.18, vx: 0.0004, vy: 0.0005, t: 2 },
    ]
  },
  3: {
    id: 3,
    name: 'CAM-03 · Polder Retensi Cieunteung Baleendah',
    sensorId: 'S-03',
    status: 'critical',
    blockage: 82,
    flowSpeed: 0.4,
    baseObjects: [
      { id: 301, class: 'blockage', label: 'Penyumbatan Saringan Polder', baseConf: 0.958, color: '#ef4444', x: 0.28, y: 0.40, w: 0.34, h: 0.35, vx: 0.0008, vy: 0.001, t: 0 },
      { id: 302, class: 'debris', label: 'Batang Kayu Terapung', baseConf: 0.912, color: '#22c55e', x: 0.55, y: 0.48, w: 0.28, h: 0.22, vx: -0.001, vy: 0.0015, t: 1 },
      { id: 303, class: 'plastic', label: 'Tumpukan Sampah Anorganik', baseConf: 0.887, color: '#a855f7', x: 0.38, y: 0.60, w: 0.22, h: 0.22, vx: 0.0012, vy: -0.0008, t: 2 },
      { id: 304, class: 'sediment', label: 'Sedimentasi Lumpur Kolam', baseConf: 0.825, color: '#f59e0b', x: 0.16, y: 0.68, w: 0.30, h: 0.18, vx: 0.0003, vy: 0.0004, t: 3 },
    ]
  },
  4: {
    id: 4,
    name: 'CAM-04 · Pintu Air Dayeuhkolot (Cikapundung)',
    sensorId: 'S-04',
    status: 'normal',
    blockage: 12,
    flowSpeed: 1.8,
    baseObjects: [
      { id: 401, class: 'debris', label: 'Dedaunan Mengapung Ringan', baseConf: 0.724, color: '#22c55e', x: 0.45, y: 0.48, w: 0.14, h: 0.12, vx: 0.004, vy: 0.002, t: 0 },
    ]
  }
};

let currentTrackedObjects = JSON.parse(JSON.stringify(CAM_PRESETS[1].baseObjects));

// ──────────────────────────────────────────────
//  INITIALIZATION ROUTINE
// ──────────────────────────────────────────────
window.addEventListener('load', () => {
  setTimeout(() => {
    const ls = document.getElementById('loading-screen');
    if (ls) {
      ls.classList.add('hidden');
      setTimeout(() => ls.remove(), 600);
    }
    initAll();
  }, 1800);
});

function initAll() {
  initParticles();
  initRain();
  initNavbar();
  initAlertPanel();
  initCounters();
  initSensorTable();
  initCharts();
  initScrollReveal();
  initBackToTop();
  updateClock();
  setInterval(updateClock, 1000);

  // Real-time Open-Meteo Weather Integration (Bojongsoang & Bandung Raya)
  fetchRealtimeWeatherData(false);
  if (DW_STATE.weatherTimer) clearInterval(DW_STATE.weatherTimer);
  DW_STATE.weatherTimer = setInterval(() => fetchRealtimeWeatherData(false), 180000); // 3 menit auto-update

  // Real-time YOLO canvas engine
  initYoloLiveCanvas();
  updateSensorDetailCards();

  // Seed Event Log stream
  seedInitialEventLogs();

  // Launch dynamic real-time telemetry loop
  startRealtimeSimulation();

  console.log('%c[DrainWatch] Prototype demo and independent weather interface ready (Bojongsoang & Bandung Raya)', 'color:#00e5ff;font-weight:bold;font-size:14px');
}

// ──────────────────────────────────────────────
//  AUDIO SYNTHESIZER (WEB AUDIO API)
// ──────────────────────────────────────────────
function getAudioContext() {
  if (!DW_STATE.audioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) DW_STATE.audioCtx = new AudioCtx();
  }
  if (DW_STATE.audioCtx && DW_STATE.audioCtx.state === 'suspended') {
    DW_STATE.audioCtx.resume();
  }
  return DW_STATE.audioCtx;
}

function playTone(freq, type = 'sine', duration = 0.15, gainVal = 0.1) {
  if (!DW_STATE.audioEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(gainVal, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch (e) {
    // Audio context may be restricted by user policy before interaction
  }
}

function playAlertChime(severity = 'warning') {
  if (!DW_STATE.audioEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (severity === 'critical') {
      // Rapid sci-fi alarm sweep
      playTone(880, 'sawtooth', 0.18, 0.15);
      setTimeout(() => playTone(660, 'sawtooth', 0.22, 0.15), 120);
    } else {
      // Gentle warning double beep
      playTone(587.33, 'sine', 0.12, 0.08);
      setTimeout(() => playTone(783.99, 'sine', 0.15, 0.08), 100);
    }
  } catch (e) {}
}

function playSuccessChime() {
  if (!DW_STATE.audioEnabled) return;
  try {
    playTone(523.25, 'triangle', 0.12, 0.08);
    setTimeout(() => playTone(659.25, 'triangle', 0.12, 0.08), 90);
    setTimeout(() => playTone(783.99, 'triangle', 0.20, 0.08), 180);
  } catch (e) {}
}

function toggleAudioAlerts() {
  DW_STATE.audioEnabled = !DW_STATE.audioEnabled;
  const icon = document.getElementById('sound-icon');
  const label = document.getElementById('sound-label');
  const btn = document.getElementById('btn-sound-toggle');
  if (icon && label && btn) {
    if (DW_STATE.audioEnabled) {
      icon.textContent = '🔔';
      label.textContent = 'Audio On';
      btn.classList.remove('muted');
      showToast('Audio Alert Diaktifkan', 'Notifikasi suara radar akan berbunyi saat terjadi anomali.', 'success');
      playSuccessChime();
    } else {
      icon.textContent = '🔕';
      label.textContent = 'Audio Mute';
      btn.classList.add('muted');
      showToast('Audio Alert Dimatikan', 'Suara notifikasi diredam.', 'warning');
    }
  }
}

// ──────────────────────────────────────────────
//  BACKGROUND PARTICLES & RAIN FX
// ──────────────────────────────────────────────
function initParticles() {
  const canvas = document.getElementById('particles-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  let W, H, particles = [];

  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  class Particle {
    constructor() { this.reset(); }
    reset() {
      this.x = Math.random() * W;
      this.y = Math.random() * H;
      this.size = Math.random() * 1.5 + 0.3;
      this.speedX = (Math.random() - 0.5) * 0.3;
      this.speedY = (Math.random() - 0.5) * 0.3;
      this.opacity = Math.random() * 0.4 + 0.05;
      this.color = Math.random() > 0.7 ? '0,229,255' : '124,58,237';
    }
    update() {
      this.x += this.speedX;
      this.y += this.speedY;
      if (this.x < 0 || this.x > W || this.y < 0 || this.y > H) this.reset();
    }
    draw() {
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${this.color},${this.opacity})`;
      ctx.fill();
    }
  }

  for (let i = 0; i < 70; i++) particles.push(new Particle());

  function drawConnections() {
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const dx = particles[i].x - particles[j].x;
        const dy = particles[i].y - particles[j].y;
        const dist = Math.sqrt(dx*dx + dy*dy);
        if (dist < 110) {
          ctx.beginPath();
          ctx.moveTo(particles[i].x, particles[i].y);
          ctx.lineTo(particles[j].x, particles[j].y);
          ctx.strokeStyle = `rgba(0,229,255,${0.05 * (1 - dist/110)})`;
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }
      }
    }
  }

  function animate() {
    ctx.clearRect(0, 0, W, H);
    particles.forEach(p => { p.update(); p.draw(); });
    drawConnections();
    requestAnimationFrame(animate);
  }
  animate();
}

function initRain() {
  const container = document.getElementById('rain-container');
  if (!container) return;
  container.innerHTML = '';
  const count = DW_STATE.isStorm ? 120 : 50;
  for (let i = 0; i < count; i++) {
    const drop = document.createElement('div');
    drop.classList.add('rain-drop');
    drop.style.left = Math.random() * 100 + '%';
    drop.style.height = (Math.random() * (DW_STATE.isStorm ? 90 : 50) + 20) + 'px';
    drop.style.animationDuration = (Math.random() * 0.6 + 0.3) + 's';
    drop.style.animationDelay = (Math.random() * 2) + 's';
    drop.style.opacity = Math.random() * 0.5 + 0.15;
    container.appendChild(drop);
  }
}

// ──────────────────────────────────────────────
//  NAVBAR & CLOCK
// ──────────────────────────────────────────────
function initNavbar() {
  const navbar = document.getElementById('navbar');
  const sections = document.querySelectorAll('section[id]');
  const navLinks = document.querySelectorAll('.nav-link');

  window.addEventListener('scroll', () => {
    if (window.scrollY > 50) navbar.classList.add('scrolled');
    else navbar.classList.remove('scrolled');

    let current = '';
    sections.forEach(s => {
      if (window.scrollY >= s.offsetTop - 130) current = s.id;
    });
    navLinks.forEach(l => {
      l.classList.remove('active');
      if (l.getAttribute('href') === '#' + current) l.classList.add('active');
    });
  });

  navLinks.forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      const target = document.querySelector(link.getAttribute('href'));
      if (target) target.scrollIntoView({ behavior: 'smooth' });
    });
  });
}

function initAlertPanel() {
  const btn = document.getElementById('alert-toggle');
  const panel = document.getElementById('alert-panel');
  if (!btn || !panel) return;
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.classList.toggle('open');
  });
  document.addEventListener('click', (e) => {
    if (!panel.contains(e.target) && !btn.contains(e.target)) {
      panel.classList.remove('open');
    }
  });
}

function updateClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const timeStr = `${hh}:${mm}:${ss}`;

  const elClock = document.getElementById('realtime-clock');
  if (elClock) elClock.textContent = `${timeStr} WIB`;

  const elCam = document.getElementById('cam-time');
  if (elCam) elCam.textContent = timeStr;
}

// ──────────────────────────────────────────────
//  LIVE EVENT LOG TERMINAL
// ──────────────────────────────────────────────
function seedInitialEventLogs() {
  const feed = document.getElementById('eventLogFeed'); if (!feed) return;
  feed.replaceChildren();
  addEventLog('DEMO', 'badge-iot', 'Skenario sintetis dimulai. Tidak ada pengukuran sensor lapangan pada dasbor ini.');
  addEventLog('CV', 'badge-yolo', 'CCTV contoh adalah ilustrasi. Worker YOLO dapat dihubungkan melalui Data Lapangan.');
  addEventLog('METEO', 'badge-iot', 'Cuaca eksternal akan diberi status setelah data berhasil diterima.');
}

function addEventLog(badgeText, badgeClass, messageHtml, playSound = false) {
  const feed = document.getElementById('eventLogFeed');
  if (!feed) return;

  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`;

  const entry = document.createElement('div');
  entry.className = 'log-entry';
  entry.innerHTML = `
    <span class="log-time">[${timeStr}]</span>
    <span class="log-badge ${badgeClass}">${badgeText}</span>
    <span class="log-text">${messageHtml}</span>
  `;

  feed.appendChild(entry);

  // Keep max 70 logs in DOM for efficiency
  while (feed.children.length > 70) {
    feed.removeChild(feed.firstChild);
  }

  if (DW_STATE.autoScrollLogs) {
    feed.scrollTop = feed.scrollHeight;
  }

  if (playSound) {
    if (badgeClass === 'badge-crit') playAlertChime('critical');
    else if (badgeClass === 'badge-warn') playAlertChime('warning');
    else playTone(700, 'sine', 0.08, 0.05);
  }
}

function clearEventLogs() {
  const feed = document.getElementById('eventLogFeed');
  if (feed) feed.innerHTML = '';
  addEventLog('SYS', 'badge-iot', 'Log stream dibersihkan oleh operator.', false);
}

function pauseEventLogs() {
  DW_STATE.autoScrollLogs = !DW_STATE.autoScrollLogs;
  const btn = document.getElementById('pause-logs-btn');
  if (btn) {
    btn.textContent = DW_STATE.autoScrollLogs ? 'Auto-Scroll: ON' : 'Auto-Scroll: OFF';
    btn.style.color = DW_STATE.autoScrollLogs ? 'var(--cyan)' : 'var(--text-muted)';
  }
}

// ──────────────────────────────────────────────
//  TOAST NOTIFICATIONS
// ──────────────────────────────────────────────
function showToast(title, message, type = 'warning') {
  const container = document.getElementById('live-toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast-item ${type}-toast`;

  const iconMap = {
    critical: '🚨',
    warning: '⚠️',
    success: '✅',
    info: 'ℹ️'
  };

  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`;

  toast.innerHTML = `
    <div class="toast-icon">${iconMap[type] || '🔔'}</div>
    <div class="toast-content">
      <div class="toast-title">${title}</div>
      <div class="toast-msg">${message}</div>
      <div class="toast-time">${timeStr} WIB</div>
    </div>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.transition = 'opacity 0.4s, transform 0.4s';
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(15px)';
    setTimeout(() => toast.remove(), 400);
  }, 4500);
}

// ──────────────────────────────────────────────
//  REAL-TIME YOLO CANVAS & INFERENCE ENGINE
// ──────────────────────────────────────────────
function initYoloLiveCanvas() {
  const canvas = document.getElementById('yolo-live-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  function resizeCanvas() {
    canvas.width = canvas.offsetWidth || 640;
    canvas.height = canvas.offsetHeight || 400;
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  let scanLineY = 30;
  let scanDir = 1;

  function renderYoloFrame() {
    const W = canvas.width;
    const H = canvas.height;

    ctx.clearRect(0, 0, W, H);

    // If webcam is active, draw live webcam video stream onto canvas
    const video = document.getElementById('webcam-video');
    const localSource = DW_STATE.webcamActive ? video : DW_STATE.uploadedImage;
    const localMedia = !!localSource;
    if (DW_STATE.webcamActive && video && video.readyState >= 2) {
      ctx.drawImage(video, 0, 0, W, H);
      // Run real-time client-side Computer Vision frame analysis
      runRealtimeCvFrameAnalysis(video, ctx, W, H);

      // Camera Watermark Badge
      ctx.save();
      ctx.fillStyle = 'rgba(6, 13, 26, 0.75)';
      ctx.fillRect(14, 14, 300, 26);
      ctx.strokeStyle = 'rgba(0, 229, 255, 0.5)';
      ctx.lineWidth = 1;
      ctx.strokeRect(14, 14, 300, 26);

      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(26, 27, 4.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 10px JetBrains Mono, monospace';
      const facingText = DW_STATE.cameraFacingMode === 'environment' ? 'KAMERA SALURAN AIR' : 'KAMERA PENGAWAS';
      ctx.fillText(`KAMERA LOKAL · ${facingText}`, 38, 30);
      ctx.restore();

    } else if (DW_STATE.uploadedImage) {
      if (!(DW_STATE.uploadedImage instanceof HTMLVideoElement) || DW_STATE.uploadedImage.readyState >= 2) {
        ctx.drawImage(DW_STATE.uploadedImage, 0, 0, W, H);
        runRealtimeCvFrameAnalysis(DW_STATE.uploadedImage, ctx, W, H);
      }
    } else if (!localMedia) {
      // Draw procedural futuristic drainage CCTV scene
      drawDrainageCCTVScene(ctx, W, H);
      // Dynamic water simulation overlay (subtle flow ripple)
      drawWaterCurrentOverlay(ctx, W, H);

      if (DW_STATE.cvVisualMode === 'edge') {
        applySobelEdgeFilter(ctx, W, H);
      } else if (DW_STATE.cvVisualMode === 'heatmap') {
        applyHeatmapOverlay(ctx, W, H, 0.45, 0.52, 0.4);
      } else if (DW_STATE.cvVisualMode === 'waterline') {
        drawWaterlineGridOverlay(ctx, W, H);
      }
    }

    // Update & draw tracked YOLO bounding boxes
    const detectedCount = localMedia ? drawLocalObjects(ctx, W, H, localSource) : drawYoloBoundingBoxes(ctx, W, H);

    // Draw scanning laser beam
    scanLineY += 1.8 * scanDir;
    if (scanLineY > H - 30) scanDir = -1;
    if (scanLineY < 30) scanDir = 1;

    const scanGrad = ctx.createLinearGradient(0, scanLineY, W, scanLineY);
    scanGrad.addColorStop(0, 'rgba(0, 229, 255, 0)');
    scanGrad.addColorStop(0.5, 'rgba(0, 229, 255, 0.45)');
    scanGrad.addColorStop(1, 'rgba(0, 229, 255, 0)');
    ctx.fillStyle = scanGrad;
    ctx.fillRect(0, scanLineY - 1.5, W, 3);

    // Crosshair corner reticles
    drawHudCorners(ctx, W, H);

    // Update FPS & Latency counters
    DW_STATE.frameCount++;
    const now = performance.now();
    if (now - DW_STATE.lastFpsTime >= 500) {
      const delta = (now - DW_STATE.lastFpsTime) / 1000;
      DW_STATE.currentFps = (DW_STATE.frameCount / delta).toFixed(1);
      DW_STATE.currentLatency = localMedia && window.DW_BROWSER_CV?.state.latency != null ? window.DW_BROWSER_CV.state.latency.toFixed(1) : null;
      DW_STATE.frameCount = 0;
      DW_STATE.lastFpsTime = now;

      const elFps = document.getElementById('yolo-fps');
      const elLat = document.getElementById('yolo-latency');
      const elObj = document.getElementById('yolo-obj-count');
      if (elFps) elFps.textContent = DW_STATE.currentFps;
      if (elLat) elLat.textContent = DW_STATE.currentLatency === null ? '—' : `${DW_STATE.currentLatency}ms`;
      if (elObj) elObj.textContent = localMedia && window.DW_BROWSER_CV?.state.status!=='ready' ? '—' : detectedCount;
      if(localMedia) renderLocalDetectionResults();
    }

    requestAnimationFrame(renderYoloFrame);
  }

  requestAnimationFrame(renderYoloFrame);
}

// Procedural CCTV background
function drawDrainageCCTVScene(ctx, W, H) {
  // Culvert tunnel dark background
  const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
  bgGrad.addColorStop(0, '#060d1a');
  bgGrad.addColorStop(0.6, '#091322');
  bgGrad.addColorStop(1, '#030812');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Concrete culvert perspective lines
  ctx.strokeStyle = '#12233b';
  ctx.lineWidth = 1.2;
  const cx = W / 2, cy = H * 0.42;

  // Perspective grids
  for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 6) {
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * W, cy + Math.sin(angle) * H);
    ctx.stroke();
  }

  // Drainage conduit rings
  ctx.strokeStyle = 'rgba(30, 58, 95, 0.4)';
  for (let r = 50; r < Math.max(W, H); r += 45) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, r * 1.2, r * 0.8, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Flowing water surface at the bottom
  const waterY = H * 0.62;
  const waterGrad = ctx.createLinearGradient(0, waterY, 0, H);
  if (DW_STATE.isStorm) {
    waterGrad.addColorStop(0, 'rgba(14, 116, 144, 0.7)');
    waterGrad.addColorStop(1, 'rgba(8, 47, 73, 0.9)');
  } else {
    waterGrad.addColorStop(0, 'rgba(14, 165, 233, 0.55)');
    waterGrad.addColorStop(1, 'rgba(30, 64, 175, 0.85)');
  }
  ctx.fillStyle = waterGrad;
  ctx.fillRect(0, waterY, W, H - waterY);

  // Concrete drainage grate lines
  ctx.strokeStyle = 'rgba(15, 32, 56, 0.8)';
  ctx.lineWidth = 2;
  for (let x = 60; x < W - 60; x += 35) {
    ctx.beginPath();
    ctx.moveTo(x, waterY - 30);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
}

// Flowing ripples animation
let waterPhase = 0;
function drawWaterCurrentOverlay(ctx, W, H) {
  const currentCam = CAM_PRESETS[DW_STATE.activeCamId] || CAM_PRESETS[1];
  waterPhase += (currentCam.flowSpeed || 1) * 0.04 * (DW_STATE.isStorm ? 2 : 1);

  ctx.strokeStyle = 'rgba(0, 229, 255, 0.12)';
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 4; i++) {
    const yBase = H * 0.68 + i * 22;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 15) {
      const y = yBase + Math.sin(x * 0.02 + waterPhase + i) * 4;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

// Bounding box tracking & rendering
function drawYoloBoundingBoxes(ctx, W, H) {
  let detected = 0;
  const time = performance.now() * 0.001;

  currentTrackedObjects.forEach((obj, idx) => {
    // Confidence threshold filter
    const confJitter = Math.sin(time * 2 + idx) * 0.015;
    const currentConf = Math.min(0.99, Math.max(0.40, obj.baseConf + confJitter));

    if (currentConf < DW_STATE.confThreshold) return;

    // Class filter check
    if (!DW_STATE.activeFilters.has('all') && !DW_STATE.activeFilters.has(obj.class)) return;

    detected++;

    // Floating drift physics
    obj.t = (obj.t || 0) + 0.01;
    const dx = Math.sin(obj.t * 0.8 + idx) * 0.012;
    const dy = Math.cos(obj.t * 0.6 + idx) * 0.008;

    const bx = (obj.x + dx) * W;
    const by = (obj.y + dy) * H;
    const bw = obj.w * W;
    const bh = obj.h * H;

    // Glowing Bounding Box rectangle
    ctx.save();
    ctx.strokeStyle = obj.color;
    ctx.lineWidth = 2;
    ctx.shadowColor = obj.color;
    ctx.shadowBlur = 8;
    ctx.strokeRect(bx, by, bw, bh);

    // Corner reticles
    const cLen = 10;
    ctx.lineWidth = 3.5;
    // Top-left
    ctx.beginPath(); ctx.moveTo(bx, by + cLen); ctx.lineTo(bx, by); ctx.lineTo(bx + cLen, by); ctx.stroke();
    // Top-right
    ctx.beginPath(); ctx.moveTo(bx + bw - cLen, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + cLen); ctx.stroke();
    // Bottom-left
    ctx.beginPath(); ctx.moveTo(bx, by + bh - cLen); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + cLen, by + bh); ctx.stroke();
    // Bottom-right
    ctx.beginPath(); ctx.moveTo(bx + bw - cLen, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - cLen); ctx.stroke();
    ctx.restore();

    // Label banner
    const labelText = `${obj.label} ${(currentConf * 100).toFixed(1)}%`;
    ctx.font = 'bold 10px JetBrains Mono, monospace';
    const textWidth = ctx.measureText(labelText).width;
    const pad = 6;

    ctx.fillStyle = obj.color;
    ctx.fillRect(bx, by - 18, textWidth + pad * 2, 18);

    ctx.fillStyle = '#000';
    ctx.fillText(labelText, bx + pad, by - 5);
  });

  return detected;
}

function drawHudCorners(ctx, W, H) {
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.4)';
  ctx.lineWidth = 2;
  const p = 14, len = 20;

  // TL
  ctx.beginPath(); ctx.moveTo(p, p + len); ctx.lineTo(p, p); ctx.lineTo(p + len, p); ctx.stroke();
  // TR
  ctx.beginPath(); ctx.moveTo(W - p - len, p); ctx.lineTo(W - p, p); ctx.lineTo(W - p, p + len); ctx.stroke();
  // BL
  ctx.beginPath(); ctx.moveTo(p, H - p - len); ctx.lineTo(p, H - p); ctx.lineTo(p + len, H - p); ctx.stroke();
  // BR
  ctx.beginPath(); ctx.moveTo(W - p - len, H - p); ctx.lineTo(W - p, H - p); ctx.lineTo(W - p, H - p - len); ctx.stroke();
}

// ──────────────────────────────────────────────
//  CAMERA SWITCHER & SYNC
// ──────────────────────────────────────────────
function selectFeed(id) {
  ++cameraGeneration;stopLocalMedia();
  DW_STATE.activeCamId = id;
  document.getElementById('camera-active-indicator').textContent='CCTV SIMULASI';

  document.querySelectorAll('.feed-card').forEach(c => c.classList.remove('active'));
  const card = document.getElementById('feed-' + id);
  if (card) card.classList.add('active');

  const preset = CAM_PRESETS[id];
  if (!preset) return;

  const label = document.getElementById('active-cam-label');
  if (label) label.textContent = preset.name;

  const statusBadge = document.getElementById('hud-cam-status');
  if (statusBadge) {
    if (preset.status === 'critical') {
      statusBadge.textContent = 'DEMO: SUMBATAN';
      statusBadge.style.color = '#f87171';
      statusBadge.style.borderColor = 'rgba(239,68,68,0.5)';
      statusBadge.style.background = 'rgba(239,68,68,0.2)';
    } else if (preset.status === 'warning') {
      statusBadge.textContent = 'DEMO: PERINGATAN';
      statusBadge.style.color = '#fbbf24';
      statusBadge.style.borderColor = 'rgba(245,158,11,0.5)';
      statusBadge.style.background = 'rgba(245,158,11,0.2)';
    } else {
      statusBadge.textContent = 'DEMO: ALIRAN NORMAL';
      statusBadge.style.color = '#86efac';
      statusBadge.style.borderColor = 'rgba(34,197,94,0.5)';
      statusBadge.style.background = 'rgba(34,197,94,0.2)';
    }
  }

  // Load preset objects
  currentTrackedObjects = JSON.parse(JSON.stringify(preset.baseObjects));

  // Sync detection results list
  updateDetectionResultsList();

  // Highlight associated sensor in table/detail
  selectSensorNode(preset.sensorId);

  playTone(800, 'sine', 0.08, 0.04);
  addEventLog('YOLO', 'badge-yolo', `Operator beralih ke saluran feed <strong>${preset.name}</strong>`);
}

function updateDetectionResultsList() {
  const container = document.getElementById('detection-list');
  if (!container) return;
  if(DW_STATE.webcamActive||DW_STATE.uploadedImage){renderLocalDetectionResults();return;}

  container.innerHTML = currentTrackedObjects.map(obj => {
    const confPct = (obj.baseConf * 100).toFixed(1);
    return `
      <div class="det-item ${obj.class === 'blockage' ? 'critical-det' : ''}">
        <div class="det-color" style="background:${obj.color}"></div>
        <div class="det-info">
          <span class="det-class">${obj.label}</span>
          <div class="det-bar"><div class="det-fill" style="width:${confPct}%;background:${obj.color}"></div></div>
        </div>
        <span class="det-conf">${confPct}%</span>
      </div>
    `;
  }).join('');
}

// ──────────────────────────────────────────────
//  COMPUTER VISION REAL-TIME ENGINE & ANALYTICS
// ──────────────────────────────────────────────
const cvOffscreen = document.createElement('canvas');
cvOffscreen.width = 160;
cvOffscreen.height = 120;
const cvOffCtx = cvOffscreen.getContext('2d', { willReadFrequently: true });
let prevGrayData = null;
let smoothCentroidX = 0.5;
let smoothCentroidY = 0.45;
let cameraMotionEnergy = 0;

function runRealtimeCvFrameAnalysis(sourceMedia, ctx, W, H) {
  if (!sourceMedia) return;
  try {
    cvOffCtx.drawImage(sourceMedia, 0, 0, cvOffscreen.width, cvOffscreen.height);
    const imgData = cvOffCtx.getImageData(0, 0, cvOffscreen.width, cvOffscreen.height);
    const d = imgData.data;
    const len = d.length;

    let totalDiff = 0;
    let sumX = 0;
    let sumY = 0;
    let motionPixels = 0;

    const currentGray = new Uint8Array(cvOffscreen.width * cvOffscreen.height);

    for (let i = 0, p = 0; i < len; i += 4, p++) {
      const gray = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      currentGray[p] = gray;

      if (prevGrayData) {
        const diff = Math.abs(gray - prevGrayData[p]);
        if (diff > 22) {
          totalDiff += diff;
          const px = p % cvOffscreen.width;
          const py = Math.floor(p / cvOffscreen.width);
          sumX += px;
          sumY += py;
          motionPixels++;
        }
      }
    }
    prevGrayData = currentGray;
    window.DW_BROWSER_CV?.tick(sourceMedia);

    cameraMotionEnergy = motionPixels / (cvOffscreen.width * cvOffscreen.height);

    // Dynamic Tracking centroid updates based on real motion/debris in camera feed
    if (motionPixels > 35) {
      const targetX = (sumX / motionPixels) / cvOffscreen.width;
      const targetY = (sumY / motionPixels) / cvOffscreen.height;

      smoothCentroidX += (targetX - smoothCentroidX) * 0.15;
      smoothCentroidY += (targetY - smoothCentroidY) * 0.15;


    }

    // Apply active Computer Vision visual mode overlay
    if (DW_STATE.cvVisualMode === 'edge') {
      applySobelEdgeFilter(ctx, W, H);
    } else if (DW_STATE.cvVisualMode === 'heatmap') {
      applyHeatmapOverlay(ctx, W, H, smoothCentroidX, smoothCentroidY, cameraMotionEnergy);
    } else if (DW_STATE.cvVisualMode === 'waterline') {
      drawRelativeGrid(ctx, W, H);
    }
  } catch (err) {
    // Media access or canvas fallback
  }
}

function drawLocalObjects(ctx,W,H,source) {
  const model=window.DW_BROWSER_CV?.state;
  if(!model || model.status!=='ready' || model.source!==source || model.latency==null || DW_STATE.cvVisualMode!=='yolo') return 0;
  const sw=source.videoWidth||source.naturalWidth||source.width,sh=source.videoHeight||source.naturalHeight||source.height;
  if(!sw||!sh)return 0;
  let count=0;for(const d of model.predictions){if(d.score<DW_STATE.confThreshold)continue;
    const candidate=['bottle','cup','bowl'].includes(d.class);if(!DW_STATE.activeFilters.has('all')&&!(candidate&&DW_STATE.activeFilters.has('plastic')))continue;
    const [x,y,w,h]=d.bbox.map((n,i)=>n*(i%2===0?W/sw:H/sh));ctx.strokeStyle=candidate?'#fbbf24':'#22d3ee';ctx.lineWidth=2;ctx.strokeRect(x,y,w,h);ctx.fillStyle=ctx.strokeStyle;ctx.font='bold 11px sans-serif';ctx.fillText(`${d.class} ${Math.round(d.score*100)}%`,Math.max(0,x),Math.max(12,y-3));count++;
  }return count;
}
function renderLocalDetectionResults(){const list=document.getElementById('detection-list'); if(!list)return; const model=window.DW_BROWSER_CV?.state;
  const rows=model?.status==='ready'?model.predictions.filter(d=>d.score>=DW_STATE.confThreshold&&(DW_STATE.activeFilters.has('all')||(['bottle','cup','bowl'].includes(d.class)&&DW_STATE.activeFilters.has('plastic')))):[];
  list.replaceChildren(); if(!rows.length){const p=document.createElement('p');p.className='det-info';p.textContent=model?.status==='ready'?'Belum ada objek model umum di atas ambang. Ini bukan bukti saluran bebas sumbatan.':'Aktifkan COCO untuk kandidat objek; mode Sobel/heatmap/gerak tetap lokal.';list.append(p);}else for(const d of rows){const p=document.createElement('div');p.className='det-item';const name=document.createElement('span');name.className='det-class';name.textContent=d.class+(['bottle','cup','bowl'].includes(d.class)?' · kandidat (jenis material belum pasti)':' · objek umum');const score=document.createElement('span');score.className='det-conf';score.textContent=`${Math.round(d.score*100)}%`;p.append(name,score);list.append(p);}
  const badge=document.getElementById('hud-cam-status');if(badge){badge.textContent=`GERAK ${Math.round(cameraMotionEnergy*100)}% · BUKAN SUMBATAN`;badge.style.color='#67e8f9';badge.style.background='rgba(0,229,255,.12)';badge.style.borderColor='rgba(0,229,255,.4)';}
  const mode=document.getElementById('yolo-active-mode');if(mode&&DW_STATE.cvVisualMode==='yolo')mode.textContent=model?.status==='ready'?'COCO · UMUM':'CITRA LOKAL';
}
function drawRelativeGrid(ctx,W,H){ctx.save();ctx.strokeStyle='#22d3ee';ctx.lineWidth=1;ctx.font='10px sans-serif';ctx.fillStyle='#fff';for(let i=1;i<10;i++){const y=H*i/10;ctx.beginPath();ctx.moveTo(25,y);ctx.lineTo(W-25,y);ctx.stroke();ctx.fillText(`${i*10}%`,3,y-3);}ctx.fillText('Grid relatif · bukan ukuran cm (perlu kalibrasi)',30,45);ctx.restore();}
let localObjectUrl=null;
function stopLocalMedia(){if(DW_STATE.webcamStream)DW_STATE.webcamStream.getTracks().forEach(t=>t.stop());DW_STATE.webcamStream=null;DW_STATE.webcamActive=false;const video=document.getElementById('webcam-video');if(video){video.pause();video.srcObject=null;video.classList.remove('active');}if(DW_STATE.uploadedImage instanceof HTMLVideoElement){DW_STATE.uploadedImage.pause();DW_STATE.uploadedImage.removeAttribute('src');DW_STATE.uploadedImage.load();}DW_STATE.uploadedImage=null;if(localObjectUrl){URL.revokeObjectURL(localObjectUrl);localObjectUrl=null;}prevGrayData=null;cameraMotionEnergy=0;window.DW_BROWSER_CV?.reset();document.getElementById('btn-webcam')?.classList.remove('active');const btn=document.getElementById('webcam-btn-text');if(btn)btn.textContent='Buka Kamera Laptop / HP';}

function applySobelEdgeFilter(ctx, W, H) {
  ctx.save();
  ctx.fillStyle = 'rgba(6, 182, 212, 0.12)';
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#00e5ff';
  ctx.lineWidth = 1.6;
  ctx.shadowColor = '#00e5ff';
  ctx.shadowBlur = 8;

  const step = 28;
  const time = performance.now() * 0.003;
  for (let y = 15; y < H; y += step) {
    ctx.beginPath();
    for (let x = 0; x <= W; x += 18) {
      const offset = Math.sin(x * 0.035 + y * 0.02 + time) * 6;
      if (x === 0) ctx.moveTo(x, y + offset);
      else ctx.lineTo(x, y + offset);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function applyHeatmapOverlay(ctx, W, H, cxNorm, cyNorm, energy) {
  ctx.save();
  const cx = cxNorm * W;
  const cy = cyNorm * H;
  const radius = Math.max(75, Math.min(185, 95 + energy * 220));

  const heatGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, radius);
  heatGrad.addColorStop(0, 'rgba(239, 68, 68, 0.72)');
  heatGrad.addColorStop(0.35, 'rgba(245, 158, 11, 0.52)');
  heatGrad.addColorStop(0.7, 'rgba(34, 197, 94, 0.32)');
  heatGrad.addColorStop(1, 'rgba(6, 182, 212, 0)');

  ctx.fillStyle = heatGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx - 22, cy); ctx.lineTo(cx + 22, cy);
  ctx.moveTo(cx, cy - 22); ctx.lineTo(cx, cy + 22);
  ctx.stroke();

  ctx.fillStyle = '#ef4444';
  ctx.font = 'bold 10px JetBrains Mono, monospace';
  ctx.fillText('HOTSPOT DEBRIS TINGGI', cx + 12, cy - 8);
  ctx.restore();
}

function drawWaterlineGridOverlay(ctx, W, H) {
  ctx.save();
  const rulerX = 40;
  const topY = 55;
  const botY = H - 50;
  const rulerH = botY - topY;

  ctx.fillStyle = 'rgba(6, 13, 26, 0.75)';
  ctx.fillRect(rulerX - 25, topY - 10, 50, rulerH + 20);
  ctx.strokeStyle = '#00e5ff';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(rulerX - 25, topY - 10, 50, rulerH + 20);

  const sensor = SENSOR_DATA[0] || { level: 87.2 };
  const waterLevelCm = sensor.level;
  const maxCm = 120;
  const waterNorm = Math.min(1, Math.max(0, waterLevelCm / maxCm));
  const surfaceY = botY - (waterNorm * rulerH);

  for (let cm = 0; cm <= maxCm; cm += 20) {
    const y = botY - (cm / maxCm) * rulerH;
    ctx.strokeStyle = cm > 80 ? '#ef4444' : cm > 50 ? '#f59e0b' : '#22c55e';
    ctx.lineWidth = cm % 40 === 0 ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(rulerX - 16, y);
    ctx.lineTo(rulerX + 16, y);
    ctx.stroke();

    ctx.fillStyle = '#fff';
    ctx.font = '9px JetBrains Mono, monospace';
    ctx.fillText(`${cm}cm`, rulerX + 22, y + 3);
  }

  // Dynamic laser water level line across canvas
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(rulerX + 50, surfaceY);
  ctx.lineTo(W - 20, surfaceY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Surface water badge
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(W - 170, surfaceY - 20, 150, 18);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 9px JetBrains Mono, monospace';
  ctx.fillText(`PERMUKAAN AIR: ${waterLevelCm.toFixed(1)} cm`, W - 165, surfaceY - 7);

  ctx.restore();
}

// ──────────────────────────────────────────────
//  WEBCAM & MOBILE CAMERA ACCESS (COMPUTER VISION)
// ──────────────────────────────────────────────
async function toggleWebcam(){
  if(DW_STATE.webcamActive){selectFeed(DW_STATE.activeCamId);showToast('Kamera dimatikan','Kembali ke ilustrasi CCTV demo.','info');return;}
  await startWebcamStream(DW_STATE.cameraFacingMode);
}
let cameraGeneration=0;
async function startWebcamStream(facingMode='user'){
  const generation=++cameraGeneration;stopLocalMedia();currentTrackedObjects=[];renderLocalDetectionResults();
  const video=document.getElementById('webcam-video'),indicator=document.getElementById('camera-active-indicator'),overlay=document.getElementById('cam-error-overlay');
  try{if(!navigator.mediaDevices?.getUserMedia)throw Error('Akses kamera memerlukan HTTPS atau localhost.');
    const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facingMode},width:{ideal:1280},height:{ideal:720}},audio:false});
    if(generation!==cameraGeneration){stream.getTracks().forEach(t=>t.stop());return;}
    DW_STATE.webcamStream=stream;DW_STATE.webcamActive=true;DW_STATE.cameraFacingMode=facingMode;video.srcObject=stream;await video.play();video.classList.add('active');document.getElementById('btn-webcam').classList.add('active');document.getElementById('webcam-btn-text').textContent='Matikan Kamera';indicator.textContent='KAMERA LOKAL · NYATA';overlay?.classList.add('hidden');
    stream.getVideoTracks().forEach(t=>t.addEventListener('ended',()=>{if(DW_STATE.webcamStream===stream)selectFeed(DW_STATE.activeCamId);}));
    showToast('Kamera lokal aktif','Citra diproses di perangkat; tanpa klaim model drainase khusus.','success');
  }catch(err){if(generation!==cameraGeneration)return;stopLocalMedia();indicator.textContent='KAMERA TIDAK TERSEDIA';overlay?.classList.remove('hidden');showToast('Kamera tidak tersedia','Periksa izin, perangkat, atau akses HTTPS.','warning');}
}

async function changeCameraFacingMode(mode) {
  DW_STATE.cameraFacingMode = mode;
  const select = document.getElementById('camera-device-select');
  if (select) select.value = mode;

  if (DW_STATE.webcamActive) {
    await startWebcamStream(mode);
  } else {
    showToast('Kamera Dipilih', `Arah kamera diatur ke: ${mode === 'environment' ? 'Kamera Belakang (Saluran Air)' : 'Kamera Depan (User)'}. Klik "Buka Kamera" untuk mengaktifkan.`, 'info');
  }
}

function setCvVisualMode(mode, btnEl) {
  DW_STATE.cvVisualMode = mode;

  document.querySelectorAll('.cv-mode-btn').forEach(b => b.classList.remove('active'));
  if (btnEl) btnEl.classList.add('active');

  const modeTag = document.getElementById('yolo-active-mode');
  const labels = {
    yolo: (DW_STATE.webcamActive||DW_STATE.uploadedImage)?'OBJEK UMUM / CITRA':'DEMO BOX',
    edge: 'SOBEL EDGE',
    heatmap: 'HEATMAP GERAK (BUKAN SUHU)',
    waterline: 'GRID RELATIF / DEMO'
  };
  if (modeTag) modeTag.textContent = labels[mode] || mode.toUpperCase();

  playTone(520, 'sine', 0.08, 0.08);
  addEventLog('CV', 'badge-yolo', `Visual mode Computer Vision dialihkan ke: <strong>${labels[mode]}</strong>.`);
}

function captureCvSnapshot() {
  const canvas = document.getElementById('yolo-live-canvas');
  if (!canvas) return;

  const snapCanvas = document.createElement('canvas');
  snapCanvas.width = canvas.width;
  snapCanvas.height = canvas.height;
  const sCtx = snapCanvas.getContext('2d');

  sCtx.drawImage(canvas, 0, 0);

  // Watermark footer
  sCtx.fillStyle = 'rgba(6, 13, 26, 0.85)';
  sCtx.fillRect(0, snapCanvas.height - 32, snapCanvas.width, 32);

  sCtx.fillStyle = '#00e5ff';
  sCtx.font = 'bold 11px JetBrains Mono, monospace';
  sCtx.fillText((DW_STATE.webcamActive||DW_STATE.uploadedImage) ? 'DRAINWATCH · ANALISIS LOKAL (BELUM VALIDASI)' : 'DRAINWATCH · FRAME SIMULASI', 15, snapCanvas.height - 12);

  const nowStr = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
  sCtx.fillStyle = '#94a3b8';
  sCtx.font = '10px JetBrains Mono, monospace';
  sCtx.textAlign = 'right';
  sCtx.fillText(`${nowStr} WIB`, snapCanvas.width - 15, snapCanvas.height - 12);

  const link = document.createElement('a');
  link.download = `DrainWatch_CV_${Date.now()}.png`;
  link.href = snapCanvas.toDataURL('image/png');
  link.click();

  playTone(880, 'sine', 0.12, 0.15);
  setTimeout(() => playTone(1200, 'sine', 0.15, 0.12), 100);

  showToast('Snapshot Berhasil Diunduh', 'Tangkapan visual dengan label sumber disimpan sebagai PNG.', 'success');
  addEventLog('CV', 'badge-yolo', `Snapshot bukti visual berhasil diekspor: <code>${link.download}</code>`);
}

// ──────────────────────────────────────────────
//  OPEN-METEO REALTIME WEATHER INTEGRATION (BOJONGSOANG)
// ──────────────────────────────────────────────
async function fetchRealtimeWeatherData(forceToast=false){
  let weather=null;const timeoutFetch=async url=>{const c=new AbortController(),t=setTimeout(()=>c.abort(),8000);try{const r=await fetch(url,{signal:c.signal});if(!r.ok)throw Error('HTTP '+r.status);return await r.json();}finally{clearTimeout(t);}};
  try{const data=await timeoutFetch('/api/weather');if(data.status==='success'&&data.current)weather=data;}catch{}
  if(!weather){try{const raw=await timeoutFetch('https://api.open-meteo.com/v1/forecast?latitude=-6.9745&longitude=107.6303&current=temperature_2m,relative_humidity_2m,precipitation,rain,surface_pressure&hourly=rain&forecast_days=3&timezone=GMT&timeformat=unixtime');const c=raw.current;if(!c||!Number.isFinite(c.time)||!Number.isFinite(c.interval)||c.interval<=0||Math.abs(Date.now()/1000-c.time)>10800)throw Error('Data waktu cuaca tidak valid');weather={status:'success',source:'Open-Meteo',source_type:'weather_model',current:{temperature_c:c.temperature_2m,relative_humidity_pct:c.relative_humidity_2m,rain_mm_h:Number.isFinite(c.rain)?c.rain*3600/c.interval:null,precipitation_mm_h:Number.isFinite(c.precipitation)?c.precipitation*3600/c.interval:null,surface_pressure_hpa:c.surface_pressure,time:new Date(c.time*1000).toISOString()}};}catch{}}
  const set=(id,value)=>{const e=document.getElementById(id);if(e)e.textContent=value;};const f=(v,unit,d=1)=>Number.isFinite(v)?`${v.toFixed(d)}${unit}`:'—';
  if(!weather){DW_STATE.liveWeather={rain_mm_h:null,temp_c:null,humid_pct:null,pressure_hpa:null,lastUpdate:null,forecastRain:[]};['wh-rain','wh-temp','wh-humid'].forEach(id=>set(id,'—'));set('wh-time','Tidak tersedia');set('weather-status-label','OPEN-METEO · OFFLINE');set('dw-live-weather','Data model cuaca tidak tersedia. Tidak ada angka pengganti.');if(forceToast)showToast('Cuaca belum tersedia','Periksa jaringan dan coba lagi.','warning');return;}
  const c=weather.current,rain=Number.isFinite(c.rain_mm_h)?c.rain_mm_h:null,temp=Number.isFinite(c.temperature_c)?c.temperature_c:null,humid=Number.isFinite(c.relative_humidity_pct)?c.relative_humidity_pct:null,time=Date.parse(c.time||weather.data_timestamp);
  if(!Number.isFinite(time)||Math.abs(Date.now()-time)>7200000){DW_STATE.liveWeather={rain_mm_h:null,temp_c:null,humid_pct:null,pressure_hpa:null,lastUpdate:null,forecastRain:[]};set('weather-status-label','OPEN-METEO · DATA USANG');set('wh-time','Data usang');['wh-rain','wh-temp','wh-humid'].forEach(id=>set(id,'—'));set('dw-live-weather','Data model cuaca usang. Tidak dipakai untuk monitoring.');return;}
  const timeLabel=new Date(time).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'short',timeStyle:'short'})+' WIB';DW_STATE.liveWeather={rain_mm_h:rain,temp_c:temp,humid_pct:humid,pressure_hpa:c.surface_pressure_hpa??null,lastUpdate:timeLabel,forecastRain:weather.forecast_72h?.hourly_rain_mm??[]};
  set('wh-rain',f(rain,' mm/jam'));set('wh-temp',f(temp,' °C'));set('wh-humid',f(humid,'%',0));set('wh-time',timeLabel);set('weather-status-label','OPEN-METEO · MODEL CUACA');set('dw-live-weather',`${timeLabel} · hujan ${f(rain,' mm/jam')} · suhu ${f(temp,' °C')} · kelembapan ${f(humid,'%',0)}. Ini data model cuaca, bukan pengukuran node drainase.`);if(forceToast)showToast('Data model cuaca diperbarui',timeLabel,'success');
  // Cuaca tidak digunakan untuk mengubah pembacaan sensor terukur atau mengarang sensor.
}
function handleMediaUpload(event){const file=event.target.files?.[0];if(!file)return;const generation=++cameraGeneration;stopLocalMedia();currentTrackedObjects=[];renderLocalDetectionResults();const indicator=document.getElementById('camera-active-indicator');if(!/^image\/|^video\//.test(file.type)){showToast('File tidak didukung','Pilih gambar atau video.','warning');return;}localObjectUrl=URL.createObjectURL(file);if(file.type.startsWith('video/')){const video=document.createElement('video');video.src=localObjectUrl;video.muted=true;video.loop=true;video.playsInline=true;video.onloadeddata=()=>{if(generation!==cameraGeneration){video.pause();return;}DW_STATE.uploadedImage=video;video.play().catch(()=>{});indicator.textContent='VIDEO LOKAL · REKAMAN';};video.onerror=()=>showToast('Video gagal dibaca','Format video tidak kompatibel dengan browser.','warning');}else{const img=new Image();img.onload=()=>{if(generation!==cameraGeneration)return;DW_STATE.uploadedImage=img;indicator.textContent='FOTO LOKAL · ANALISIS';};img.onerror=()=>showToast('Gambar gagal dibaca','Pilih format gambar yang didukung.','warning');img.src=localObjectUrl;}event.target.value='';}


function updateConfThreshold(val) {
  DW_STATE.confThreshold = parseFloat(val) / 100;
  const label = document.getElementById('conf-val-label');
  if (label) label.textContent = `${val}%`;
}

function filterDetectionClass(cls, pillEl) {
  if (cls === 'all') {
    DW_STATE.activeFilters.clear();
    DW_STATE.activeFilters.add('all');
    document.querySelectorAll('.filter-pill').forEach(p => p.classList.add('active'));
  } else {
    document.querySelector('.filter-pill[data-class="all"]').classList.remove('active');
    DW_STATE.activeFilters.delete('all');

    if (DW_STATE.activeFilters.has(cls)) {
      DW_STATE.activeFilters.delete(cls);
      if (pillEl) pillEl.classList.remove('active');
    } else {
      DW_STATE.activeFilters.add(cls);
      if (pillEl) pillEl.classList.add('active');
    }

    if (DW_STATE.activeFilters.size === 0) {
      filterDetectionClass('all');
    }
  }
}

// ──────────────────────────────────────────────
//  CONTINUOUS REAL-TIME CHARTS (ECG/STREAMING)
// ──────────────────────────────────────────────
function initCharts() {
  drawWaterLevelChart();
  drawBlockageChart();
  drawFlowChart();
  drawPredictionChart();
  drawPerfChart();
}

function pushChartRealtimeTick() {
  const now = new Date();
  const timeLabel = now.toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit'});

  CHART_HISTORY.times.shift();
  CHART_HISTORY.times.push(timeLabel);

  // Storm or normal trend
  const stormFactor = DW_STATE.isStorm ? 2.8 : (DW_STATE.autoPump ? -2.2 : (Math.random() - 0.48) * 1.8);

  const lastA = CHART_HISTORY.zonaA[CHART_HISTORY.zonaA.length - 1];
  const lastB = CHART_HISTORY.zonaB[CHART_HISTORY.zonaB.length - 1];
  const lastC = CHART_HISTORY.zonaC[CHART_HISTORY.zonaC.length - 1];

  const newA = Math.max(10, Math.min(98, lastA + stormFactor + (Math.random() - 0.5) * 1.5));
  const newB = Math.max(10, Math.min(95, lastB + stormFactor * 0.8 + (Math.random() - 0.5) * 1.2));
  const newC = Math.max(5, Math.min(88, lastC + stormFactor * 0.6 + (Math.random() - 0.5) * 1.0));

  CHART_HISTORY.zonaA.shift(); CHART_HISTORY.zonaA.push(parseFloat(newA.toFixed(1)));
  CHART_HISTORY.zonaB.shift(); CHART_HISTORY.zonaB.push(parseFloat(newB.toFixed(1)));
  CHART_HISTORY.zonaC.shift(); CHART_HISTORY.zonaC.push(parseFloat(newC.toFixed(1)));

  drawWaterLevelChart();
  drawBlockageChart();
  drawFlowChart();
}

function drawWaterLevelChart() {
  const canvas = document.getElementById('waterLevelChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width = canvas.offsetWidth || 500;
  const H = canvas.height = 220;

  const padL = 45, padR = 20, padT = 20, padB = 40;
  const gW = W - padL - padR, gH = H - padT - padB;
  const maxY = 100;
  const dangerLine = 80;

  ctx.clearRect(0, 0, W, H);

  // Horizontal grid lines
  for (let i = 0; i <= 5; i++) {
    const y = padT + (gH / 5) * i;
    const val = maxY - (maxY / 5) * i;
    ctx.beginPath();
    ctx.moveTo(padL, y); ctx.lineTo(padL + gW, y);
    ctx.strokeStyle = 'rgba(30,58,95,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = 'rgba(148,163,184,0.6)';
    ctx.font = '10px JetBrains Mono, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(val + 'cm', padL - 6, y + 4);
  }

  // Ambang Bahaya line (90 cm)
  const dangerY = padT + gH - (gH * dangerLine / maxY);
  ctx.beginPath();
  ctx.moveTo(padL, dangerY); ctx.lineTo(padL + gW, dangerY);
  ctx.strokeStyle = 'rgba(239,68,68,0.7)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#ef4444';
  ctx.font = '9px JetBrains Mono, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('Ambang Bahaya (90cm)', padL + 6, dangerY - 4);

  // Dataset rendering
  const datasets = [
    { data: CHART_HISTORY.zonaA, color: '#00e5ff', fill: 'rgba(0,229,255,0.1)' },
    { data: CHART_HISTORY.zonaB, color: '#f59e0b', fill: 'rgba(245,158,11,0.08)' },
    { data: CHART_HISTORY.zonaC, color: '#ef4444', fill: 'rgba(239,68,68,0.06)' },
  ];

  datasets.forEach(ds => {
    const step = gW / (ds.data.length - 1);

    // Area fill
    ctx.beginPath();
    ctx.moveTo(padL, padT + gH);
    ds.data.forEach((v, i) => {
      const x = padL + i * step;
      const y = padT + gH - (gH * v / maxY);
      ctx.lineTo(x, y);
    });
    ctx.lineTo(padL + gW, padT + gH);
    ctx.closePath();
    ctx.fillStyle = ds.fill;
    ctx.fill();

    // Spline / Line stroke
    ctx.beginPath();
    ds.data.forEach((v, i) => {
      const x = padL + i * step;
      const y = padT + gH - (gH * v / maxY);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = ds.color;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Pulse dot at current (newest) point
    const lastX = padL + (ds.data.length - 1) * step;
    const lastY = padT + gH - (gH * ds.data[ds.data.length - 1] / maxY);
    ctx.beginPath();
    ctx.arc(lastX, lastY, 4, 0, Math.PI * 2);
    ctx.fillStyle = ds.color;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lastX, lastY, 2, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
  });

  // Time labels
  ctx.fillStyle = 'rgba(148,163,184,0.7)';
  ctx.font = '9px JetBrains Mono, monospace';
  ctx.textAlign = 'center';
  const labelStep = Math.ceil(CHART_HISTORY.times.length / 6);
  CHART_HISTORY.times.forEach((t, i) => {
    if (i % labelStep === 0) {
      const x = padL + i * (gW / (CHART_HISTORY.times.length - 1));
      ctx.fillText(t, x, H - 10);
    }
  });
}

function drawBlockageChart() {
  const canvas = document.getElementById('blockageChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width = canvas.offsetWidth || 280;
  const H = canvas.height = 180;

  // Recount from active sensor data
  const normalCount = SENSOR_DATA.filter(s => s.blockage < 40).length;
  const warningCount = SENSOR_DATA.filter(s => s.blockage >= 40 && s.blockage <= 70).length;
  const criticalCount = SENSOR_DATA.filter(s => s.blockage > 70).length;

  const data = [
    { v: normalCount, c: '#22c55e' },
    { v: warningCount, c: '#f59e0b' },
    { v: criticalCount, c: '#ef4444' }
  ];
  const total = data.reduce((a, b) => a + b.v, 0) || 1;
  const cx = W / 2, cy = H / 2, r = Math.min(W, H) / 2 - 18, inner = r * 0.65;

  ctx.clearRect(0, 0, W, H);

  let startAngle = -Math.PI / 2;
  data.forEach(d => {
    const angle = (d.v / total) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, startAngle, startAngle + angle);
    ctx.closePath();
    ctx.fillStyle = d.c;
    ctx.fill();
    startAngle += angle;
  });

  // Inner cutout
  ctx.beginPath();
  ctx.arc(cx, cy, inner, 0, Math.PI * 2);
  ctx.fillStyle = '#0d1626';
  ctx.fill();

  // Text
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 22px Outfit, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(total, cx, cy - 2);

  ctx.fillStyle = 'rgba(148,163,184,0.8)';
  ctx.font = '10px Outfit, sans-serif';
  ctx.fillText('Total Sensor', cx, cy + 14);
}

function drawFlowChart() {
  const canvas = document.getElementById('flowChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width = canvas.offsetWidth || 280;
  const H = canvas.height = 180;

  ctx.clearRect(0, 0, W, H);

  const sampleSensors = SENSOR_DATA.slice(0, 10);
  const maxVal = 9.5;
  const barW = (W - 40) / sampleSensors.length;
  const padB = 30, padT = 15;
  const gH = H - padT - padB;

  sampleSensors.forEach((s, i) => {
    const bH = (s.flow / maxVal) * gH;
    const x = 20 + i * barW + barW * 0.15;
    const y = padT + gH - bH;
    const w = barW * 0.7;
    const color = s.flow < 2.5 ? '#ef4444' : s.flow < 5 ? '#f59e0b' : '#22c55e';

    const grad = ctx.createLinearGradient(x, y, x, y + bH);
    grad.addColorStop(0, color);
    grad.addColorStop(1, color.replace(')', ', 0.25)').replace('rgb', 'rgba'));
    ctx.fillStyle = grad;

    ctx.beginPath();
    ctx.roundRect(x, y, w, bH, [3, 3, 0, 0]);
    ctx.fill();

    // X-axis label
    ctx.fillStyle = 'rgba(148,163,184,0.6)';
    ctx.font = '8px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(s.id, x + w / 2, H - 10);
  });
}

function drawPredictionChart(horizon = CHART_HISTORY.predHorizon) {
  CHART_HISTORY.predHorizon = horizon;
  const canvas = document.getElementById('predictionChart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width = canvas.offsetWidth || 700;
  const H = canvas.height = 260;

  ctx.clearRect(0, 0, W, H);

  const padL = 50, padR = 20, padT = 20, padB = 40;
  const gW = W - padL - padR, gH = H - padT - padB;

  // Forecast points
  const points = horizon;
  const pred = [], lo = [], hi = [];
  let base = DW_STATE.isStorm ? 88 : 72;

  for (let i = 0; i < points; i++) {
    const trend = DW_STATE.isStorm ? 0.9 : (DW_STATE.autoPump ? -0.8 : (i < 12 ? 0.6 : -0.3));
    base = Math.max(15, Math.min(98, base + trend + (Math.random() - 0.5) * 2));
    pred.push(base);
    lo.push(Math.max(5, base - 5 - Math.random() * 3));
    hi.push(Math.min(100, base + 5 + Math.random() * 3));
  }

  // Grid
  for (let i = 0; i <= 5; i++) {
    const y = padT + (gH / 5) * i;
    const val = 100 - i * 20;
    ctx.beginPath();
    ctx.moveTo(padL, y); ctx.lineTo(padL + gW, y);
    ctx.strokeStyle = 'rgba(30,58,95,0.6)';
    ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = 'rgba(148,163,184,0.6)';
    ctx.font = '10px JetBrains Mono, monospace';
    ctx.textAlign = 'right';
    ctx.fillText(val + 'cm', padL - 6, y + 4);
  }

  // Danger line (90cm)
  const dangerY = padT + gH - (gH * 80 / 100);
  ctx.beginPath();
  ctx.moveTo(padL, dangerY); ctx.lineTo(padL + gW, dangerY);
  ctx.strokeStyle = 'rgba(239,68,68,0.7)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
  ctx.fillStyle = '#ef4444';
  ctx.font = '9px JetBrains Mono, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('Ambang contoh (80cm)', padL + 6, dangerY - 4);

  const xStep = gW / Math.max(1, points - 1);
  const toY = v => padT + gH - (gH * v / 100);

  // Confidence band
  ctx.beginPath();
  pred.forEach((v, i) => {
    const x = padL + i * xStep;
    i === 0 ? ctx.moveTo(x, toY(hi[i])) : ctx.lineTo(x, toY(hi[i]));
  });
  for (let i = points - 1; i >= 0; i--) {
    ctx.lineTo(padL + i * xStep, toY(lo[i]));
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(168,85,247,0.12)';
  ctx.fill();

  // Prediction line
  ctx.beginPath();
  pred.forEach((v, i) => {
    const x = padL + i * xStep;
    i === 0 ? ctx.moveTo(x, toY(v)) : ctx.lineTo(x, toY(v));
  });
  const lineGrad = ctx.createLinearGradient(padL, 0, padL + gW, 0);
  lineGrad.addColorStop(0, '#00e5ff');
  lineGrad.addColorStop(0.5, '#f59e0b');
  lineGrad.addColorStop(1, '#ef4444');
  ctx.strokeStyle = lineGrad;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Labels
  ctx.fillStyle = 'rgba(148,163,184,0.7)';
  ctx.font = '9px JetBrains Mono, monospace';
  ctx.textAlign = 'center';
  const stepLabel = Math.max(1, Math.floor(points / 6));
  for (let i = 0; i < points; i += stepLabel) {
    ctx.fillText(`+${i}h`, padL + i * xStep, H - 10);
  }
}

function drawPerfChart(){const canvas=document.getElementById('perfChart');if(!canvas)return;const ctx=canvas.getContext('2d');const W=canvas.width=canvas.offsetWidth||240,H=canvas.height=160;ctx.clearRect(0,0,W,H);ctx.fillStyle='#94a3b8';ctx.font='12px sans-serif';ctx.textAlign='center';ctx.fillText('Belum ada hasil evaluasi terukur',W/2,H/2-6);ctx.fillText('mAP / Precision / Recall: —',W/2,H/2+14);}

function setPredWindow(hours) {
  document.querySelectorAll('.pred-btn').forEach(b => b.classList.remove('active'));
  if (window.event?.target) window.event.target.classList.add('active');
  drawPredictionChart(hours);
  addEventLog('AI', 'badge-yolo', `Jendela horizon prediksi disesuaikan ke <strong>+${hours} Jam</strong>.`);
}

// ──────────────────────────────────────────────
//  SENSOR TABLE & SELECTION LOGIC
// ──────────────────────────────────────────────
function initSensorTable() {
  renderTable(filteredData);

  const search = document.getElementById('sensorSearch');
  const filter = document.getElementById('statusFilter');
  if (search) search.addEventListener('input', filterTable);
  if (filter) filter.addEventListener('change', filterTable);
}

function filterTable() {
  const query = (document.getElementById('sensorSearch')?.value || '').toLowerCase();
  const status = document.getElementById('statusFilter')?.value || '';
  filteredData = SENSOR_DATA.filter(s => {
    const matchQuery = s.id.toLowerCase().includes(query) || s.location.toLowerCase().includes(query);
    const matchStatus = !status || s.status === status;
    return matchQuery && matchStatus;
  });
  renderTable(filteredData);
}

function renderTable(data) {
  const tbody = document.getElementById('sensorTableBody');
  if (!tbody) return;

  const statusMap = {
    critical: ['status-critical', 'KRITIS'],
    warning: ['status-warning', 'PERINGATAN'],
    normal: ['status-normal', 'NORMAL']
  };

  const blockageColor = (v) => v > 70 ? '#fca5a5' : v > 40 ? '#fde68a' : '#86efac';

  tbody.innerHTML = data.map(s => {
    const [cls, label] = statusMap[s.status] || ['status-normal', 'NORMAL'];
    const isSelected = s.id === DW_STATE.selectedSensorId;
    return `
      <tr style="cursor:pointer;${isSelected ? 'background:rgba(0,229,255,0.08);border-left:3px solid var(--cyan)' : ''}" onclick="selectSensorNode('${s.id}')">
        <td style="color:var(--cyan);font-weight:700">${s.id}</td>
        <td style="color:var(--text-primary)">${s.location}</td>
        <td style="color:${s.level > 80 ? '#fca5a5' : s.level > 60 ? '#fde68a' : '#86efac'}">${s.level} cm</td>
        <td>${s.flow} m³/h</td>
        <td>
          <div style="display:flex;align-items:center;gap:8px">
            <div style="flex:1;height:4px;background:#1e3a5f;border-radius:99px;overflow:hidden;min-width:60px">
              <div style="width:${s.blockage}%;height:100%;background:${blockageColor(s.blockage)};border-radius:99px"></div>
            </div>
            <span style="color:${blockageColor(s.blockage)};min-width:32px">${s.blockage}%</span>
          </div>
        </td>
        <td><span class="status-badge ${cls}">${label}</span></td>
        <td style="color:var(--text-muted)">${s.time}</td>
      </tr>
    `;
  }).join('');
}

// ──────────────────────────────────────────────
//  IOT SENSOR NODE INTERACTION & TELEMETRY GAUGES
// ──────────────────────────────────────────────
function selectSensorNode(sensorId) {
  const sensor = SENSOR_DATA.find(s => s.id === sensorId);
  if (!sensor) return;

  DW_STATE.selectedSensorId = sensorId;

  // Update active sensor banner
  const nameEl = document.getElementById('active-sensor-name');
  if (nameEl) nameEl.textContent = `${sensor.id} · ${sensor.location}`;

  // Update Gauges in Section 4
  updateSensorDetailCards(sensor);

  // Highlight selected row in table
  renderTable(filteredData);
}

function updateSensorDetailCards(sensor) {
  const s = sensor || SENSOR_DATA.find(item => item.id === DW_STATE.selectedSensorId) || SENSOR_DATA[0];

  const valTemp = document.getElementById('val-temp');
  const valPh = document.getElementById('val-ph');
  const valLevel = document.getElementById('val-level');
  const valFlow = document.getElementById('val-flow');
  const valTurb = document.getElementById('val-turb');
  const valRain = document.getElementById('val-rain');

  const gaugeTemp = document.getElementById('gauge-temp');
  const gaugePh = document.getElementById('gauge-ph');
  const gaugeLevel = document.getElementById('gauge-level');
  const gaugeFlow = document.getElementById('gauge-flow');
  const gaugeTurb = document.getElementById('gauge-turb');
  const gaugeRain = document.getElementById('gauge-rain');

  if (valTemp && gaugeTemp) {
    valTemp.textContent = `${s.temp.toFixed(1)}°C`;
    gaugeTemp.style.width = `${Math.min(100, (s.temp / 40) * 100)}%`;
  }
  if (valPh && gaugePh) {
    valPh.textContent = s.ph.toFixed(1);
    gaugePh.style.width = `${Math.min(100, (s.ph / 10) * 100)}%`;
  }
  if (valLevel && gaugeLevel) {
    valLevel.textContent = `${s.level.toFixed(1)} cm`;
    gaugeLevel.style.width = `${Math.min(100, s.level)}%`;
    if (s.level > 80) valLevel.className = 'sd-value danger-text';
    else if (s.level > 60) valLevel.className = 'sd-value warning-text';
    else valLevel.className = 'sd-value ok-text';
  }
  if (valFlow && gaugeFlow) {
    valFlow.textContent = `${s.flow.toFixed(1)} m3/h`;
    gaugeFlow.style.width = `${Math.min(100, (s.flow / 8) * 100)}%`;
  }
  if (valTurb && gaugeTurb) {
    valTurb.textContent = `${Math.round(s.turb)} NTU`;
    gaugeTurb.style.width = `${Math.min(100, (s.turb / 250) * 100)}%`;
  }
  if (valRain && gaugeRain) {
    const curRain = DW_STATE.isStorm ? 85 : 32; // demo scenario only
    valRain.textContent = `${curRain} mm/h`;
    gaugeRain.style.width = `${Math.min(100, (curRain / 100) * 100)}%`;
  }
}

// ──────────────────────────────────────────────
//  REAL-TIME DYNAMIC SIMULATION LOOP
// ──────────────────────────────────────────────
function startRealtimeSimulation() {
  if (DW_STATE.simTimer) clearInterval(DW_STATE.simTimer);
  if (DW_STATE.simSpeed === 0) return; // Paused

  const intervalMs = Math.round(2000 / DW_STATE.simSpeed);

  DW_STATE.simTimer = setInterval(() => {
    // 1. Mutate sensor telemetries dynamically
    SENSOR_DATA.forEach(s => {
      let levelDelta = (Math.random() - 0.48) * 1.5;
      let flowDelta = (Math.random() - 0.5) * 0.25;
      let blockageDelta = (Math.random() - 0.48) * 1.2;

      // Reactions to active scenarios
      if (DW_STATE.isStorm) {
        levelDelta += 1.8;
        flowDelta += 0.4;
        blockageDelta += 0.8;
      }
      if (DW_STATE.autoPump) {
        levelDelta -= 2.2;
        flowDelta += 0.6;
      }

      s.level = Math.min(98, Math.max(8, s.level + levelDelta));
      s.flow = Math.max(0.2, Math.min(9.5, s.flow + flowDelta));
      s.blockage = Math.min(98, Math.max(4, s.blockage + blockageDelta));
      s.temp = Math.max(24, Math.min(33, s.temp + (Math.random() - 0.5) * 0.1));
      s.ph = Math.max(6.2, Math.min(8.2, s.ph + (Math.random() - 0.5) * 0.05));
      s.turb = Math.max(20, Math.min(240, s.turb + (DW_STATE.isStorm ? 6 : (Math.random() - 0.5) * 3)));

      s.level = parseFloat(s.level.toFixed(1));
      s.flow = parseFloat(s.flow.toFixed(1));
      s.blockage = Math.round(s.blockage);

      // Status classification
      if (s.blockage > 70 || s.level > 80) s.status = 'critical';
      else if (s.blockage > 40 || s.level > 60) s.status = 'warning';
      else s.status = 'normal';
    });

    // 2. Refresh Table & Detail Gauges
    renderTable(filteredData);
    updateSensorDetailCards();

    // 3. Push real-time chart tick
    pushChartRealtimeTick();

    // 4. Update Overview Dashboard Metric Cards
    updateOverviewCards();

    // 5. Randomly emit realistic real-time telemetry log
    if (Math.random() > 0.45) {
      emitRandomTelemetryLog();
    }
  }, intervalMs);
}

function updateOverviewCards() {
  const critCount = SENSOR_DATA.filter(s => s.status === 'critical').length;
  const ov1=document.getElementById('ov1');if(ov1)ov1.textContent=SENSOR_DATA.length;
  const ov2 = document.getElementById('ov2');
  if (ov2) ov2.textContent = critCount;

  const ov3 = document.getElementById('ov3');
  if (ov3) {
    const index = Math.round(SENSOR_DATA.reduce((sum,s)=>sum+s.level,0)/SENSOR_DATA.length);
    ov3.textContent = `${index}/100`;
  }

  const heroBlock = document.getElementById('hero-blockage-txt');
  if (heroBlock) {
    heroBlock.textContent = `Penyumbatan: ${SENSOR_DATA[0].blockage}%`;
  }
}

function emitRandomTelemetryLog(){const node=SENSOR_DATA[Math.floor(Math.random()*SENSOR_DATA.length)];addEventLog('DEMO','badge-iot',`Simulasi ${node.id}: level ${node.level} cm, status ${node.status}.`); }

// ──────────────────────────────────────────────
//  SIMULATION SPEED & INTERACTIVE SCENARIOS
// ──────────────────────────────────────────────
function setSimSpeed(speed) {
  DW_STATE.simSpeed = speed;

  ['speed-pause', 'speed-1x', 'speed-2x', 'speed-5x'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.classList.remove('active');
  });

  const activeId = speed === 0 ? 'speed-pause' : `speed-${speed}x`;
  const el = document.getElementById(activeId);
  if (el) el.classList.add('active');

  startRealtimeSimulation();

  if (speed === 0) {
    showToast('Simulasi Dijeda', 'Animasi data sintetik dihentikan sementara.', 'info');
    addEventLog('SYS', 'badge-iot', 'Operator menjeda simulasi telemetri.');
  } else {
    showToast(`Kecepatan Diatur: ${speed}x`, `Interval telemetri disesuaikan ke ${speed}x kecepatan demo.`, 'success');
    addEventLog('SYS', 'badge-iot', `Kecepatan simulasi diubah ke <strong>${speed}x</strong>.`);
  }
}

function triggerScenario(type) {
  if (type === 'storm') {
    DW_STATE.isStorm = !DW_STATE.isStorm;
    const btn = document.getElementById('btn-scenario-rain');

    if (DW_STATE.isStorm) {
      if (btn) btn.style.background = 'rgba(56, 189, 248, 0.25)';
      initRain();
      playAlertChime('critical');
      showToast('DEMO: skenario badai', 'Curah hujan melonjak ke 85 mm/jam. Permukaan air drainase naik pesat.', 'critical');
      addEventLog('CRIT', 'badge-crit', '⚠️ <strong>SKENARIO BADAI HUJAN DIMULAI</strong>: Curah hujan ekstrem 85 mm/jam aktif.', true);
    } else {
      if (btn) btn.style.background = '';
      initRain();
      showToast('Badai Hujan Mereda', 'Curah hujan kembali normal 32 mm/jam.', 'info');
      addEventLog('SYS', 'badge-iot', 'Skenario badai hujan dinonaktifkan.');
    }
    drawPredictionChart();
  } else if (type === 'clean') {
    // Clean drainage blockage
    SENSOR_DATA.forEach(s => {
      s.blockage = Math.max(5, Math.round(s.blockage * 0.25));
      s.level = Math.max(15, Math.round(s.level * 0.65));
      s.flow = Math.min(8.5, parseFloat((s.flow * 1.5).toFixed(1)));
      s.status = 'normal';
    });

    // Reset CAM-01 objects to clean state
    currentTrackedObjects = [
      { id: 105, class: 'debris', label: 'Aliran Lancar Pascabersih', baseConf: 0.965, color: '#22c55e', x: 0.40, y: 0.50, w: 0.18, h: 0.15, vx: 0.003, vy: 0.001, t: 0 }
    ];
    updateDetectionResultsList();

    playSuccessChime();
    showToast('Pembersihan Berhasil!', 'Skenario pembersihan mengubah angka sintetik; tidak ada tindakan fisik.', 'success');
    addEventLog('PUMP', 'badge-pump', '🚜 <strong>Pembersihan Selesai</strong>: Sumbatan drainase dinetralkan kembali normal.', true);
  }
}

function toggleAutoPump() {
  DW_STATE.autoPump = !DW_STATE.autoPump;
  const btn = document.getElementById('btn-scenario-pump');
  const btnText = document.getElementById('pump-btn-text');

  if (DW_STATE.autoPump) {
    if (btn) btn.classList.add('pump-active');
    if (btnText) btnText.textContent = 'Pompa Simulasi: AKTIF';
    playSuccessChime();
    showToast('Pompa Drainase Aktif', 'Pompa virtual mengubah simulasi; tidak mengendalikan pompa fisik.', 'success');
    addEventLog('PUMP', 'badge-pump', '🚰 <strong>Pompa Otomatis DIAKTIFKAN</strong>: Pengosongan debit air percepatan aktif.', true);
  } else {
    if (btn) btn.classList.remove('pump-active');
    if (btnText) btnText.textContent = 'Pompa Simulasi: SIAGA';
    showToast('Pompa Kembali Siaga', 'Pompa otomatis dimatikan ke mode siaga normal.', 'info');
    addEventLog('PUMP', 'badge-pump', 'Pompa otomatis kembali ke mode siaga.');
  }
}

// ──────────────────────────────────────────────
//  GIS MAP INTERACTIVE MODAL INSPECTOR
// ──────────────────────────────────────────────
function openMapSensorModal(sensorId) {
  const sensor = SENSOR_DATA.find(s => s.id === sensorId);
  if (!sensor) return;

  const modal = document.getElementById('mapModal');
  const idEl = document.getElementById('modal-sensor-id');
  const locEl = document.getElementById('modal-sensor-loc');
  const levelEl = document.getElementById('modal-stat-level');
  const blockEl = document.getElementById('modal-stat-blockage');
  const flowEl = document.getElementById('modal-stat-flow');
  const badgeEl = document.getElementById('modal-sensor-badge');

  if (idEl) idEl.textContent = sensor.id;
  if (locEl) locEl.textContent = `${sensor.location} (Sensor Node)`;
  if (levelEl) {
    levelEl.textContent = `${sensor.level} cm`;
    levelEl.style.color = sensor.level > 80 ? 'var(--red)' : sensor.level > 60 ? 'var(--yellow)' : '#22c55e';
  }
  if (blockEl) {
    blockEl.textContent = `${sensor.blockage}%`;
    blockEl.style.color = sensor.blockage > 70 ? 'var(--red)' : sensor.blockage > 40 ? 'var(--yellow)' : '#22c55e';
  }
  if (flowEl) flowEl.textContent = `${sensor.flow} m³/h`;
  if (badgeEl) {
    badgeEl.className = `status-badge ${sensor.status === 'critical' ? 'status-critical' : sensor.status === 'warning' ? 'status-warning' : 'status-normal'}`;
    badgeEl.textContent = sensor.status.toUpperCase();
  }

  if (modal) modal.classList.add('open');
  playTone(650, 'sine', 0.1, 0.05);
}

function closeMapModal() {
  const modal = document.getElementById('mapModal');
  if (modal) modal.classList.remove('open');
}

function jumpToCCTV() {
  closeMapModal();
  const detSection = document.getElementById('detection');
  if (detSection) detSection.scrollIntoView({ behavior: 'smooth' });
}

// ──────────────────────────────────────────────
//  PREDICTION & MAP LAYERS
// ──────────────────────────────────────────────
function setMapLayer(layer) {
  document.querySelectorAll('.map-btn').forEach(b => b.classList.remove('active'));
  if (window.event?.target) window.event.target.classList.add('active');

  const zoneA = document.querySelector('radialGradient#zoneA stop:first-child');
  const zoneB = document.querySelector('radialGradient#zoneB stop:first-child');
  if (zoneA && zoneB) {
    if (layer === 'risk') {
      zoneA.setAttribute('stop-opacity', '0.7');
      zoneB.setAttribute('stop-opacity', '0.6');
    } else if (layer === 'rain') {
      zoneA.setAttribute('stop-opacity', '0.9');
      zoneB.setAttribute('stop-opacity', '0.85');
    } else {
      zoneA.setAttribute('stop-opacity', '0.25');
      zoneB.setAttribute('stop-opacity', '0.2');
    }
  }
  addEventLog('GIS', 'badge-iot', `Lapisan visual peta spasial diubah ke mode <strong>${layer.toUpperCase()}</strong>.`);
}

// ──────────────────────────────────────────────
//  HAMBURGER MENU & SCROLL REVEAL
// ──────────────────────────────────────────────
function initScrollReveal() {
  const targets = document.querySelectorAll('.overview-card, .chart-card, .sensor-table-card, .feed-card, .detection-main, .model-info-panel, .iot-network-card, .sensor-detail-card, .prediction-main-card, .risk-card, .model-tech-card, .map-card, .map-stats-panel, .about-desc-card, .tech-stack-card, .impact-card, .section-header');

  targets.forEach(el => el.classList.add('reveal'));

  const obs = new IntersectionObserver((entries) => {
    entries.forEach((entry, i) => {
      if (entry.isIntersecting) {
        setTimeout(() => entry.target.classList.add('visible'), i * 60);
        obs.unobserve(entry.target);
      }
    });
  }, { threshold: 0.08 });

  targets.forEach(el => obs.observe(el));
}

function initBackToTop() {
  const btn = document.getElementById('backToTop');
  if (!btn) return;
  window.addEventListener('scroll', () => {
    btn.classList.toggle('visible', window.scrollY > 400);
  });
}

function initCounters() {
  const counters = document.querySelectorAll('[data-target]');
  const observer = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        animateCounter(entry.target);
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.5 });

  counters.forEach(el => {
    el.textContent = '0';
    observer.observe(el);
  });
}

function animateCounter(el) {
  const target = parseFloat(el.dataset.target);
  const isDecimal = target % 1 !== 0;
  const duration = 1600;
  const start = performance.now();

  function update(now) {
    const elapsed = now - start;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = target * eased;
    el.textContent = isDecimal ? current.toFixed(1) : Math.round(current);
    if (progress < 1) requestAnimationFrame(update);
  }
  requestAnimationFrame(update);
}

// Canvas roundRect polyfill
if (!CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function(x, y, w, h, r) {
    if (!r) r = 0;
    if (typeof r === 'number') r = [r, r, r, r];
    const [tl, tr, br, bl] = r;
    this.beginPath();
    this.moveTo(x + tl, y);
    this.lineTo(x + w - tr, y);
    this.quadraticCurveTo(x + w, y, x + w, y + tr);
    this.lineTo(x + w, y + h - br);
    this.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
    this.lineTo(x + bl, y + h);
    this.quadraticCurveTo(x, y + h, x, y + h - bl);
    this.lineTo(x, y + tl);
    this.quadraticCurveTo(x, y, x + tl, y);
    this.closePath();
    return this;
  };
}

document.addEventListener('DOMContentLoaded', () => {
  const hamburger = document.getElementById('hamburger');
  const navLinks = document.querySelector('.nav-links');
  if (hamburger && navLinks) {
    hamburger.addEventListener('click', () => {
      navLinks.style.display = navLinks.style.display === 'flex' ? 'none' : 'flex';
      navLinks.style.flexDirection = 'column';
      navLinks.style.position = 'absolute';
      navLinks.style.top = '68px';
      navLinks.style.left = '0';
      navLinks.style.right = '0';
      navLinks.style.background = 'rgba(6,13,26,0.98)';
      navLinks.style.padding = '16px 24px';
      navLinks.style.borderBottom = '1px solid #1e3a5f';
    });
  }
});

// ──────────────────────────────────────────────
/// Live data is handled separately by js/live-monitor.js.

window.addEventListener('pagehide',()=>{++cameraGeneration;stopLocalMedia();});
