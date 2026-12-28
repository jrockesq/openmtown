import { OpenWorldMode } from './modes/openWorldMode';
import { PAINT_SWATCHES } from './state/saveStore';
import { OpenWorldHudSnapshot } from './types';
import { CityMapData } from './world/mapTypes';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const viewport = $('viewport');
const titleScreen = $('title-screen');
const hud = $('hud');
const btnStart = $('btn-start') as HTMLButtonElement;

const dispatchKicker = $('dispatch-kicker');
const camBadge = $('cam-badge');
const gpBadge = $('gp-badge');
const jobListEl = $('job-list');
const activeJobBox = $('active-job-box');
const ajTitle = $('aj-title');
const ajDist = $('aj-dist');
const ajDest = $('aj-dest');
const ajMetricRow = $('aj-metric-row');
const ajMetricLabel = $('aj-metric-label');
const ajMetricVal = $('aj-metric-val');
const ajMetricFill = $('aj-metric-fill');
const ajPay = $('aj-pay');
const btnAbandon = $('btn-abandon') as HTMLButtonElement;

const storyPill = $('story-pill');
const storyArrow = $('story-arrow');
const storyTitle = $('story-title');
const storyBody = $('story-body');
const btnStoryToggle = $('btn-story-toggle') as HTMLButtonElement;
const storyObjText = $('story-obj-text');
const storyDist = $('story-dist');
const storyMetricRow = $('story-metric-row');
const storyMetricLabel = $('story-metric-label');
const storyMetricVal = $('story-metric-val');
const storyMetricFill = $('story-metric-fill');
const storyHint = $('story-hint');
const btnStoryTrack = $('btn-story-track') as HTMLButtonElement;
const btnStoryLaunch = $('btn-story-launch') as HTMLButtonElement;
const btnStoryAbandon = $('btn-story-abandon') as HTMLButtonElement;

const interactPrompt = $('interact-prompt') as HTMLButtonElement;
const interactText = $('interact-text');

const objZone = $('obj-zone');
const sigLeft = $('sig-left');
const sigRight = $('sig-right');

const policeBanner = $('police-banner');
const pbTitle = $('pb-title');
const pbFine = $('pb-fine');
const warrantFill = $('warrant-fill');

const statCash = $('stat-cash');
const masterBadge = $('master-badge');
const statJobs = $('stat-jobs');
const statRep = $('stat-rep');
const statTokens = $('stat-tokens');
const statCar = $('stat-car');
const btnModeBike = $('btn-mode-bike') as HTMLButtonElement;
const btnModeWalk = $('btn-mode-walk') as HTMLButtonElement;
const btnModeCar = $('btn-mode-car') as HTMLButtonElement;
const touchHbBtn = $('touch-hb') as HTMLButtonElement;
const btnTraffic = $('btn-traffic') as HTMLButtonElement;
const btnPolice = $('btn-police') as HTMLButtonElement;
const btnGarage = $('btn-garage') as HTMLButtonElement;
const btnGarageClose = $('btn-garage-close') as HTMLButtonElement;
const btnCam = $('btn-cam') as HTMLButtonElement;
const btnMute = $('btn-mute') as HTMLButtonElement;
const btnRespawn = $('btn-respawn') as HTMLButtonElement;
const btnResetStory = $('btn-reset-story') as HTMLButtonElement;

const garageDrawer = $('garage-drawer');
const garageCarsEl = $('garage-cars');
const paintSwatchesEl = $('paint-swatches');

const speedoCard = $('speedo-card');
const speedoArcGreen = document.getElementById('speedo-arc-green') as unknown as SVGPathElement;
const speedoArcAmber = document.getElementById('speedo-arc-amber') as unknown as SVGPathElement;
const speedoArcRed = document.getElementById('speedo-arc-red') as unknown as SVGPathElement;
const speedoNeedle = document.getElementById('speedo-needle') as unknown as SVGGElement;
const speedoVal = $('speedo-val');
const speedoGear = $('speedo-gear');
const speedoLimit = $('speedo-limit');

const minimapCanvas = $('minimap-canvas') as HTMLCanvasElement;
const minimapCtx = minimapCanvas.getContext('2d')!;
const toastEl = $('toast');

const SPEEDO_MAX = 60;
const SPEEDO_CX = 80;
const SPEEDO_CY = 84;
const SPEEDO_R = 64;

let lastLimitMph = -1;
let mapData: CityMapData | null = null;
let lastGarageKey = '';
let lastPaintKey = '';
let lastJobListKey = '';
let garageOpen = false;
let storyCollapsed = false;
let currentPhase: 'title' | 'roaming' = 'title';
let dialogueOpen = false;

function blurActive(e: Event): void {
  const el = e.currentTarget as HTMLElement | null;
  el?.blur?.();
}

function setGarageOpen(open: boolean): void {
  garageOpen = open;
  garageDrawer.classList.toggle('hidden', !open);
  btnGarage.classList.toggle('garage-open', open);
}

function describeSpeedoArc(startMph: number, endMph: number): string {
  const s = Math.max(0, Math.min(SPEEDO_MAX, startMph));
  const e = Math.max(s, Math.min(SPEEDO_MAX, endMph));
  const t1 = Math.PI * (1 - s / SPEEDO_MAX);
  const t2 = Math.PI * (1 - e / SPEEDO_MAX);
  const x1 = SPEEDO_CX + SPEEDO_R * Math.cos(t1);
  const y1 = SPEEDO_CY - SPEEDO_R * Math.sin(t1);
  const x2 = SPEEDO_CX + SPEEDO_R * Math.cos(t2);
  const y2 = SPEEDO_CY - SPEEDO_R * Math.sin(t2);
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${SPEEDO_R} ${SPEEDO_R} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function drawMinimapPin(
  wx: number,
  wz: number,
  color: string,
  radius: number,
  clampToRim: boolean,
  toMapX: (x: number) => number,
  toMapY: (z: number) => number,
  cx: number,
  cy: number,
): void {
  const dx = toMapX(wx) - cx;
  const dy = toMapY(wz) - cy;
  const dist = Math.hypot(dx, dy);
  const maxR = cx - 9;

  if (!clampToRim && dist > maxR) return;

  const pinX = dist > maxR ? cx + (dx / dist) * maxR : cx + dx;
  const pinY = dist > maxR ? cy + (dy / dist) * maxR : cy + dy;

  minimapCtx.fillStyle = color;
  minimapCtx.strokeStyle = '#0f172a';
  minimapCtx.lineWidth = 2;
  minimapCtx.beginPath();
  minimapCtx.arc(pinX, pinY, radius, 0, Math.PI * 2);
  minimapCtx.fill();
  minimapCtx.stroke();
}

function drawMinimap(s: OpenWorldHudSnapshot): void {
  if (!mapData) return;
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  const cx = w * 0.5;
  const cy = h * 0.5;
  const viewHalfSpan = 560;
  const scale = cx / viewHalfSpan;

  const toMapX = (wx: number) => cx + (wx - s.playerX) * scale;
  const toMapY = (wz: number) => cy + (wz - s.playerZ) * scale;

  minimapCtx.clearRect(0, 0, w, h);
  minimapCtx.fillStyle = '#19222b';
  minimapCtx.fillRect(0, 0, w, h);

  // North-up crosshair
  minimapCtx.strokeStyle = 'rgba(255,255,255,0.05)';
  minimapCtx.lineWidth = 1;
  minimapCtx.beginPath();
  minimapCtx.moveTo(cx, 0);
  minimapCtx.lineTo(cx, h);
  minimapCtx.moveTo(0, cy);
  minimapCtx.lineTo(w, cy);
  minimapCtx.stroke();

  // Montpelier roads
  for (const r of mapData.roads) {
    if (r.points.length < 2) continue;
    const isMajor = r.highway === 'trunk' || r.highway === 'primary' || r.highway === 'secondary';
    minimapCtx.strokeStyle =
      r.surface === 'gravel'
        ? 'rgba(170,152,120,0.45)'
        : isMajor
          ? 'rgba(226,232,240,0.82)'
          : 'rgba(148,163,184,0.45)';
    minimapCtx.lineWidth = isMajor ? 3.0 : 1.6;
    minimapCtx.beginPath();
    r.points.forEach(([px, pz], idx) => {
      const mx = toMapX(px);
      const my = toMapY(pz);
      if (idx === 0) minimapCtx.moveTo(mx, my);
      else minimapCtx.lineTo(mx, my);
    });
    minimapCtx.stroke();
  }

  // Union Pacific Railroad line
  minimapCtx.save();
  minimapCtx.strokeStyle = '#f59e0b';
  minimapCtx.lineWidth = 2.0;
  minimapCtx.setLineDash([5, 4]);
  for (const rr of mapData.railroads) {
    minimapCtx.beginPath();
    rr.points.forEach(([px, pz], idx) => {
      const mx = toMapX(px);
      const my = toMapY(pz);
      if (idx === 0) minimapCtx.moveTo(mx, my);
      else minimapCtx.lineTo(mx, my);
    });
    minimapCtx.stroke();
  }
  minimapCtx.restore();

  // Canyon Rd roundabout
  const rb = mapData.meta.roundabout;
  minimapCtx.strokeStyle = '#38bdf8';
  minimapCtx.lineWidth = 2;
  minimapCtx.beginPath();
  minimapCtx.arc(toMapX(rb.x), toMapY(rb.z), Math.max(4, rb.outerR * scale), 0, Math.PI * 2);
  minimapCtx.stroke();

  // Subtle gold dots for uncollected Valley Tokens
  for (const tok of s.uncollectedTokens) {
    const mx = toMapX(tok.x);
    const my = toMapY(tok.z);
    if (Math.hypot(mx - cx, my - cy) < cx - 6) {
      minimapCtx.fillStyle = '#fde047';
      minimapCtx.beginPath();
      minimapCtx.arc(mx, my, 2.7, 0, Math.PI * 2);
      minimapCtx.fill();
    }
  }

  // Chasing police cruisers
  const flashBlue = Math.floor(performance.now() / 160) % 2 === 0;
  for (const cop of s.chasingCops) {
    minimapCtx.fillStyle = flashBlue ? '#3b82f6' : '#ef4444';
    minimapCtx.beginPath();
    minimapCtx.arc(toMapX(cop.x), toMapY(cop.z), 4.5, 0, Math.PI * 2);
    minimapCtx.fill();
  }

  // Cyan side-job beacons (when no Story Mission active)
  if (s.activeJob) {
    drawMinimapPin(s.activeJob.dropoffX, s.activeJob.dropoffZ, '#2ef27d', 6.2, true, toMapX, toMapY, cx, cy);
  } else if (!s.storyTracker.active) {
    for (const o of s.availableJobs) {
      drawMinimapPin(
        o.pickupX,
        o.pickupZ,
        '#38bdf8',
        o.tracked ? 5.6 : 4.2,
        o.tracked,
        toMapX,
        toMapY,
        cx,
        cy,
      );
    }
  }

  // Gold Story Beacon (or active Story objective)
  if (s.storyBeaconPos) {
    drawMinimapPin(
      s.storyBeaconPos.x,
      s.storyBeaconPos.z,
      s.storyBeaconPos.color,
      6.4,
      s.storyTracker.active || s.storyTracker.tracked,
      toMapX,
      toMapY,
      cx,
      cy,
    );
  }

  // Player arrow
  const fx = Math.sin(s.playerHeading);
  const fz = Math.cos(s.playerHeading);
  const ang = Math.atan2(fz, fx);
  minimapCtx.save();
  minimapCtx.translate(cx, cy);
  minimapCtx.rotate(ang);
  minimapCtx.fillStyle = '#ff4d4d';
  minimapCtx.strokeStyle = '#ffffff';
  minimapCtx.lineWidth = 1.6;
  minimapCtx.beginPath();
  minimapCtx.moveTo(7.5, 0);
  minimapCtx.lineTo(-5.5, -4.8);
  minimapCtx.lineTo(-3.2, 0);
  minimapCtx.lineTo(-5.5, 4.8);
  minimapCtx.closePath();
  minimapCtx.fill();
  minimapCtx.stroke();
  minimapCtx.restore();

  minimapCtx.fillStyle = 'rgba(255,255,255,0.68)';
  minimapCtx.font = 'bold 10px ui-monospace, monospace';
  minimapCtx.textAlign = 'center';
  minimapCtx.fillText('N', cx, 11);
}

function renderGarageIfNeeded(s: OpenWorldHudSnapshot): void {
  const unlockedKey = s.garageCars.map((c) => (c.unlocked ? '1' : '0')).join('');
  const garageKey = `${s.cash}|${s.selectedCar}|${unlockedKey}`;
  if (garageKey !== lastGarageKey) {
    lastGarageKey = garageKey;
    garageCarsEl.innerHTML = '';
    for (const car of s.garageCars) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `car-row${car.equipped ? ' equipped' : ''}`;
      const canAfford = s.cash >= car.price;
      const badgeClass = car.equipped ? 'eq' : car.unlocked ? '' : canAfford ? 'price' : 'cant';
      const badgeText = car.equipped ? 'EQUIPPED' : car.unlocked ? 'DRIVE' : `$${car.price}`;
      btn.innerHTML = `
        <div>
          <div class="car-row-title">${car.name}</div>
          <div class="car-row-tag">${car.tagline}</div>
        </div>
        <span class="car-badge ${badgeClass}">${badgeText}</span>
      `;
      btn.addEventListener('click', (e) => {
        blurActive(e);
        game.selectOrUnlockCar(car.style);
      });
      garageCarsEl.appendChild(btn);
    }
  }

  if (s.paintColor !== lastPaintKey) {
    lastPaintKey = s.paintColor;
    paintSwatchesEl.innerHTML = '';
    for (const sw of PAINT_SWATCHES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `swatch-btn${sw.hex.toLowerCase() === s.paintColor.toLowerCase() ? ' active' : ''}`;
      b.style.background = sw.hex;
      b.title = sw.name;
      b.setAttribute('aria-label', sw.name);
      b.addEventListener('click', (e) => {
        blurActive(e);
        game.setPaintColor(sw.hex);
      });
      paintSwatchesEl.appendChild(b);
    }
  }
}

function renderJobList(s: OpenWorldHudSnapshot): void {
  const mult = s.masterHustler ? 1.5 : 1.0;
  const key = `${mult}|${s.availableJobs.map((o) => `${o.id}:${o.tracked ? 1 : 0}:${Math.round(o.distanceMeters / 10)}`).join(',')}`;
  if (key === lastJobListKey) return;
  lastJobListKey = key;
  jobListEl.innerHTML = '';
  for (const offer of s.availableJobs) {
    const row = document.createElement('div');
    row.className = `job-row${offer.tracked ? ' tracked' : ''}`;
    const payBase = Math.round(offer.basePay * mult);
    const payBonus = Math.round(offer.maxBonus * mult);
    row.innerHTML = `
      <span class="job-dot" style="background:#38bdf8; color:#38bdf8;"></span>
      <span class="job-info">
        <span class="job-title-line">
          <span>${offer.title}</span>
          ${offer.tracked ? '<span class="track-pill">TRACKED</span>' : `<span class="job-pay">$${payBase}+$${payBonus}</span>`}
        </span>
        <span class="job-sub-line">
          <span class="loc">${offer.pickupName}</span>
          <span>${offer.distanceMeters}m</span>
        </span>
      </span>
      <button class="job-quick-btn" type="button">Go</button>
    `;
    row.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('.job-quick-btn')) return;
      game.trackJob(offer.id);
    });
    const goBtn = row.querySelector('.job-quick-btn') as HTMLButtonElement;
    goBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      blurActive(e);
      game.startSideJob(offer.id);
    });
    jobListEl.appendChild(row);
  }
}

function renderStoryPill(s: OpenWorldHudSnapshot): void {
  const st = s.storyTracker;
  storyPill.classList.toggle('active-story', st.active);
  storyBody.classList.toggle('hidden', storyCollapsed);
  btnStoryToggle.textContent = storyCollapsed ? '+' : '−';

  if (st.active) {
    storyTitle.textContent = `ACT ${st.actNumber}: ${st.title} (${st.progressText})`;
    storyObjText.textContent = st.objectiveText;
    storyDist.textContent = `${st.distanceMeters}m`;
    storyHint.textContent = st.recommendedMode === 'any' ? 'ANY MODE' : `REC: ${st.recommendedMode.toUpperCase()}`;
    btnStoryTrack.classList.add('hidden');
    btnStoryLaunch.classList.add('hidden');
    btnStoryAbandon.classList.remove('hidden');
  } else if (st.nextMissionAvailable) {
    storyTitle.textContent = `NEXT: ACT ${st.actNumber} — ${st.title}`;
    storyObjText.textContent = st.objectiveText;
    storyDist.textContent = `${st.distanceMeters}m`;
    storyHint.textContent = st.recommendedMode === 'any' ? 'ANY MODE' : `REC: ${st.recommendedMode.toUpperCase()}`;
    btnStoryTrack.classList.remove('hidden');
    btnStoryTrack.textContent = st.tracked ? 'Tracking' : 'Track';
    btnStoryLaunch.classList.remove('hidden');
    btnStoryAbandon.classList.add('hidden');
  } else {
    storyTitle.textContent = '★ MASTER HUSTLER (5/5)';
    storyObjText.textContent = st.objectiveText;
    storyDist.textContent = '';
    storyHint.textContent = 'ALL CARS UNLOCKED';
    btnStoryTrack.classList.add('hidden');
    btnStoryLaunch.classList.add('hidden');
    btnStoryAbandon.classList.add('hidden');
  }

  // Relative compass arrow angle (up = straight ahead)
  if (st.active || st.nextMissionAvailable) {
    const worldAngle = Math.atan2(st.targetX - s.playerX, st.targetZ - s.playerZ);
    const relDeg = ((s.playerHeading - worldAngle) * 180) / Math.PI;
    storyArrow.style.transform = `rotate(${relDeg.toFixed(1)}deg)`;
    storyArrow.classList.remove('hidden');
  } else {
    storyArrow.classList.add('hidden');
  }

  if (st.active && st.metricLabel && typeof st.metricProgress === 'number') {
    storyMetricRow.className = `metric-row ${st.metricTone ?? ''}`;
    storyMetricLabel.textContent = st.metricLabel;
    storyMetricVal.textContent = st.metricValue ?? '';
    storyMetricFill.style.width = `${Math.round(st.metricProgress * 100)}%`;
  } else {
    storyMetricRow.className = 'metric-row hidden';
  }
}

function renderHud(s: OpenWorldHudSnapshot): void {
  currentPhase = s.phase;
  dialogueOpen = s.dialogueOpen;
  const isRoaming = s.phase === 'roaming';
  titleScreen.classList.toggle('hidden', s.phase !== 'title');
  hud.classList.toggle('hidden', !isRoaming);

  if (!isRoaming) {
    setGarageOpen(false);
    return;
  }

  dispatchKicker.firstChild!.textContent = s.activeJob ? 'ACTIVE JOB ' : 'SIDE JOBS ';
  gpBadge.classList.toggle('hidden', !s.gamepadConnected);
  camBadge.textContent = s.cameraMode === 'chase' ? 'CHASE (C)' : 'OVERHEAD (C)';
  objZone.textContent = s.zoneLabel;
  sigLeft.classList.toggle('lit', s.signalLeft && s.signalBlinkOn);
  sigRight.classList.toggle('lit', s.signalRight && s.signalBlinkOn);

  renderStoryPill(s);

  if (s.activeJob) {
    jobListEl.classList.add('hidden');
    activeJobBox.classList.remove('hidden');
    ajTitle.textContent = s.activeJob.title;
    ajDist.textContent = `${s.activeJob.distanceMeters}m`;
    ajDest.textContent = `GO TO: ${s.activeJob.dropoffName}`;
    ajMetricRow.className = `metric-row ${s.activeJob.metricTone}`;
    ajMetricLabel.textContent = s.activeJob.metricLabel;
    ajMetricVal.textContent = s.activeJob.metricValue;
    ajMetricFill.style.width = `${Math.round(s.activeJob.metricProgress * 100)}%`;
    ajPay.textContent = `Base $${s.activeJob.basePay}`;
  } else {
    jobListEl.classList.remove('hidden');
    activeJobBox.classList.add('hidden');
    renderJobList(s);
  }

  if (s.nearbyPrompt && !s.dialogueOpen) {
    interactPrompt.classList.remove('hidden');
    interactPrompt.classList.toggle('job-prompt', s.nearbyPrompt.kind === 'job');
    interactText.textContent = `Start: ${s.nearbyPrompt.title}`;
  } else {
    interactPrompt.classList.add('hidden');
  }

  if (s.warrantActive) {
    policeBanner.classList.remove('hidden');
    pbTitle.textContent = `🚨 ${s.pendingReason || 'POLICE PURSUIT'}`;
    pbFine.textContent = `Pending Fine: -$${s.pendingFine}`;
    warrantFill.style.width = `${Math.round(s.warrantProgress * 100)}%`;
  } else {
    policeBanner.classList.add('hidden');
  }

  statCash.textContent = `$${s.cash}`;
  masterBadge.classList.toggle('hidden', !s.masterHustler);
  statJobs.textContent = String(s.completedJobs);
  statRep.textContent = String(s.reputation);
  statTokens.textContent = `${s.tokensCollected}/${s.tokensTotal}`;
  statCar.textContent = s.activeRideLabel;

  btnModeBike.classList.toggle('active', s.traversalMode === 'bike');
  btnModeWalk.classList.toggle('active', s.traversalMode === 'walk');
  btnModeCar.classList.toggle('active', s.traversalMode === 'car');
  touchHbBtn.textContent = s.traversalMode === 'car' ? 'HB' : 'HOP';

  btnTraffic.textContent = s.trafficEnabled ? 'Traffic: ON' : 'Traffic: OFF';
  btnTraffic.classList.toggle('on', s.trafficEnabled);

  btnPolice.textContent = s.policeEnabled ? 'Police: ON' : 'Police: OFF';
  btnPolice.classList.toggle('police-on', s.policeEnabled);

  btnMute.textContent = s.muted ? '🔇 M' : '🔊 M';
  btnCam.textContent = s.cameraMode === 'chase' ? '🎥 C' : '🗺 C';

  renderGarageIfNeeded(s);

  if (s.speedLimitMph !== lastLimitMph) {
    lastLimitMph = s.speedLimitMph;
    speedoArcGreen.setAttribute('d', describeSpeedoArc(0, s.speedLimitMph));
    speedoArcAmber.setAttribute('d', describeSpeedoArc(s.speedLimitMph, s.speedLimitMph + 5));
    speedoArcRed.setAttribute('d', describeSpeedoArc(s.speedLimitMph + 5, SPEEDO_MAX));
    speedoLimit.textContent = `LIMIT ${s.speedLimitMph}`;
  }
  const needleDeg = Math.min(96, (s.speedMph / SPEEDO_MAX) * 180 - 90);
  speedoNeedle.style.transform = `rotate(${needleDeg.toFixed(1)}deg)`;
  speedoVal.textContent = String(Math.round(s.speedMph));
  speedoGear.textContent = s.gear;
  speedoGear.className = s.gear === 'D' ? 'gear-d' : s.gear === 'R' ? 'gear-r' : '';
  speedoCard.classList.toggle('speeding', s.speeding);

  toastEl.textContent = s.toastText;
  toastEl.className = `toast ${s.toastTone} ${s.toastVisible && !s.dialogueOpen ? 'show' : ''}`;

  drawMinimap(s);
}

btnStart.disabled = true;
btnStart.textContent = 'LOADING MONTPELIER...';

const game = new OpenWorldMode(viewport, renderHud, (loadedMap) => {
  mapData = loadedMap;
  btnStart.disabled = false;
  btnStart.textContent = 'CRUISE MONTPELIER';
});

btnStart.addEventListener('click', (e) => {
  blurActive(e);
  game.startFreeRoam();
});

btnModeBike.addEventListener('click', (e) => {
  blurActive(e);
  game.setTraversalMode('bike');
});

btnModeWalk.addEventListener('click', (e) => {
  blurActive(e);
  game.setTraversalMode('walk');
});

btnModeCar.addEventListener('click', (e) => {
  blurActive(e);
  game.setTraversalMode('car');
});

btnStoryToggle.addEventListener('click', (e) => {
  blurActive(e);
  storyCollapsed = !storyCollapsed;
});

btnStoryTrack.addEventListener('click', (e) => {
  blurActive(e);
  game.trackNextStory();
});

btnStoryLaunch.addEventListener('click', (e) => {
  blurActive(e);
  game.launchStoryMission();
});

btnStoryAbandon.addEventListener('click', (e) => {
  blurActive(e);
  game.abandonActiveActivity();
});

interactPrompt.addEventListener('click', (e) => {
  blurActive(e);
  game.interactNearby();
});

btnTraffic.addEventListener('click', (e) => {
  blurActive(e);
  game.toggleTraffic();
});

btnPolice.addEventListener('click', (e) => {
  blurActive(e);
  game.togglePolice();
});

btnGarage.addEventListener('click', (e) => {
  blurActive(e);
  setGarageOpen(!garageOpen);
});

btnGarageClose.addEventListener('click', (e) => {
  blurActive(e);
  setGarageOpen(false);
});

btnCam.addEventListener('click', (e) => {
  blurActive(e);
  game.toggleCamera();
});

btnMute.addEventListener('click', (e) => {
  blurActive(e);
  game.toggleMute();
});

btnRespawn.addEventListener('click', (e) => {
  blurActive(e);
  game.respawnAtTown();
});

btnResetStory.addEventListener('click', (e) => {
  blurActive(e);
  game.resetStoryOnly();
});

btnAbandon.addEventListener('click', (e) => {
  blurActive(e);
  game.abandonActiveActivity();
});

$('btn-sig-left').addEventListener('click', (e) => {
  blurActive(e);
  game.toggleLeftSignal();
});
$('btn-sig-right').addEventListener('click', (e) => {
  blurActive(e);
  game.toggleRightSignal();
});

window.addEventListener('keydown', (e) => {
  if (e.repeat || dialogueOpen) return;
  if (e.code === 'KeyG' && currentPhase === 'roaming') {
    setGarageOpen(!garageOpen);
  } else if (e.code === 'Escape' && garageOpen) {
    setGarageOpen(false);
  }
});

const bindHold = (
  id: string,
  control: 'throttle' | 'brake' | 'steerLeft' | 'steerRight' | 'handbrake',
) => {
  const el = $(id);
  const down = (e: PointerEvent) => {
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    el.classList.add('pressed');
    game.setTouchInput(control, true);
  };
  const up = (e: PointerEvent) => {
    e.preventDefault();
    el.classList.remove('pressed');
    game.setTouchInput(control, false);
  };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
};

bindHold('touch-left', 'steerLeft');
bindHold('touch-right', 'steerRight');
bindHold('touch-gas', 'throttle');
bindHold('touch-brake', 'brake');
bindHold('touch-hb', 'handbrake');
