const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const score1El = document.getElementById('score1');
const score2El = document.getElementById('score2');
const combo1El = document.getElementById('combo1');
const combo2El = document.getElementById('combo2');
const song = document.getElementById('song');
// Load selected song from menu (default to APT)
const DEFAULT_SONG = 'musicapt.mp3';
const SELECTED_SONG = (typeof localStorage !== 'undefined' && localStorage.getItem('selectedSong')) || DEFAULT_SONG;
// Ensure the audio element reflects the selected track (encode spaces safely)
try { song.src = encodeURI(SELECTED_SONG); } catch (_) {}
// Prevent multiple navigation after game ends
let handleNavOnce = false;

// Integration: allow query params to control players, song selection, autostart, and return
const params = new URLSearchParams(window.location.search);
const paramPlayers = params.get('players');
const paramSong = params.get('song');
const paramAuto = params.get('autostart');
const returnTarget = params.get('return') || 'menu.html';
const returnCheckpoint = parseInt(params.get('checkpoint') || '0', 10);

// Shared song list (aligns with menu)
const SONGS = [
  { label: 'APT', file: 'musicapt.mp3', level: 1 },
  { label: 'Bones', file: 'Imagine_Dragons_-_Bones_(mp3.pm).mp3', level: 2 },
  { label: 'Call Me Maybe', file: 'Call_Me_Maybe.mp3', level: 2 },
  { label: 'Shake It Off', file: 'Shake_It_Off.mp3', level: 3 },
  { label: 'Faded', file: 'Alan Walker - Faded.mp3', level: 3 },
  { label: 'Carmen Act 1 Prelude', file: 'Carmen.mp3', level: 4 }
];

// If asked for single player or song override, apply immediately
if (paramPlayers === '1') {
  try { localStorage.setItem('numPlayers', '1'); } catch (_) {}
}
if (paramSong === 'random') {
  const pick = SONGS[Math.floor(Math.random() * SONGS.length)].file;
  try { localStorage.setItem('selectedSong', pick); } catch (_) {}
  try { song.src = encodeURI(pick); } catch (_) {}
}

// Resilient audio: auto-resume on unexpected pauses and recover on errors
song.addEventListener('pause', () => {
    if (gameRunning && !gamePaused && !gameEnded) {
        // Unexpected pause (not user-initiated): try to resume
        song.play().catch(() => {});
    }
});
song.addEventListener('ended', () => {
    // Stop gameplay immediately when the track finishes
    gameEnded = true;
    gameRunning = false;
    try { song.pause(); } catch (_) {}
});
song.addEventListener('error', () => {
    // Attempt recovery from transient audio errors
    if (gameRunning && !gameEnded) {
        const t = song.currentTime || 0;
        try { song.load(); } catch (_) {}
        try { song.currentTime = t; } catch (_) {}
        song.play().catch(() => {});
    }
});
// Avoid duplicate src assignment and ensure proper URI encoding
const mode1Btn = document.getElementById('mode1');
const mode2Btn = document.getElementById('mode2');
// Mobile keys overlay
const mobileKeysEl = document.getElementById('mobileKeys');
const keyButtons = {
  d: document.getElementById('keyD'),
  f: document.getElementById('keyF'),
  j: document.getElementById('keyJ'),
  k: document.getElementById('keyK')
};

const noteRadius = 20;
const judgmentLineY = 500;
const DEFAULT_SESSION_LIMIT_MS = 60000; // default cap
const SESSION_LIMIT_MS = (
  typeof SELECTED_SONG === 'string' && SELECTED_SONG.includes('Alan Walker - Faded')
    ? 205000 // Faded: 3:25
    : (typeof SELECTED_SONG === 'string' && SELECTED_SONG.includes('Imagine_Dragons_-_Bones')
        ? 47000 // Imagine Dragons: 47s
        : (typeof SELECTED_SONG === 'string' && SELECTED_SONG.includes('Shake_It_Off')
            ? 54000 // Shake It Off: 54s
            : (typeof SELECTED_SONG === 'string' && SELECTED_SONG.includes('Call_Me_Maybe')
                ? 44500 // Call Me Maybe: 44.5s
                : (typeof SELECTED_SONG === 'string' && SELECTED_SONG.includes('Carmen')
                    ? 124000 // Carmen: 2:04
                    : DEFAULT_SESSION_LIMIT_MS))))
); // per-song session cap measured from music start

// End sessions by notes/cap for all songs (including Faded)
const END_BY_AUDIO_ONLY = false;

function createBeatmapNotes() {
    // Tempo grid with song-specific BPM and length.
    // For Faded: 0–10s at 185 BPM, then 180 BPM afterward.
    // Vary per-beat patterns with deterministic randomness for consistency.
    const notes = [];
    let startOffset = 500; // brief buffer before first beat
const isImagine = typeof SELECTED_SONG === 'string' && SELECTED_SONG.includes('Imagine_Dragons_-_Bones');
const isFaded = typeof SELECTED_SONG === 'string' && SELECTED_SONG.includes('Alan Walker - Faded');
const isCallMeMaybe = typeof SELECTED_SONG === 'string' && SELECTED_SONG.includes('Call_Me_Maybe');
const isShakeItOff = typeof SELECTED_SONG === 'string' && SELECTED_SONG.includes('Shake_It_Off');
const isCarmen = typeof SELECTED_SONG === 'string' && SELECTED_SONG.includes('Carmen');
    if (isImagine) startOffset = 0; // end exactly at 45s (no extra offset)
const durationMs = (
  isImagine ? 47000 :
  (isFaded ? 205000 :
    (isCallMeMaybe ? 44500 :
      (isShakeItOff ? 54000 :
        (isCarmen ? 124000 : 30000))))
); // Bones 47s, Faded 3:25, CMM 44.5s, SIO 54s, Carmen 2:04, APT 30s
    const lanes1 = [200, 300, 380];
    const lanes2 = [420, 520, 600];
    let i1 = 0;
    let i2 = 0;
    let activeHoldUntil = -Infinity; // suppress non-chord notes while a hold is active
    // Default long note length: 2 beats (computed per current beat)

    const nextLane = (player) => {
        if (player === 1) {
            const x = lanes1[i1 % lanes1.length];
            i1++;
            return x;
        } else {
            const x = lanes2[i2 % lanes2.length];
            i2++;
            return x;
        }
    };

    // Deterministic randomness based on beat index for reproducible patterns
    const rand01 = (seed) => {
        const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
        return x - Math.floor(x);
    };

    let lastWasHold = false;

    // Special generation for Faded with split BPM after 10s
    if (isFaded) {
        const earlyBpm = 185;
        const lateBpm = 180;
        const splitThresholdAbs = startOffset + 10000; // 10s after start
        let t = startOffset;
        let b = 0;
        while (t < startOffset + durationMs) {
            const bpmNow = (t < splitThresholdAbs) ? earlyBpm : lateBpm;
            const beat = Math.round(60000 / bpmNow);
            const holdDuration = 2 * beat;
            const beatInBar = b % 4;
            const isBarStart = (beatInBar === 0);
            const player = (b % 2 === 0) ? 1 : 2; // alternate players on downbeats
            const remaining = (startOffset + durationMs) - t;

            // While a hold is active, only allow chords
            if (t < activeHoldUntil) {
                if (isBarStart) {
                    const rChordWhileHold = rand01(b + 0.75);
                    if (rChordWhileHold < 0.5) {
                        notes.push({ time: t, player, x: nextLane(player), type: 'chord' });
                        lastWasHold = false;
                    }
                }
                b++;
                t += beat;
                continue;
            }

            // Final bar: end on a strong chord (no long hold)
            if (isBarStart && remaining <= 4 * beat) {
                notes.push({ time: t, player, x: nextLane(player), type: 'chord' });
                lastWasHold = false;
                break;
            }

            // Occasionally keep a chord accent at bar starts (~50% chance)
            if (isBarStart) {
                const rChord = rand01(b + 0.5);
                if (rChord < 0.5) {
                    notes.push({ time: t, player, x: nextLane(player), type: 'chord' });
                    lastWasHold = false;
                    b++;
                    t += beat;
                    continue; // chord acts as the event for this beat
                }
            }

            // Pick pattern for this beat
            const r = rand01(b);
            let pattern = 'single';
            if (!lastWasHold && r < 0.18) {
                pattern = 'hold';
            } else if (r < 0.5) {
                pattern = 'double';
            } else if (r < 0.82) {
                pattern = 'quad';
            }

            switch (pattern) {
                case 'hold': {
                    notes.push({ time: t, player, x: nextLane(player), type: 'hold', duration: holdDuration, endTime: t + holdDuration, holdActive: false });
                    activeHoldUntil = t + holdDuration;
                    lastWasHold = true;
                    break;
                }
                case 'double': {
                    notes.push({ time: t, player, x: nextLane(player), type: 'tap' });
                    notes.push({ time: t + Math.round(beat / 2), player, x: nextLane(player), type: 'tap' });
                    lastWasHold = false;
                    break;
                }
                case 'quad': {
                    notes.push({ time: t + Math.round(beat * 0.00), player, x: nextLane(player), type: 'tap' });
                    notes.push({ time: t + Math.round(beat * 0.25), player, x: nextLane(player), type: 'tap' });
                    notes.push({ time: t + Math.round(beat * 0.50), player, x: nextLane(player), type: 'tap' });
                    notes.push({ time: t + Math.round(beat * 0.75), player, x: nextLane(player), type: 'tap' });
                    lastWasHold = false;
                    break;
                }
                default: {
                    notes.push({ time: t, player, x: nextLane(player), type: 'tap' });
                    lastWasHold = false;
                    break;
                }
            }

            b++;
            t += beat;
        }

        // Ensure the last Player 1 note is a chord; if not, append a final chord near the end
        const p1NotesEnd = notes.filter(n => n.player === 1);
        const lastP1End = p1NotesEnd[p1NotesEnd.length - 1];
        if (!lastP1End || lastP1End.type !== 'chord') {
            const finalT = Math.max(startOffset + durationMs - Math.round(beat * 0.5), lastP1End ? lastP1End.time + Math.round(beat * 0.25) : startOffset + durationMs - Math.round(beat * 0.5));
            notes.push({ time: finalT, player: 1, x: nextLane(1), type: 'chord' });
        }
        return notes;
    }

    // Default generation for uniform BPM songs
const bpm = isImagine ? 114 : (isCallMeMaybe ? 240 : (isShakeItOff ? 160 : (isCarmen ? 260 : 150))); // 114 Imagine, 240 CMM, 160 SIO, 260 Carmen, 150 APT
    const beat = Math.round(60000 / bpm);
    const totalBeats = Math.floor(durationMs / beat);
    const holdDuration = 2 * beat; // default long note length (2 beats)
    for (let b = 0; b < totalBeats; b++) {
        const t = startOffset + b * beat;
        const beatInBar = b % 4;
        const isBarStart = (beatInBar === 0);
        const player = (b % 2 === 0) ? 1 : 2; // alternate players on downbeats

        // Final bar: avoid long holds; prefer chord accent at bar start
        if (isBarStart && b >= totalBeats - 4) {
            notes.push({ time: t, player, x: nextLane(player), type: 'chord' });
            lastWasHold = false;
            continue;
        }

        // While a hold is active, suppress non-chord patterns but allow chord accents
        if (t < activeHoldUntil) {
            if (isBarStart) {
                const rChordWhileHold = rand01(b + 0.42);
                const chordChanceWhileHold = isCarmen ? 0.85 : 0.5;
                if (rChordWhileHold < chordChanceWhileHold) {
                    notes.push({ time: t, player, x: nextLane(player), type: 'chord' });
                    lastWasHold = false;
                }
            }
            // Carmen: still inject extra off-beat chords during holds
            if (isCarmen) {
                const extraPhase = (b % 2 === 0) ? 0.33 : 0.66; // triplet-like feel
                notes.push({ time: t + Math.round(beat * extraPhase), player, x: nextLane(player), type: 'chord' });
                // Remove mid-beat (1/8) injection during holds for Carmen
            }
            continue;
        }

        // Carmen: chance to start a long hold at bar starts
        if (isBarStart && isCarmen && !lastWasHold) {
            const rHoldBar = rand01(b + 0.11);
            if (rHoldBar < 0.30) { // ~30% chance
                notes.push({ time: t, player, x: nextLane(player), type: 'hold', duration: holdDuration, endTime: t + holdDuration, holdActive: false });
                activeHoldUntil = t + holdDuration;
                lastWasHold = true;
                continue;
            }
        }

        // Chord accent at bar starts (Carmen/Shake It Off: heavier chords)
        if (isBarStart) {
            const rChord = rand01(b + 0.5);
            const chordChance = isCarmen ? 0.85 : (isShakeItOff ? 0.75 : 0.65);
            if (rChord < chordChance) {
                notes.push({ time: t, player, x: nextLane(player), type: 'chord' });
                lastWasHold = false;
                continue; // chord acts as the event for this beat
            }
            // otherwise fall through to pick a pattern
        }

        // Pick pattern for this beat (Carmen: faster and denser)
        let pattern = 'single';
        if (isCarmen) {
            const rC = rand01(b * 1.37);
            if (!lastWasHold && rC < 0.22) {
                pattern = 'hold'; // increase long note frequency
            } else if (rC < 0.58) {
                pattern = 'quad';
            } else if (rC < 0.90) {
                pattern = 'double';
            } else {
                pattern = 'single';
            }
        } else {
            const r = rand01(b);
            if (!lastWasHold && r < 0.15) {
                pattern = 'hold';
            } else if (r < 0.60) {
                pattern = 'double';
            } else if (r < 0.90) {
                pattern = 'quad';
            }
        }

        switch (pattern) {
            case 'hold': {
                notes.push({ time: t, player, x: nextLane(player), type: 'hold', duration: holdDuration, endTime: t + holdDuration, holdActive: false });
                activeHoldUntil = t + holdDuration;
                lastWasHold = true;
                break;
            }
                case 'double': {
                    // For Carmen, avoid 1/8 (mid-beat) placements; use a single chord
                    notes.push({ time: t, player, x: nextLane(player), type: (isCarmen || isShakeItOff) ? 'chord' : 'tap' });
                    if (!isCarmen) {
                        notes.push({ time: t + Math.round(beat / 2), player, x: nextLane(player), type: (isShakeItOff) ? 'chord' : 'tap' });
                    }
                    lastWasHold = false;
                    break;
                }
                case 'quad': {
                    notes.push({ time: t + Math.round(beat * 0.00), player, x: nextLane(player), type: (isCarmen || isShakeItOff) ? 'chord' : 'tap' });
                    notes.push({ time: t + Math.round(beat * 0.25), player, x: nextLane(player), type: (isCarmen || isShakeItOff) ? 'chord' : 'tap' });
                    if (!isCarmen) {
                        notes.push({ time: t + Math.round(beat * 0.50), player, x: nextLane(player), type: (isShakeItOff) ? 'chord' : 'tap' });
                    }
                    notes.push({ time: t + Math.round(beat * 0.75), player, x: nextLane(player), type: (isCarmen || isShakeItOff) ? 'chord' : 'tap' });
                    lastWasHold = false;
                    break;
                }
                default: {
                    notes.push({ time: t, player, x: nextLane(player), type: isCarmen ? 'chord' : 'tap' });
                    lastWasHold = false;
                    break;
                }
            }

            // Shake It Off: emphasize 1/8 feel by adding off-beat taps on single patterns
            if (isShakeItOff && !lastWasHold && pattern === 'single') {
                const r8 = rand01(b + 0.77);
                const offBeatChance = 0.8; // strong 1/8 presence
                if (r8 < offBeatChance) {
                    notes.push({ time: t + Math.round(beat / 2), player, x: nextLane(player), type: 'tap' });
                }
            }

            // Global density boost: add half-beat inserts on singles for other songs
            if (!isCarmen && !isShakeItOff && !lastWasHold && pattern === 'single') {
                const rHalf = rand01(b + 0.88);
                if (rHalf < 0.7) {
                    notes.push({ time: t + Math.round(beat / 2), player, x: nextLane(player), type: 'tap' });
                }
            }

            // Extra off-beat notes for Carmen to increase density (as chords)
            if (isCarmen && !lastWasHold) {
                const extraPhase = (b % 2 === 0) ? 0.33 : 0.66;
                notes.push({ time: t + Math.round(beat * extraPhase), player, x: nextLane(player), type: 'chord' });
                // Remove mid-beat (1/8) injection for Carmen
            }
    }

    // Ensure final note ends as a chord for Player 1 across all songs
    const p1FinalCheck = notes.filter(n => n.player === 1);
    const lastP1Note = p1FinalCheck[p1FinalCheck.length - 1];
    if (!lastP1Note || lastP1Note.type !== 'chord') {
        const finalT = Math.max(startOffset + durationMs - Math.round(beat * 0.5), lastP1Note ? lastP1Note.time + Math.round(beat * 0.25) : startOffset + durationMs - Math.round(beat * 0.5));
        notes.push({ time: finalT, player: 1, x: nextLane(1), type: 'chord' });
    }

    // Transform: remove original Player 2 notes and clone Player 1 notes to Player 2
    const p1Notes = notes.filter(n => n.player === 1);

    // Difficulty-based adjustment: convert some chords to taps for Hard/Nightmare
    const isHard = isShakeItOff || isFaded; // Level 3
    const isNightmare = isCarmen;           // Level 4
    let adjustedP1 = p1Notes;
    if ((isHard || isNightmare) && !isCarmen) {
        // Build hold windows to avoid converting chords during holds
        const holdWindows = p1Notes
            .filter(n => n.type === 'hold')
            .map(n => ({ start: n.time, end: n.endTime }));
        const withinHold = (ms) => holdWindows.some(w => ms >= w.start && ms < w.end);
        const convertChance = isHard ? 0.35 : 0.20; // convert this fraction of chords to taps
        const lastP1ChordTime = Math.max(
            -Infinity,
            ...p1Notes.filter(n => n.type === 'chord').map(n => n.time)
        );
        adjustedP1 = p1Notes.map(n => {
            if (n.type === 'chord' && !withinHold(n.time)) {
                // Do not convert the very last chord; ensure song ends with a chord
                if (n.time === lastP1ChordTime) return n;
                const r = rand01(n.time * 0.001 + 0.123);
                if (r < convertChance) {
                    return { ...n, type: 'tap' };
                }
            }
            return n;
        });
    }

    let cloneIdx2 = 0;
    const p2Clones = adjustedP1.map(n => {
        const x2 = lanes2[cloneIdx2 % lanes2.length];
        cloneIdx2++;
        if (n.type === 'hold') {
            return { time: n.time, player: 2, x: x2, type: 'hold', duration: n.duration, endTime: n.endTime, holdActive: false };
        }
        // tap or chord
        return { time: n.time, player: 2, x: x2, type: n.type };
    });
    return [...adjustedP1, ...p2Clones];
}

const beatmap = {
    song: 'musicapt.mp3',
    notes: createBeatmapNotes()
};
const lastNoteTime = Math.max(...beatmap.notes.map(n => (n.type === 'hold' ? n.endTime : n.time)));
// Phigros-style scoring params
const totalNotesP1 = beatmap.notes.filter(n => n.player === 1).length;
const totalNotesP2 = beatmap.notes.filter(n => n.player === 2).length;

const startButton = document.getElementById('startButton');
const stopButton = document.getElementById('stopButton');
const resumeButton = document.getElementById('resumeButton');

let score1 = 0; // running Phigros total score (accuracy + combo)
let score2 = 0; // running Phigros total score (accuracy + combo)
let notes = [];
let useInternalClock = false;
let startMs = 0;
let hits1 = 0;
let hits2 = 0;
let gameEnded = false;
let gamePaused = false;
let pausedElapsedMs = 0;
let keysDown = new Set();
let combo1 = 0;
let combo2 = 0;
let maxCombo1 = 0;
let maxCombo2 = 0;
// Judgment counters
let perfect1 = 0, good1 = 0, bad1 = 0, miss1 = 0;
let perfect2 = 0, good2 = 0, bad2 = 0, miss2 = 0;
let numPlayers = 1; // default to 1P; UI toggles this
// Helpers: compute current Phigros score and update displays
function computePhigrosScore(player) {
    const total = player === 1 ? totalNotesP1 : totalNotesP2;
    if (!total) return 0;
    const p = player === 1 ? perfect1 : perfect2;
    const g = player === 1 ? good1 : good2;
    const maxCombo = player === 1 ? maxCombo1 : maxCombo2;
    const accuracyScore = 900000 * ((p + g * 0.65) / total);
    const comboBonus = 100000 * (maxCombo / total);
    return Math.round(accuracyScore + comboBonus);
}

function updateScoreDisplays() {
    score1 = computePhigrosScore(1);
    score2 = computePhigrosScore(2);
    if (score1El) score1El.textContent = 'Player 1 Score: ' + score1;
    if (score2El) score2El.textContent = 'Player 2 Score: ' + score2;
}
let sessionLastNoteTime = lastNoteTime;
let gameRunning = false;
let rafId = null;
let countdownActive = false;
let countdownEndTime = 0;

function setNumPlayers(n) {
    numPlayers = n;
    if (mode1Btn && mode2Btn) {
        mode1Btn.classList.toggle('active', n === 1);
        mode2Btn.classList.toggle('active', n === 2);
    }
    const showP2 = n === 2;
    if (score2El) score2El.style.display = showP2 ? '' : 'none';
    if (combo2El) combo2El.style.display = showP2 ? '' : 'none';
    // Toggle mobile key visibility per player
    if (mobileKeysEl) {
      const show = true; // keep container visible when enabled
      mobileKeysEl.style.display = show ? '' : 'none';
      if (keyButtons.j) keyButtons.j.style.display = showP2 ? '' : 'none';
      if (keyButtons.k) keyButtons.k.style.display = showP2 ? '' : 'none';
    }
}

if (mode1Btn) mode1Btn.addEventListener('click', () => { setNumPlayers(1); localStorage.setItem('numPlayers','1'); });
if (mode2Btn) mode2Btn.addEventListener('click', () => { setNumPlayers(2); localStorage.setItem('numPlayers','2'); });
// Initialize UI based on saved preference
try {
    const saved = parseInt(localStorage.getItem('numPlayers') || '1', 10);
    numPlayers = saved === 2 ? 2 : 1;
} catch (_) {}
setNumPlayers(numPlayers);

// Enable mobile keys if touch-capable device
const touchCapable = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
if (mobileKeysEl) {
  mobileKeysEl.style.display = touchCapable ? '' : 'none';
}

function dispatchKeyEvent(type, key) {
  const ev = new KeyboardEvent(type, { key, bubbles: true, cancelable: true });
  document.dispatchEvent(ev);
}

function setupMobileKeys() {
  if (!mobileKeysEl) return;
  const bind = (btn, key) => {
    if (!btn) return;
    // Support multi-touch with pointer events
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      btn.setPointerCapture(e.pointerId);
      dispatchKeyEvent('keydown', key);
    });
    const release = (e) => {
      e.preventDefault();
      dispatchKeyEvent('keyup', key);
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
    // Touch fallback
    btn.addEventListener('touchstart', (e) => { e.preventDefault(); dispatchKeyEvent('keydown', key); }, { passive: false });
    btn.addEventListener('touchend',   (e) => { e.preventDefault(); dispatchKeyEvent('keyup', key); }, { passive: false });
  };
  bind(keyButtons.d, 'd');
  bind(keyButtons.f, 'f');
  bind(keyButtons.j, 'j');
  bind(keyButtons.k, 'k');
}

setupMobileKeys();

// Autostart rhythm game when requested via query param
if (paramAuto === '1') {
  // Slight delay to allow layout to settle before countdown overlay
  setTimeout(() => { startCountdown(); }, 200);
}

function incrementCombo(player) {
    if (player === 1) {
        combo1 += 1;
        maxCombo1 = Math.max(maxCombo1, combo1);
        if (combo1El) combo1El.textContent = 'Player 1 Combo: ' + combo1;
    } else {
        combo2 += 1;
        maxCombo2 = Math.max(maxCombo2, combo2);
        if (combo2El) combo2El.textContent = 'Player 2 Combo: ' + combo2;
    }
    updateScoreDisplays();
}

function resetCombo(player) {
    if (player === 1) {
        combo1 = 0;
        if (combo1El) combo1El.textContent = 'Player 1 Combo: 0';
    } else {
        combo2 = 0;
        if (combo2El) combo2El.textContent = 'Player 2 Combo: 0';
    }
    updateScoreDisplays();
}

function getCurrentTimeMs() {
    if (gamePaused) return pausedElapsedMs;
    return useInternalClock ? (performance.now() - startMs) : (song.currentTime * 1000);
}

function startGame() {
    // Reset state and start an internal clock for robust timing
    notes = beatmap.notes.slice();
    if (numPlayers === 1) {
        notes = notes.filter(n => n.player === 1);
    }
    const startNotes = notes.slice(); // snapshot for max score and end time
    startMs = performance.now();
    useInternalClock = true; // decouple gameplay timing from audio length
    // Reset judgment counters and running score
    perfect1 = good1 = bad1 = miss1 = 0;
    perfect2 = good2 = bad2 = miss2 = 0;
    updateScoreDisplays();
    hits1 = 0;
    hits2 = 0;
    gameEnded = false;
    gamePaused = false;
    pausedElapsedMs = 0;
    keysDown.clear();
    for (const n of notes) {
        if (n.type === 'hold') {
            n.holdActive = false;
        }
    }
    combo1 = 0; combo2 = 0; maxCombo1 = 0; maxCombo2 = 0;
    if (combo1El) combo1El.textContent = 'Player 1 Combo: 0';
    if (combo2El) combo2El.textContent = 'Player 2 Combo: 0';

    // Compute session last note time (for end condition)
    sessionLastNoteTime = Math.max(...startNotes.map(n => (n.type === 'hold' ? n.endTime : n.time)));

    song.loop = false; // play segment without looping
    // Start time depends on selected track
    if (SELECTED_SONG === 'musicapt.mp3') {
        song.currentTime = 32; // start at 0:32 to match requested segment
    } else {
        song.currentTime = 0; // start from beginning for other tracks
    }
    song.load();
    song.play().catch(error => {
        console.warn('Audio play failed, continuing silently:', error);
    });
    // Only start loop if not already running (e.g., starting after countdown)
    if (!gameRunning) {
        gameRunning = true;
        gameLoop();
    }
}

let particles = [];

function createParticles(x, y, color, opts = {}) {
    const count = opts.count ?? 50; // increased magnitude
    const speed = opts.speed ?? 7;
    const gravity = opts.gravity ?? 0;
    const minR = opts.minR ?? 2;
    const maxR = opts.maxR ?? 5;
    const decay = opts.decay ?? 0.02;
    for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const s = (Math.random() * speed);
        particles.push({
            x,
            y,
            color,
            vx: Math.cos(angle) * s,
            vy: Math.sin(angle) * s,
            alpha: 1,
            r: Math.random() * (maxR - minR) + minR,
            g: gravity,
            decay
        });
    }
}

function updateParticles() {
    for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        if (p.g) p.vy += p.g; // gravity for miss effects
        p.alpha -= (p.decay ?? 0.02);

        if (p.alpha <= 0) {
            particles.splice(i, 1);
        }
    }
}

function drawParticles() {
    for (const p of particles) {
        ctx.globalAlpha = Math.max(0, p.alpha);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r ?? 4, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.globalAlpha = 1;
}

function triggerMissEffect(x, player) {
    const color = '#ff5252';
    // Suppress miss text; keep visual particles only
    createParticles(x, judgmentLineY, color, { count: 35, speed: 5, gravity: 0.06, minR: 2, maxR: 4, decay: 0.03 });
}

// Top progress bar showing session or song progress
function drawProgressBar() {
    const pad = 10;
    const barH = 8;
    const x = pad;
    const y = pad;
    const w = canvas.width - pad * 2;
    let totalMs = 0;
    // If using audio end for progress and duration known, prefer audio duration
    if (END_BY_AUDIO_ONLY && song && song.duration) {
        totalMs = song.duration * 1000;
    } else {
        // Otherwise, progress relative to gameplay session timeline
        const endMs = (typeof sessionLastNoteTime === 'number' && sessionLastNoteTime > 0) ? sessionLastNoteTime : SESSION_LIMIT_MS;
        totalMs = Math.min(endMs, SESSION_LIMIT_MS);
    }
    const elapsed = Math.max(0, Math.min(getCurrentTimeMs(), totalMs));
    const pct = totalMs > 0 ? (elapsed / totalMs) : 0;

    // Background track
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(x, y, w, barH);
    // Filled portion with subtle gradient
    const fillW = Math.max(0, Math.min(w, w * pct));
    const grad = ctx.createLinearGradient(x, y, x + fillW, y);
    grad.addColorStop(0, '#0ff');
    grad.addColorStop(1, '#f0f');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, fillW, barH);
    ctx.restore();
}

// Animated text feedback for hit judgments
let feedbacks = [];
function createFeedback(text, x, y, color) {
    feedbacks.push({ text, x, y, color, alpha: 1, vy: -0.6 });
}

function updateFeedbacks() {
    for (let i = feedbacks.length - 1; i >= 0; i--) {
        const f = feedbacks[i];
        f.y += f.vy;
        f.alpha -= 0.02;
        if (f.alpha <= 0) feedbacks.splice(i, 1);
    }
}

function drawFeedbacks() {
    ctx.save();
    for (const f of feedbacks) {
        ctx.globalAlpha = Math.max(0, f.alpha);
        ctx.fillStyle = f.color;
        ctx.font = 'bold 28px sans-serif';
        ctx.textAlign = 'center';
        ctx.shadowColor = '#fff';
        ctx.shadowBlur = 12;
        ctx.fillText(f.text, f.x, f.y);
        ctx.shadowBlur = 0;
    }
    ctx.restore();
    ctx.globalAlpha = 1;
}

function gameLoop() {
    if (!gameRunning) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // If paused, draw overlay and skip updates
    if (gamePaused) {
        // Draw judgment line for context
        ctx.strokeStyle = '#fff';
        ctx.beginPath();
        ctx.moveTo(0, judgmentLineY);
        ctx.lineTo(canvas.width, judgmentLineY);
        ctx.stroke();

        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.font = 'bold 48px sans-serif';
        ctx.shadowColor = '#fff';
        ctx.shadowBlur = 10;
        ctx.fillText('Paused', canvas.width / 2, canvas.height / 2);
        ctx.restore();

        // Show progress bar even while paused
        drawProgressBar();
        requestAnimationFrame(gameLoop);
        return;
    }

    // Pre-game 3s countdown overlay
    if (countdownActive) {
        const now = performance.now();
        if (now >= countdownEndTime) {
            countdownActive = false;
            startGame();
        } else {
            // Draw judgment line for context
            ctx.strokeStyle = '#fff';
            ctx.beginPath();
            ctx.moveTo(0, judgmentLineY);
            ctx.lineTo(canvas.width, judgmentLineY);
            ctx.stroke();

            const remainingSec = Math.ceil((countdownEndTime - now) / 1000);
            ctx.save();
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'center';
            ctx.font = 'bold 96px sans-serif';
            ctx.shadowColor = '#fff';
            ctx.shadowBlur = 12;
            ctx.fillText(String(remainingSec), canvas.width / 2, canvas.height / 2);
            ctx.restore();
            rafId = requestAnimationFrame(gameLoop);
            return;
        }
    }

    // Draw judgment line
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(0, judgmentLineY);
    ctx.lineTo(canvas.width, judgmentLineY);
    ctx.stroke();

    // Draw progress bar at the top
    drawProgressBar();

    const currentTime = getCurrentTimeMs();
    const noteVisibilityTime = 2000; // Make notes visible for 2 seconds

    for (let i = notes.length - 1; i >= 0; i--) {
        const note = notes[i];
        const noteTime = note.time;
        const timeDelta = currentTime - noteTime;

        if (note.type === 'hold') {
            const endTime = note.endTime;
            const endDelta = currentTime - endTime;

            // If head passed without starting hold, it's a miss (even more lenient)
            if (!note.holdActive && timeDelta > 300) {
                triggerMissEffect(note.x, note.player);
                if (note.player === 1) miss1++; else miss2++;
                resetCombo(note.player);
                updateScoreDisplays();
                notes.splice(i, 1);
                continue;
            }

            // If hold is active and end passed, resolve
            if (note.holdActive && endDelta > 0) {
                const keyHeld = note.player === 1 ? keysDown.has('d') : keysDown.has('k');
                // In Phigros scoring, holds contribute via their head judgment only
                notes.splice(i, 1);
                continue;
            }

            // Draw head and tail when visible
            if (timeDelta >= -noteVisibilityTime) {
                const yHead = judgmentLineY * ((currentTime - (noteTime - noteVisibilityTime)) / noteVisibilityTime);
                const yEnd = judgmentLineY * ((currentTime - (endTime - noteVisibilityTime)) / noteVisibilityTime);
                const baseColor = note.player === 1 ? 'cyan' : 'magenta';

                // Tail
                ctx.save();
                ctx.fillStyle = note.player === 1 ? 'rgba(0,255,255,0.35)' : 'rgba(255,0,255,0.35)';
                const tailX = note.x - 6;
                const tailY = Math.min(yHead, yEnd);
                const tailH = Math.abs(yEnd - yHead);
                ctx.fillRect(tailX, tailY, 12, tailH);

                // Head (horizontal thin rectangle)
                ctx.translate(note.x, yHead);
                const rectW = noteRadius * 2.4;
                const rectH = Math.max(6, Math.round(noteRadius * 0.3));
                const grad = ctx.createLinearGradient(-rectW/2, 0, rectW/2, 0);
                if (note.player === 1) {
                    grad.addColorStop(0, '#4df');
                    grad.addColorStop(1, '#0ff');
                } else {
                    grad.addColorStop(0, '#f7a');
                    grad.addColorStop(1, '#f0f');
                }
                ctx.fillStyle = grad;
                ctx.shadowColor = note.holdActive ? '#fff' : '#888';
                ctx.shadowBlur = note.holdActive ? 16 : 6;
                ctx.fillRect(-rectW/2, -rectH/2, rectW, rectH);
                ctx.shadowBlur = 0;
                ctx.restore();
            }
            continue;
        }

        // TAP NOTES
        // If note is missed (passed the judgment line by more than the hit window)
        if (timeDelta > 300) {
            triggerMissEffect(note.x, note.player);
            if (note.player === 1) miss1++; else miss2++;
            resetCombo(note.player);
            updateScoreDisplays();
            notes.splice(i, 1);
            continue;
        }

        // If note should be visible on screen
        if (timeDelta >= -noteVisibilityTime) {
            const y = judgmentLineY * ((currentTime - (noteTime - noteVisibilityTime)) / noteVisibilityTime);
            const baseColor = note.player === 1 ? 'cyan' : 'magenta';

            // Draw thin horizontal rectangles (single) or twin rectangles for chords
            const drawRectNote = (dx) => {
                ctx.save();
                ctx.translate(note.x + dx, y);
                const rectW = noteRadius * 2.4;
                const rectH = Math.max(6, Math.round(noteRadius * 0.3));
                const grad = ctx.createLinearGradient(-rectW/2, 0, rectW/2, 0);
                if (note.player === 1) {
                    grad.addColorStop(0, '#4df');
                    grad.addColorStop(1, '#0ff');
                } else {
                    grad.addColorStop(0, '#f7a');
                    grad.addColorStop(1, '#f0f');
                }
                ctx.fillStyle = grad;
                ctx.shadowColor = '#fff';
                ctx.shadowBlur = 12;
                ctx.fillRect(-rectW/2, -rectH/2, rectW, rectH);
                ctx.shadowBlur = 0;
                ctx.restore();
            };

            if (note.type === 'chord') {
                drawRectNote(-16);
                drawRectNote(16);
            } else {
                drawRectNote(0);
            }
        }
    }

    updateParticles();
    drawParticles();
    updateFeedbacks();
    drawFeedbacks();

    // End condition
    const audioEnded = song.ended || (song.duration && song.currentTime >= song.duration);
    if (!gameEnded) {
        if (END_BY_AUDIO_ONLY) {
            // For Faded: only end when the audio ends
            if (audioEnded) {
                gameEnded = true;
                try { song.pause(); } catch (_) {}
            }
        } else {
            // Default behavior: end when notes finish or session cap reached
            if (getCurrentTimeMs() >= sessionLastNoteTime || notes.length === 0 || getCurrentTimeMs() >= SESSION_LIMIT_MS) {
                gameEnded = true;
                try { song.pause(); } catch (_) {}
            }
        }
    }

    if (gameEnded) {
        drawResultsOverlay();
        // One-time navigation back to return target based on grade threshold
        if (!handleNavOnce) {
            handleNavOnce = true;
            const PASS_SCORE_THRESHOLD = 700000;
            const grade1 = gradeFromPhigrosScore(score1, 1);
            const passed = (score1 >= PASS_SCORE_THRESHOLD);
            const res = passed ? 'pass' : 'fail';
            // Give the player a moment to see results
            setTimeout(() => {
                const target = returnTarget || 'menu.html';
                const qp = new URLSearchParams({ checkpoint: String(returnCheckpoint || 0), result: res });
                window.location.href = `${target}?${qp.toString()}`;
            }, 1800);
        }
    }

    if (gameRunning) {
        rafId = requestAnimationFrame(gameLoop);
    }
}

document.addEventListener('keydown', e => {
    if (countdownActive || gamePaused || e.repeat) return; // ignore inputs while paused or during countdown
    const currentTime = getCurrentTimeMs();
    if (e.key === 'd' || e.key === 'f' || e.key === 'j' || e.key === 'k') keysDown.add(e.key);
    
    // Early/Late penalty: if player presses far from the nearest note (±0.5s)
    const playerKey = (e.key === 'd' || e.key === 'f') ? 1 : (e.key === 'k' || e.key === 'j') ? 2 : null;
    if (numPlayers === 1 && playerKey === 2) return; // ignore P2 keys in 1P mode
    if (playerKey) {
        const candidates = notes.filter(n => n.player === playerKey);
        let nearest = null;
        let minAbs = Infinity;
        for (const n of candidates) {
            const d = n.time - currentTime;
            const ad = Math.abs(d);
            if (ad < minAbs) { minAbs = ad; nearest = n; }
        }
        const thresholdMs = 500; // ±0.5s
        if (nearest && minAbs >= thresholdMs) {
            if (nearest.time - currentTime > 0) {
                applyEarlyPenalty(playerKey, nearest.x);
            } else {
                applyLatePenalty(playerKey, nearest.x);
            }
            return; // apply penalty once per key press
        }
    }

    for (let i = notes.length - 1; i >= 0; i--) {
        const note = notes[i];
        const noteTime = note.time;
        const delta = Math.abs(currentTime - noteTime);

        const isChord = note.type === 'chord';
        const p1Hit = note.player === 1 && ( (isChord && keysDown.has('d') && keysDown.has('f')) || (!isChord && e.key === 'd') );
        const p2Hit = note.player === 2 && ( (isChord && keysDown.has('j') && keysDown.has('k')) || (!isChord && e.key === 'k') );
        if (p1Hit || p2Hit) {
            // Judgment windows (ms) — relaxed further
            let judgment = null;
            let points = 0;
            if (delta <= 80) { judgment = 'Perfect'; points = 150; }
            else if (delta <= 220) { judgment = 'Excellent'; points = 100; }
            // else miss (no points)

            if (judgment) {
                const color = note.player === 1 ? 'cyan' : 'magenta';
                createFeedback(judgment, note.x, judgmentLineY - 24, color);
                if (note.player === 1) {
                    if (judgment === 'Perfect') perfect1++; else good1++;
                    createParticles(note.x, judgmentLineY, 'cyan');
                } else {
                    if (judgment === 'Perfect') perfect2++; else good2++;
                    createParticles(note.x, judgmentLineY, 'magenta');
                }
                incrementCombo(note.player);
                if (note.type === 'hold') {
                    note.holdActive = true;
                    note.holdStartMs = currentTime;
                } else {
                    notes.splice(i, 1);
                }
                updateScoreDisplays();
            } else {
                // BAD should only register on late presses (after line pass), not early
                const BAD_WINDOW = 300; // must be <= auto-miss threshold
                const offset = currentTime - noteTime; // positive = late, negative = early
                if (offset > 0 && offset <= BAD_WINDOW) {
                    if (note.player === 1) bad1++; else bad2++;
                    resetCombo(note.player);
                    notes.splice(i, 1);
                    updateScoreDisplays();
                }
            }
        }
    }
});

document.addEventListener('keyup', e => {
    if (gamePaused) return;
    if (e.key !== 'd' && e.key !== 'f' && e.key !== 'j' && e.key !== 'k') return;
    keysDown.delete(e.key);
    const currentTime = getCurrentTimeMs();
    const player = (e.key === 'd' || e.key === 'f') ? 1 : 2;
    // Only primary keys ('d' for P1, 'k' for P2) end holds
    const isPrimaryForHold = (player === 1 && e.key === 'd') || (player === 2 && e.key === 'k');
    // Find an active hold for this player
    for (let i = 0; i < notes.length; i++) {
        const note = notes[i];
        if (note.type === 'hold' && isPrimaryForHold && note.player === player && note.holdActive) {
            if (currentTime < note.endTime - 80) {
                // Early release
                applyReleasePenalty(player, note.x);
                notes.splice(i, 1);
            } else {
                // Consider successful completion if released at/after end
                // No additional scoring on tail; head judgment already counted
                notes.splice(i, 1);
            }
            break;
        }
    }
});

function applyEarlyPenalty(player, x) {
    const penalty = 50;
    const color = '#ff5252';
    // Suppress penalty text
    resetCombo(player);
    if (player === 1) {
        score1 = Math.max(0, score1 - penalty);
        score1El.textContent = 'Player 1 Score: ' + score1;
    } else {
        score2 = Math.max(0, score2 - penalty);
        score2El.textContent = 'Player 2 Score: ' + score2;
    }
}

function applyLatePenalty(player, x) {
    const penalty = 50;
    const color = '#ff5252';
    // Suppress penalty text
    resetCombo(player);
    if (player === 1) {
        score1 = Math.max(0, score1 - penalty);
        score1El.textContent = 'Player 1 Score: ' + score1;
    } else {
        score2 = Math.max(0, score2 - penalty);
        score2El.textContent = 'Player 2 Score: ' + score2;
    }
}

function applyReleasePenalty(player, x) {
    const penalty = 50;
    const color = '#ff5252';
    // Suppress penalty text
    resetCombo(player);
    if (player === 1) {
        score1 = Math.max(0, score1 - penalty);
        score1El.textContent = 'Player 1 Score: ' + score1;
    } else {
        score2 = Math.max(0, score2 - penalty);
        score2El.textContent = 'Player 2 Score: ' + score2;
    }
}

function pauseGame() {
    if (gameEnded || gamePaused) return;
    gamePaused = true;
    pausedElapsedMs = performance.now() - startMs;
    try { song.pause(); } catch (_) {}
}

function resumeGame() {
    if (gameEnded || !gamePaused) return;
    gamePaused = false;
    // Shift startMs so elapsed time continues from the pause snapshot
    const now = performance.now();
    startMs = now - pausedElapsedMs;
    pausedElapsedMs = 0;
    song.play().catch(() => {});
}

stopButton.addEventListener('click', pauseGame);
resumeButton.addEventListener('click', resumeGame);

// Safety: if launched from obby and the player tries to navigate away mid-run,
// mark an abort flag so obby can treat it as a fail attempt on return.
if (params.get('return')) {
  window.addEventListener('beforeunload', (e) => {
    // Only set abort when game is running and not at results yet
    if (gameRunning && !gameEnded) {
      try {
        sessionStorage.setItem('rhythmAbortCheckpoint', String(returnCheckpoint || 0));
      } catch (_) {}
      // Do not block navigation with a prompt; just record the abort
    }
  });
}

// Start countdown before starting the game
function startCountdown() {
    if (gameRunning) return; // avoid starting while already running
    countdownActive = true;
    countdownEndTime = performance.now() + 3000; // 3 seconds
    gameEnded = false;
    gamePaused = false;
    // Kick off the loop to render countdown; startGame will run at the end
    gameRunning = true;
    gameLoop();
}

function gradeFromPhigrosScore(score, player) {
    const total = player === 1 ? totalNotesP1 : totalNotesP2;
    const maxCombo = player === 1 ? maxCombo1 : maxCombo2;
    const misses = player === 1 ? miss1 : miss2;
    const bads = player === 1 ? bad1 : bad2;
    const perfects = player === 1 ? perfect1 : perfect2;
    const fullCombo = total > 0 && maxCombo === total && misses === 0 && bads === 0;
    // ϕ requires perfect score and FC
    if (score === 1000000 && fullCombo && perfects === total) return 'ϕ';
    // V (Nu): score >= 960k OR Full Combo
    if (score >= 960000 || fullCombo) return 'V';
    if (score >= 920000) return 'S';
    if (score >= 880000) return 'A';
    if (score >= 820000) return 'B';
    if (score >= 700000) return 'C';
    return 'False';
}

function drawResultsOverlay() {
    updateScoreDisplays();
    const grade1 = gradeFromPhigrosScore(score1, 1);
    const grade2 = gradeFromPhigrosScore(score2, 2);
    let result = 'Results';
    if (numPlayers === 2) {
        result = 'Tie!';
        if (score1 > score2) result = 'Player 1 Wins!';
        else if (score2 > score1) result = 'Player 2 Wins!';
    }

    // Dim overlay
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Title
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 52px sans-serif';
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = 10;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 3;
    ctx.strokeText(result, canvas.width / 2, 90);
    ctx.fillText(result, canvas.width / 2, 90);
    ctx.shadowBlur = 0;

    // Helpers
    function roundRect(x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }
    function drawPanel(x, y, w, h, colorA, colorB) {
        const grad = ctx.createLinearGradient(x, y, x + w, y + h);
        grad.addColorStop(0, colorA);
        grad.addColorStop(1, colorB);
        ctx.fillStyle = grad;
        ctx.shadowColor = '#000';
        ctx.shadowBlur = 14;
        roundRect(x, y, w, h, 16);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(255,255,255,0.2)';
        roundRect(x, y, w, h, 16);
        ctx.stroke();
    }
    function drawSeparator(x, y, w) {
        ctx.strokeStyle = 'rgba(255,255,255,0.25)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + w, y);
        ctx.stroke();
    }

    // Layout
    const cardW = numPlayers === 2 ? 340 : 420;
    const cardH = 300;
    const spacing = 40;
    const startY = 140;
    const cx = canvas.width / 2;
    const leftX = cx - (numPlayers === 2 ? (cardW + spacing / 2) : cardW / 2);
    const rightX = cx + (numPlayers === 2 ? spacing / 2 : 0);

    // Player 1 panel
    drawPanel(leftX, startY, cardW, cardH, 'rgba(0,255,255,0.12)', 'rgba(0,255,255,0.04)');
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('Player 1', leftX + 16, startY + 32);
    drawSeparator(leftX + 16, startY + 40, cardW - 32);
    // Grade badge
    ctx.save();
    ctx.translate(leftX + cardW - 60, startY + 40);
    ctx.fillStyle = 'rgba(0,255,255,0.25)';
    ctx.beginPath();
    ctx.arc(0, 0, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0ff';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(grade1, 0, 12);
    ctx.restore();

    // Score and combo
    ctx.fillStyle = '#cfffff';
    ctx.font = 'bold 24px monospace';
    ctx.fillText(`Score: ${score1.toLocaleString()}`, leftX + 16, startY + 78);
    ctx.fillStyle = '#9ef';
    ctx.font = 'bold 18px monospace';
    ctx.fillText(`Max Combo: ${maxCombo1} / ${totalNotesP1}`, leftX + 16, startY + 102);
    drawSeparator(leftX + 16, startY + 114, cardW - 32);

    // Accuracy section
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('Accuracy', leftX + 16, startY + 140);
    ctx.fillStyle = '#aff';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(`Perfect: ${perfect1}`, leftX + 16, startY + 166);
    ctx.fillText(`Excellent: ${good1}`, leftX + 180, startY + 166);
    ctx.fillStyle = '#def';
    ctx.fillText(`Bad: ${bad1}`, leftX + 16, startY + 190);
    ctx.fillText(`Miss: ${miss1}`, leftX + 180, startY + 190);
    drawSeparator(leftX + 16, startY + 204, cardW - 32);

    // Notes and tips
    ctx.fillStyle = '#cfe';
    ctx.font = '14px sans-serif';
    ctx.fillText('Bad is late-only and breaks combo.', leftX + 16, startY + 232);

    if (numPlayers === 2) {
        // Player 2 panel
        drawPanel(rightX, startY, cardW, cardH, 'rgba(255,0,255,0.12)', 'rgba(255,0,255,0.04)');
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 22px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Player 2', rightX + 16, startY + 32);
        drawSeparator(rightX + 16, startY + 40, cardW - 32);
        // Grade badge
        ctx.save();
        ctx.translate(rightX + cardW - 60, startY + 40);
        ctx.fillStyle = 'rgba(255,0,255,0.25)';
        ctx.beginPath();
        ctx.arc(0, 0, 34, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f0f';
        ctx.font = 'bold 34px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(grade2, 0, 12);
        ctx.restore();

        // Score and combo
        ctx.fillStyle = '#ffd6ff';
        ctx.font = 'bold 24px monospace';
        ctx.fillText(`Score: ${score2.toLocaleString()}`, rightX + 16, startY + 78);
        ctx.fillStyle = '#f9a';
        ctx.font = 'bold 18px monospace';
        ctx.fillText(`Max Combo: ${maxCombo2} / ${totalNotesP2}`, rightX + 16, startY + 102);
        drawSeparator(rightX + 16, startY + 114, cardW - 32);

        // Accuracy section
        ctx.fillStyle = '#fff';
        ctx.font = 'bold 18px sans-serif';
        ctx.fillText('Accuracy', rightX + 16, startY + 140);
        ctx.fillStyle = '#faf';
        ctx.font = 'bold 16px sans-serif';
        ctx.fillText(`Perfect: ${perfect2}`, rightX + 16, startY + 166);
        ctx.fillText(`Excellent: ${good2}`, rightX + 180, startY + 166);
        ctx.fillStyle = '#fde';
        ctx.fillText(`Bad: ${bad2}`, rightX + 16, startY + 190);
        ctx.fillText(`Miss: ${miss2}`, rightX + 180, startY + 190);
        drawSeparator(rightX + 16, startY + 204, cardW - 32);

        ctx.fillStyle = '#fee';
        ctx.font = '14px sans-serif';
        ctx.fillText('Bad is late-only and breaks combo.', rightX + 16, startY + 232);
    }

    ctx.restore();
}

function quitGame() {
    // Stop the loop and reset session state
    gameRunning = false;
    if (rafId) {
        try { cancelAnimationFrame(rafId); } catch (_) {}
        rafId = null;
    }
    gamePaused = false;
    gameEnded = false;
    keysDown.clear();
    notes = [];
    particles = [];
    feedbacks = [];
    try { song.pause(); } catch (_) {}
    // Reset score displays
    score1 = 0; score2 = 0; combo1 = 0; combo2 = 0; maxCombo1 = 0; maxCombo2 = 0;
    if (score1El) score1El.textContent = 'Player 1 Score: 0';
    if (score2El) score2El.textContent = 'Player 2 Score: 0';
    if (combo1El) combo1El.textContent = 'Player 1 Combo: 0';
    if (combo2El) combo2El.textContent = 'Player 2 Combo: 0';
}

startButton.addEventListener('click', startCountdown);
// Static audio source only; dynamic URL/file loading removed per request
