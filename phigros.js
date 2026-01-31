// Phigros-style rhythm preview (mobile-first)
// - Rotating/moving judgment line with sinusoidal movement
// - Notes move vectorially toward line center over a 2s visibility window
// - Time-accurate hits using audio offset
// - Touch + click input

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const scoreText = document.getElementById('scoreText');
const comboText = document.getElementById('comboText');
const healthFill = document.getElementById('healthFill');
const song = document.getElementById('song');

const startButton = document.getElementById('startButton');
const stopButton = document.getElementById('stopButton');
const resumeButton = document.getElementById('resumeButton');

// Project settings
const VIEW_W = 1080;
const VIEW_H = 1920;
const PRE_SPAWN_MS = 2000; // notes visible 2s before hit time
const PERFECT_MS = 50; // ~0.05s
const GOOD_MS = 100; // ~0.1s
const MISS_AFTER_MS = 120; // auto-miss after line pass
const NOTE_RADIUS = 22;
const MAX_ONSCREEN_NOTES = 50;
let stopped = false; // stop loop when song ends

// Globals
let Global = {
  SongTime: 0,
  Score: 0,
  Combo: 0,
  Health: 100,
  SongProgress: 0
};

// Judgment line state and movement
const JudgmentLine = {
  x: VIEW_W / 2,
  y: VIEW_H / 2,
  angleRad: 0,
  length: Math.max(VIEW_W, VIEW_H) * 1.2
};

function lineStateAt(ms) {
  const t = ms / 1000; // seconds
  const x = VIEW_W / 2 + Math.sin(t * 2) * 200; // sin X
  const y = VIEW_H / 2 + Math.cos(t * 1.5) * 150; // cos Y
  const angleRad = (Math.PI / 2) * t; // ~90 deg/sec
  return { x, y, angleRad };
}

function updateLine() {
  const { x, y, angleRad } = lineStateAt(Global.SongTime);
  JudgmentLine.x = x;
  JudgmentLine.y = y;
  JudgmentLine.angleRad = angleRad;
}

function drawLine() {
  const half = JudgmentLine.length / 2;
  const dx = Math.cos(JudgmentLine.angleRad) * half;
  const dy = Math.sin(JudgmentLine.angleRad) * half;
  const x1 = JudgmentLine.x - dx;
  const y1 = JudgmentLine.y - dy;
  const x2 = JudgmentLine.x + dx;
  const y2 = JudgmentLine.y + dy;
  ctx.save();
  ctx.strokeStyle = '#9ae6ff';
  ctx.lineWidth = 6;
  ctx.shadowColor = '#5ad'
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.restore();
}

// Particles and feedback (simple)
const particles = [];
function createParticles(x, y, color, count = 36) {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const sp = 4 + Math.random() * 4;
    particles.push({ x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, a: 1, c: color });
  }
}
function updateParticles() {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.a -= 0.02;
    if (p.a <= 0) particles.splice(i, 1);
  }
}
function drawParticles() {
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.a);
    ctx.fillStyle = p.c;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

const feedbacks = [];
function feedback(text, x, y, color) {
  feedbacks.push({ t: text, x, y, a: 1, vy: -0.7, c: color });
}
function updateFeedbacks() {
  for (let i = feedbacks.length - 1; i >= 0; i--) {
    const f = feedbacks[i];
    f.y += f.vy;
    f.a -= 0.02;
    if (f.a <= 0) feedbacks.splice(i, 1);
  }
}
function drawFeedbacks() {
  ctx.save();
  for (const f of feedbacks) {
    ctx.globalAlpha = Math.max(0, f.a);
    ctx.fillStyle = f.c;
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px sans-serif';
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = 10;
    ctx.fillText(f.t, f.x, f.y);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

// Chart data (sample)
const ChartData = [
  { time: 2500, type: 'Tap', lane: 0 },
  { time: 5000, type: 'Hold', duration: 1500, lane: 1 },
  { time: 8200, type: 'Tap', lane: 2 },
  { time: 10500, type: 'Tap', lane: 3 },
  { time: 13000, type: 'Tap', lane: 1 }
];

// Lanes -> start positions on-screen edges
const laneStarts = [
  { x: VIEW_W * 0.15, y: VIEW_H * 0.10 }, // top-left
  { x: VIEW_W * 0.85, y: VIEW_H * 0.12 }, // top-right
  { x: VIEW_W * 0.10, y: VIEW_H * 0.80 }, // bottom-left
  { x: VIEW_W * 0.90, y: VIEW_H * 0.78 }  // bottom-right
];

// Spawned notes array
const Notes = [];

function spawnScheduledNotes() {
  // Pre-spawn notes within visibility window
  for (const c of ChartData) {
    if (Global.SongTime >= c.time - PRE_SPAWN_MS && !c._spawned) {
      c._spawned = true;
      if (Notes.length >= MAX_ONSCREEN_NOTES) continue;
      const lane = laneStarts[c.lane % laneStarts.length];
      const targetLine = lineStateAt(c.time);
      // Precompute target position as judgment line center at target time
      const target = { x: targetLine.x, y: targetLine.y };
      Notes.push({
        kind: c.type,
        time: c.time,
        duration: c.duration || 0,
        start: { x: lane.x, y: lane.y },
        target,
        pos: { x: lane.x, y: lane.y },
        hit: false,
        holdActive: false
      });
    }
  }
}

function updateNotes() {
  for (let i = Notes.length - 1; i >= 0; i--) {
    const n = Notes[i];
    const spawnTime = n.time - PRE_SPAWN_MS;
    if (Global.SongTime < spawnTime) continue; // not visible yet
    // Interpolate along vector from start -> target over PRE_SPAWN_MS
    const p = Math.min(1, (Global.SongTime - spawnTime) / PRE_SPAWN_MS);
    // Smooth easing
    const e = p < 0.5 ? 2 * p * p : -1 + (4 - 2 * p) * p; // easeInOutQuad
    n.pos.x = n.start.x + (n.target.x - n.start.x) * e;
    n.pos.y = n.start.y + (n.target.y - n.start.y) * e;

    // Auto miss if passed window and not hit
    if (!n.hit && Global.SongTime - n.time > MISS_AFTER_MS) {
      applyMiss(n);
      Notes.splice(i, 1);
    }
  }
}

function drawNotes() {
  for (const n of Notes) {
    const spawnTime = n.time - PRE_SPAWN_MS;
    if (Global.SongTime < spawnTime) continue;
    const color = n.kind === 'Hold' ? '#39f38d' : '#4db4ff';
    ctx.save();
    ctx.translate(n.pos.x, n.pos.y);
    // Draw thin horizontal rectangle instead of circle
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = n.kind === 'Hold' ? 14 : 10;
    ctx.fillStyle = color;
    const rectW = NOTE_RADIUS * 2.4;
    const rectH = Math.max(6, Math.round(NOTE_RADIUS * 0.3));
    ctx.fillRect(-rectW/2, -rectH/2, rectW, rectH);
    ctx.shadowBlur = 0;
    // If hold, draw tail towards target line
    if (n.kind === 'Hold') {
      const len = Math.max(60, n.duration * 0.15);
      ctx.fillStyle = 'rgba(57,243,141,0.28)';
      ctx.fillRect(-6, 0, 12, len);
    }
    ctx.restore();
  }
}

function distanceToLineCenter(x, y) {
  const dx = x - JudgmentLine.x;
  const dy = y - JudgmentLine.y;
  return Math.sqrt(dx * dx + dy * dy);
}

function judgeTap(x, y) {
  // Find nearest upcoming note in time
  let best = null;
  let bestAbs = Infinity;
  for (const n of Notes) {
    if (n.hit) continue;
    const dt = Global.SongTime - n.time; // positive if after target
    const adt = Math.abs(dt);
    if (adt < bestAbs) { bestAbs = adt; best = n; }
  }
  if (!best) return;
  const dist = distanceToLineCenter(best.pos.x, best.pos.y);
  if (dist > 24) return; // must be near judgment line
  if (bestAbs <= PERFECT_MS) {
    applyHit(best, 'Perfect', 100);
  } else if (bestAbs <= GOOD_MS) {
    applyHit(best, 'Good', 50);
  } else {
    // too far in time, treat miss
    applyMiss(best);
  }
}

function applyHit(n, label, pts) {
  n.hit = true;
  Global.Score += pts;
  Global.Combo += 1;
  scoreText.textContent = `Score: ${Global.Score}`;
  comboText.textContent = `${Global.Combo} COMBO`;
  const c = label === 'Perfect' ? '#2ee1ff' : '#7df';
  feedback(label + ` +${pts}` , n.pos.x, n.pos.y - 28, c);
  createParticles(n.pos.x, n.pos.y, c);
  // Remove the note
  const idx = Notes.indexOf(n);
  if (idx !== -1) Notes.splice(idx, 1);
}

function applyMiss(n) {
  Global.Combo = 0;
  Global.Health = Math.max(0, Global.Health - 10);
  comboText.textContent = `${Global.Combo} COMBO`;
  healthFill.style.width = `${Global.Health}%`;
  feedback('Miss', n.pos.x, n.pos.y - 28, '#ff5252');
}

// Time management
let startMs = 0;
let paused = false;
let pausedElapsed = 0;

function getSongTimeMs() {
  if (paused) return pausedElapsed;
  return song.currentTime * 1000;
}

function startGame() {
  // Reset
  Global.Score = 0;
  Global.Combo = 0;
  Global.Health = 100;
  scoreText.textContent = 'Score: 0';
  comboText.textContent = '0 COMBO';
  healthFill.style.width = '100%';
  feedbacks.length = 0;
  particles.length = 0;
  Notes.length = 0;
  for (const c of ChartData) c._spawned = false;

  song.loop = false;
  song.currentTime = 0;
  song.play().catch(() => {});
  startMs = performance.now();
  paused = false;
  pausedElapsed = 0;
  requestAnimationFrame(loop);
}

function pauseGame() {
  if (paused) return;
  paused = true;
  pausedElapsed = song.currentTime * 1000;
  try { song.pause(); } catch {}
}

function resumeGame() {
  if (!paused) return;
  paused = false;
  song.play().catch(() => {});
}

// Input: touch and click
function onTap(evt) {
  // Map client coords to canvas coords (no scaling applied here as canvas is fixed size)
  // In case of CSS scaling, compute bounding rect ratio
  const rect = canvas.getBoundingClientRect();
  const cx = (evt.clientX - rect.left) * (canvas.width / rect.width);
  const cy = (evt.clientY - rect.top) * (canvas.height / rect.height);
  judgeTap(cx, cy);
}

canvas.addEventListener('click', onTap);
canvas.addEventListener('touchstart', (e) => {
  const t = e.changedTouches[0];
  onTap({ clientX: t.clientX, clientY: t.clientY });
}, { passive: true });

document.addEventListener('keydown', (e) => {
  if (e.key === ' ') judgeTap(JudgmentLine.x, JudgmentLine.y);
});

stopButton.addEventListener('click', pauseGame);
resumeButton.addEventListener('click', resumeGame);
startButton.addEventListener('click', startGame);
// Stop immediately when the song ends
song.addEventListener('ended', () => {
  stopped = true;
  try { song.pause(); } catch {}
});

// Main loop
function loop() {
  if (stopped) return;
  ctx.clearRect(0, 0, VIEW_W, VIEW_H);
  Global.SongTime = getSongTimeMs();
  Global.SongProgress = song.duration ? Global.SongTime / (song.duration * 1000) : 0;

  updateLine();
  drawLine();
  spawnScheduledNotes();
  updateNotes();
  drawNotes();
  updateParticles();
  drawParticles();
  updateFeedbacks();
  drawFeedbacks();

  if (!stopped) requestAnimationFrame(loop);
}

// Auto-start if user has interacted previously
// No auto start to respect autoplay policies