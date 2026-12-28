import * as THREE from 'three';
import { StoryTrackerHud, SurfaceType } from '../../types';
import { DialogueRequest } from '../../ui/dialogueOverlay';
import { hasMasterHustler, OpenMtownSave } from '../../state/saveStore';
import { STORY_MISSIONS, StoryMissionDef, StoryWaypoint } from './storyMissions';

export interface StoryCompletionPayload {
  mission: StoryMissionDef;
  basePay: number;
  bonusPay: number;
  totalPay: number;
  repGain: number;
  unlockAllCars: boolean;
  bonusLabel: string;
}

export interface StoryCallbacks {
  openDialogue(req: DialogueRequest): void;
  onTriggerHeat(reason: string): void;
  onClearHeat(): void;
  onScheduleTrain(leadSec: number): void;
  onClearTrain(): void;
  onCheckpointSound(): void;
  onToast(text: string, tone: 'info' | 'good' | 'warn' | 'bad', duration?: number): void;
  onMissionComplete(payload: StoryCompletionPayload): void;
}

export interface StoryUpdateContext {
  dt: number;
  playerX: number;
  playerZ: number;
  surface: SurfaceType;
  paused: boolean;
}

interface StrayCowMarker {
  waypoint: StoryWaypoint;
  group: THREE.Group;
  ring: THREE.Mesh;
  corralled: boolean;
}

function makeObjectiveBeacon(hex: number, radius = 5.2): {
  group: THREE.Group;
  pillarMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
} {
  const group = new THREE.Group();
  const pillarMat = new THREE.MeshBasicMaterial({
    color: hex,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pillar = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.78, radius * 0.94, 115, 18, 1, true),
    pillarMat,
  );
  pillar.position.y = 57.5;
  group.add(pillar);

  const ringMat = new THREE.MeshBasicMaterial({
    color: hex,
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
  });
  const ringMesh = new THREE.Mesh(new THREE.RingGeometry(radius, radius + 2.4, 30), ringMat);
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.18;
  group.add(ringMesh);
  group.visible = false;
  return { group, pillarMat, ringMesh, ringMat };
}

function makeStrayCowMesh(): THREE.Group {
  const g = new THREE.Group();
  const coatMat = new THREE.MeshStandardMaterial({ color: 0xf4efe4, roughness: 0.88 });
  const spotMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1d, roughness: 0.9 });
  const hornMat = new THREE.MeshStandardMaterial({ color: 0xe3d6b8, roughness: 0.7 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.95, 2.2), coatMat);
  body.position.y = 1.1;
  body.castShadow = true;
  const spot = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.55, 0.8), spotMat);
  spot.position.set(0, 1.2, 0.1);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.62, 0.72), coatMat);
  head.position.set(0, 1.42, 1.32);
  head.castShadow = true;
  g.add(body, spot, head);

  for (const hx of [-0.35, 0.35]) {
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.34, 6), hornMat);
    horn.position.set(hx, 1.78, 1.3);
    horn.rotation.z = hx > 0 ? -0.6 : 0.6;
    g.add(horn);
  }
  for (const [lx, lz] of [[-0.35, 0.7], [0.35, 0.7], [-0.35, -0.7], [0.35, -0.7]]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.78, 0.22), coatMat);
    leg.position.set(lx, 0.39, lz);
    g.add(leg);
  }
  return g;
}

export class StoryManager {
  private readonly scene: THREE.Scene;
  private readonly objectiveBeacon: ReturnType<typeof makeObjectiveBeacon>;
  private readonly strayMarkers: StrayCowMarker[] = [];
  private readonly storyCompass = new THREE.Group();
  private readonly storyCompassMat: THREE.MeshStandardMaterial;

  private activeMission: StoryMissionDef | null = null;
  private callbacks: StoryCallbacks | null = null;
  private stepIndex = 0;
  private waitingForDialogue = false;
  private pulseTime = 0;

  // Per-mission dynamic state
  private choiceId: string | null = null;
  private timerLeft = 0;
  private timerTotal = 0;
  private bumps = 0;
  private bumpCooldown = 0;
  private grassTime = 0;
  private trainScheduled = false;
  private heatTriggered = false;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.objectiveBeacon = makeObjectiveBeacon(0xffd836, 5.2);
    scene.add(this.objectiveBeacon.group);

    this.storyCompassMat = new THREE.MeshStandardMaterial({
      color: 0xffd836,
      emissive: 0xffb703,
      emissiveIntensity: 0.9,
      roughness: 0.22,
    });
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.2, 1.25), this.storyCompassMat);
    shaft.position.set(0, 0, -0.32);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.88, 1.25, 4), this.storyCompassMat);
    tip.rotation.x = Math.PI / 2;
    tip.rotation.y = Math.PI / 4;
    tip.scale.set(1, 1, 0.45);
    tip.position.set(0, 0, 0.8);
    this.storyCompass.add(shaft, tip);
    this.storyCompass.visible = false;
    scene.add(this.storyCompass);
  }

  public updateCompassArrow(
    px: number,
    pz: number,
    heading: number,
    targetX: number,
    targetZ: number,
    hex: number,
    visible: boolean,
  ): void {
    if (!visible) {
      this.storyCompass.visible = false;
      return;
    }
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    this.storyCompass.visible = true;
    this.storyCompass.position.set(
      px + fx * 1.35,
      3.5 + Math.sin(this.pulseTime * 3.6) * 0.2,
      pz + fz * 1.35,
    );
    this.storyCompass.rotation.y = Math.atan2(targetX - px, targetZ - pz);
    this.storyCompassMat.color.setHex(hex);
    this.storyCompassMat.emissive.setHex(hex);
  }

  public isActive(): boolean {
    return this.activeMission !== null;
  }

  public getNextMission(storyIndex: number): StoryMissionDef | null {
    if (storyIndex < 0 || storyIndex >= STORY_MISSIONS.length) return null;
    return STORY_MISSIONS[storyIndex];
  }

  public startMission(mission: StoryMissionDef, callbacks: StoryCallbacks): void {
    this.clearVisuals();
    this.activeMission = mission;
    this.callbacks = callbacks;
    this.stepIndex = 0;
    this.choiceId = null;
    this.timerLeft = 0;
    this.timerTotal = 0;
    this.bumps = 0;
    this.bumpCooldown = 0;
    this.grassTime = 0;
    this.trainScheduled = false;
    this.heatTriggered = false;
    this.waitingForDialogue = true;

    callbacks.openDialogue({
      lines: mission.intro.map((l) => ({ ...l, choices: l.choices ? [{ ...l.choices[0] }, { ...l.choices[1] }] : undefined })),
      onChoice: (id) => {
        this.choiceId = id;
        if (mission.id === 'depot_finale' && id === 'all_out') {
          this.heatTriggered = true;
          callbacks.onTriggerHeat('FINALE PURSUIT');
        }
      },
      onComplete: () => {
        this.waitingForDialogue = false;
        if (mission.id === 'range_ruckus') {
          this.spawnStrayCows(mission.waypoints);
          this.timerTotal = mission.bonusTimeSec ?? 95;
          this.timerLeft = this.timerTotal;
        }
        callbacks.onToast(
          `ACT ${mission.actNumber}: ${mission.title} — ${this.getCurrentObjectiveText()}`,
          'info',
          4.0,
        );
      },
    });
  }

  public abandon(): boolean {
    if (!this.activeMission) return false;
    if (this.heatTriggered) this.callbacks?.onClearHeat();
    if (this.trainScheduled) this.callbacks?.onClearTrain();
    this.clearVisuals();
    this.activeMission = null;
    this.callbacks = null;
    this.waitingForDialogue = false;
    return true;
  }

  public notifyBump(): void {
    if (!this.activeMission || this.waitingForDialogue) return;
    if (this.activeMission.id === 'rail_crossing' && this.stepIndex >= 1 && this.bumpCooldown <= 0) {
      this.bumps += 1;
      this.bumpCooldown = 0.9;
      this.callbacks?.onToast(`Fragile bump! Bonus reduced (-$60)`, 'warn', 2.0);
    }
  }

  public notifyBellOrHorn(px: number, pz: number): number {
    if (!this.activeMission || this.activeMission.id !== 'range_ruckus' || this.waitingForDialogue) {
      return 0;
    }
    let count = 0;
    for (const marker of this.strayMarkers) {
      if (marker.corralled) continue;
      if (Math.hypot(px - marker.waypoint.x, pz - marker.waypoint.z) <= 26) {
        marker.corralled = true;
        marker.group.visible = false;
        marker.ring.visible = false;
        count += 1;
      }
    }
    if (count > 0) {
      this.callbacks?.onCheckpointSound();
      const left = this.strayMarkers.filter((m) => !m.corralled).length;
      this.callbacks?.onToast(
        left > 0 ? `Corralled ${count} stray! ${left} remaining.` : 'All 4 cattle corralled!',
        'good',
        2.5,
      );
      if (left === 0) {
        this.finishMission();
      }
    }
    return count;
  }

  private spawnStrayCows(waypoints: StoryWaypoint[]): void {
    this.clearStrayCows();
    for (const wp of waypoints) {
      const group = makeStrayCowMesh();
      group.position.set(wp.x, 0, wp.z);
      this.scene.add(group);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(4.2, 5.8, 28),
        new THREE.MeshBasicMaterial({
          color: 0xffb703,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
        }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(wp.x, 0.18, wp.z);
      this.scene.add(ring);

      this.strayMarkers.push({ waypoint: wp, group, ring, corralled: false });
    }
  }

  private clearStrayCows(): void {
    for (const m of this.strayMarkers) {
      this.scene.remove(m.group);
      this.scene.remove(m.ring);
    }
    this.strayMarkers.length = 0;
  }

  private clearVisuals(): void {
    this.objectiveBeacon.group.visible = false;
    this.clearStrayCows();
  }

  private getCurrentTarget(): StoryWaypoint | null {
    if (!this.activeMission) return null;
    if (this.activeMission.id === 'range_ruckus') {
      const rem = this.strayMarkers.find((m) => !m.corralled);
      return rem?.waypoint ?? this.activeMission.waypoints[0];
    }
    return this.activeMission.waypoints[this.stepIndex] ?? null;
  }

  private getCurrentObjectiveText(): string {
    if (!this.activeMission) return '';
    if (this.activeMission.id === 'range_ruckus') {
      const left = this.strayMarkers.filter((m) => !m.corralled).length;
      return `Corral stray cattle (bell/horn H nearby) — ${left} left`;
    }
    const wp = this.activeMission.waypoints[this.stepIndex];
    return wp ? `Head to ${wp.label}` : 'Complete mission';
  }

  public getActiveBeaconPos(): { x: number; z: number; color: string } | null {
    const t = this.getCurrentTarget();
    if (!this.activeMission || !t) return null;
    return { x: t.x, z: t.z, color: this.activeMission.id === 'range_ruckus' ? '#ff9f1c' : '#ffd836' };
  }

  public update(ctx: StoryUpdateContext): void {
    this.pulseTime += ctx.dt;
    this.bumpCooldown = Math.max(0, this.bumpCooldown - ctx.dt);

    if (!this.activeMission || this.waitingForDialogue || ctx.paused) {
      if (!this.activeMission) this.objectiveBeacon.group.visible = false;
      return;
    }

    const pulse = 0.88 + 0.22 * Math.sin(this.pulseTime * 4.4);
    if (this.timerLeft > 0) {
      this.timerLeft = Math.max(0, this.timerLeft - ctx.dt);
    }

    // Track off-road grass penalty during fragile freight run
    if (this.activeMission.id === 'rail_crossing' && this.stepIndex >= 1 && ctx.surface === 'grass') {
      this.grassTime += ctx.dt;
    }

    // Special parallel corral mode for Act 2
    if (this.activeMission.id === 'range_ruckus') {
      this.objectiveBeacon.group.visible = false;
      let remaining = 0;
      for (const m of this.strayMarkers) {
        if (m.corralled) continue;
        remaining += 1;
        m.ring.scale.set(pulse, pulse, 1);
        m.group.rotation.y += ctx.dt * 0.45;
        if (Math.hypot(ctx.playerX - m.waypoint.x, ctx.playerZ - m.waypoint.z) <= m.waypoint.radius) {
          m.corralled = true;
          m.group.visible = false;
          m.ring.visible = false;
          remaining -= 1;
          this.callbacks?.onCheckpointSound();
          this.callbacks?.onToast(
            remaining > 0 ? `Tagged stray! ${remaining} left.` : 'All 4 cattle corralled!',
            'good',
            2.4,
          );
        }
      }
      if (remaining === 0 && this.strayMarkers.length > 0) {
        this.finishMission();
      }
      return;
    }

    // Sequential waypoint missions (Acts 1, 3, 4, 5)
    const wp = this.activeMission.waypoints[this.stepIndex];
    if (!wp) return;

    const isFinal = this.stepIndex === this.activeMission.waypoints.length - 1;
    const hex = isFinal ? 0x2ef27d : 0xffd836;
    this.objectiveBeacon.group.visible = true;
    this.objectiveBeacon.group.position.set(wp.x, 0, wp.z);
    this.objectiveBeacon.pillarMat.color.setHex(hex);
    this.objectiveBeacon.ringMat.color.setHex(hex);
    this.objectiveBeacon.ringMesh.scale.set(pulse, pulse, 1);

    const dist = Math.hypot(ctx.playerX - wp.x, ctx.playerZ - wp.z);
    if (dist <= wp.radius + 2.6) {
      // Mid-mission branching choice for Act 3 (4th & Washington Handoff)
      if (this.activeMission.id === 'signal_handoff' && this.stepIndex === 0 && this.activeMission.midDialogue) {
        this.waitingForDialogue = true;
        this.callbacks?.openDialogue({
          lines: this.activeMission.midDialogue.map((l) => ({
            ...l,
            choices: l.choices ? [{ ...l.choices[0] }, { ...l.choices[1] }] : undefined,
          })),
          onChoice: (id) => {
            this.choiceId = id;
            if (id === 'risky') {
              this.heatTriggered = true;
              this.timerTotal = 35;
              this.timerLeft = 35;
              this.callbacks?.onTriggerHeat('HIGH-RISK HANDOFF');
            }
          },
          onComplete: () => {
            this.waitingForDialogue = false;
            this.stepIndex = 1;
            this.callbacks?.onCheckpointSound();
            this.callbacks?.onToast(
              this.choiceId === 'risky'
                ? 'Shortcut chosen! Lose the heat & reach Canyon Roundabout!'
                : 'Clean run! Cruise north to Canyon Rd Roundabout.',
              this.choiceId === 'risky' ? 'warn' : 'info',
              3.8,
            );
          },
        });
        return;
      }

      // Trigger rolling freight train on Act 4 pickup
      if (this.activeMission.id === 'rail_crossing' && this.stepIndex === 0 && !this.trainScheduled) {
        this.trainScheduled = true;
        this.bumps = 0;
        this.grassTime = 0;
        this.stepIndex = 1;
        this.callbacks?.onCheckpointSound();
        this.callbacks?.onScheduleTrain(this.activeMission.bonusTimeSec ?? 34);
        this.callbacks?.onToast('Crate loaded! Beat the freight across US-89 & keep it smooth!', 'warn', 4.4);
        return;
      }

      this.stepIndex += 1;
      this.callbacks?.onCheckpointSound();

      if (this.stepIndex >= this.activeMission.waypoints.length) {
        this.finishMission();
      } else {
        const nextWp = this.activeMission.waypoints[this.stepIndex];
        this.callbacks?.onToast(`Checkpoint cleared! Next: ${nextWp.label}`, 'good', 2.6);
      }
    }
  }

  private finishMission(): void {
    const mission = this.activeMission;
    const cb = this.callbacks;
    if (!mission || !cb) return;

    let bonusPay = 0;
    let repGain = mission.baseRep;
    let bonusLabel = 'Complete';
    let outro = mission.outro;

    if (mission.id === 'range_ruckus') {
      bonusPay = this.timerLeft > 0 ? Math.min(90, Math.round(30 + this.timerLeft * 0.7)) : 0;
      bonusLabel = bonusPay > 0 ? `+$${bonusPay} Fast Herd` : 'Base Pay';
    } else if (mission.id === 'signal_handoff') {
      if (this.choiceId === 'risky') {
        bonusPay = 140;
        repGain += 5;
        bonusLabel = '+$140 Risky Run';
        outro = mission.outroAlt ?? mission.outro;
      } else {
        bonusPay = 70;
        repGain += 15;
        bonusLabel = '+$70 Clean Run (+15 Rep)';
      }
    } else if (mission.id === 'rail_crossing') {
      const grassPenalty = this.grassTime > 1.5 ? 25 : 0;
      bonusPay = Math.max(0, 180 - this.bumps * 60 - grassPenalty);
      bonusLabel =
        this.bumps === 0 && grassPenalty === 0
          ? `+$${bonusPay} Glass Smooth!`
          : bonusPay > 0
            ? `+$${bonusPay} (${this.bumps} bump${this.bumps === 1 ? '' : 's'})`
            : 'Cargo Rattled';
    } else if (mission.id === 'depot_finale') {
      if (this.choiceId === 'all_out') {
        bonusPay = 250;
        bonusLabel = '+$250 All-Out Finale';
      } else {
        bonusPay = 120;
        repGain += 40;
        bonusLabel = '+$120 Clean Finale (+40 Rep)';
      }
    }

    if (this.heatTriggered) cb.onClearHeat();
    if (this.trainScheduled) cb.onClearTrain();

    const payload: StoryCompletionPayload = {
      mission,
      basePay: mission.basePay,
      bonusPay,
      totalPay: mission.basePay + bonusPay,
      repGain,
      unlockAllCars: mission.id === 'depot_finale',
      bonusLabel,
    };

    this.clearVisuals();
    this.activeMission = null;
    this.waitingForDialogue = false;
    cb.onMissionComplete(payload);
    cb.openDialogue({
      lines: outro,
      onComplete: () => {
        // Nothing else required; next mission beacon appears automatically
      },
    });
    this.callbacks = null;
  }

  public getTrackerHud(
    px: number,
    pz: number,
    save: OpenMtownSave,
    trackedNext: boolean,
  ): StoryTrackerHud {
    const masterHustler = hasMasterHustler(save);

    if (this.activeMission) {
      const m = this.activeMission;
      const target = this.getCurrentTarget() ?? m.start;
      const doneCount =
        m.id === 'range_ruckus'
          ? this.strayMarkers.filter((s) => s.corralled).length
          : this.stepIndex;
      const totalCount = m.waypoints.length;

      let metricLabel: string | undefined;
      let metricValue: string | undefined;
      let metricProgress: number | undefined;
      let metricTone: 'good' | 'warn' | 'bad' | undefined;

      if ((m.id === 'range_ruckus' || (m.id === 'signal_handoff' && this.choiceId === 'risky')) && this.timerTotal > 0) {
        const pct = Math.min(1, Math.max(0, this.timerLeft / this.timerTotal));
        metricLabel = 'BONUS TIMER';
        metricValue = this.timerLeft > 0 ? `${this.timerLeft.toFixed(1)}s` : 'BASE PAY';
        metricProgress = pct;
        metricTone = pct > 0.35 ? 'good' : this.timerLeft > 0 ? 'warn' : 'bad';
      } else if (m.id === 'rail_crossing' && this.stepIndex >= 1) {
        const grassPen = this.grassTime > 1.5 ? 25 : 0;
        const projected = Math.max(0, 180 - this.bumps * 60 - grassPen);
        metricLabel = 'CRATE INTEGRITY';
        metricValue = `+$${projected} (${this.bumps} bump${this.bumps === 1 ? '' : 's'})`;
        metricProgress = projected / 180;
        metricTone = projected >= 155 ? 'good' : projected > 0 ? 'warn' : 'bad';
      }

      return {
        active: true,
        actNumber: m.actNumber,
        missionId: m.id,
        title: m.title,
        objectiveText: this.getCurrentObjectiveText(),
        progressText: `${doneCount}/${totalCount}`,
        targetX: target.x,
        targetZ: target.z,
        distanceMeters: Math.round(Math.hypot(target.x - px, target.z - pz)),
        recommendedMode: m.recommendedMode,
        metricLabel,
        metricValue,
        metricProgress,
        metricTone,
        masterHustler,
        nextMissionAvailable: true,
        tracked: true,
      };
    }

    const next = this.getNextMission(save.storyMissionIndex);
    if (!next) {
      return {
        active: false,
        actNumber: 5,
        missionId: 'complete',
        title: 'Story Complete',
        objectiveText: 'Master Hustler — 1.5× job pay active',
        progressText: '5/5',
        targetX: px,
        targetZ: pz,
        distanceMeters: 0,
        recommendedMode: 'any',
        masterHustler: true,
        nextMissionAvailable: false,
        tracked: false,
      };
    }

    return {
      active: false,
      actNumber: next.actNumber,
      missionId: next.id,
      title: next.shortTitle,
      objectiveText: `Start at ${next.start.label}`,
      progressText: `${save.storyMissionIndex}/5`,
      targetX: next.start.x,
      targetZ: next.start.z,
      distanceMeters: Math.round(Math.hypot(next.start.x - px, next.start.z - pz)),
      recommendedMode: next.recommendedMode,
      masterHustler,
      nextMissionAvailable: true,
      tracked: trackedNext,
    };
  }
}
