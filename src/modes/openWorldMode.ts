import * as THREE from 'three';
import {
  ActivePlayerActor,
  CameraMode,
  GarageCarSnapshot,
  InputState,
  NearbyPrompt,
  OpenWorldHudSnapshot,
  OpenWorldPhase,
  PlayerVehicleStyle,
  SurfaceType,
  TraversalMode,
} from '../types';
import { CityMapData } from '../world/mapTypes';
import { buildCityWorld, CityWorld, loadMontpelierMap } from '../world/montpelierMap';
import { SandboxTrafficManager } from '../world/sandboxTraffic';
import { OpenWorldEventsManager } from '../world/openWorldEvents';
import { getVehicleSpec, PlayerVehicle, VEHICLE_CATALOG } from '../vehicle';
import { BoyCharacter } from '../characters/boyCharacter';
import { PlayerBike, PlayerWalker } from '../player/bikeWalk';
import { JobBoardManager } from './jobs/jobBoard';
import { StoryManager } from './story/storyManager';
import { DialogueOverlay } from '../ui/dialogueOverlay';
import { EffectsManager } from '../effects';
import { SoundEngine } from '../audio/soundEngine';
import { GamepadManager } from '../input/gamepad';
import {
  cssHexToNumber,
  getJobPayoutMultiplier,
  hasMasterHustler,
  loadSave,
  OpenMtownSave,
  resetStoryProgress,
  writeSave,
} from '../state/saveStore';

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class OpenWorldMode {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sound = new SoundEngine();
  private readonly gamepad = new GamepadManager();
  private readonly dialogue = new DialogueOverlay();

  private save: OpenMtownSave = loadSave();
  private world!: CityWorld;
  private car!: PlayerVehicle;
  private bike!: PlayerBike;
  private walker!: PlayerWalker;
  private boy!: BoyCharacter;
  private traffic!: SandboxTrafficManager;
  private jobBoard!: JobBoardManager;
  private story!: StoryManager;
  private worldEvents!: OpenWorldEventsManager;
  private ready = false;
  private effects!: EffectsManager;

  private phase: OpenWorldPhase = 'title';
  private traversalMode: TraversalMode = this.save.traversalMode;
  private cameraMode: CameraMode = 'chase';
  private currentSurface: SurfaceType = 'asphalt';
  private dirtEmitTimer = 0;
  private walkCamYaw = Math.PI;
  private hopQueued = false;
  private prevGamepadHop = false;
  private bellCooldown = 0;

  private trackStoryNext = true;
  private nearbyPrompt: NearbyPrompt | null = null;
  private savedPoliceBeforeHeat: boolean | null = null;

  private hitStopTimer = 0;
  private shakeIntensity = 0;
  private prevWarrantActive = false;

  private toastText = '';
  private toastTone: 'info' | 'good' | 'warn' | 'bad' = 'info';
  private toastTimer = 0;

  private readonly keys = new Set<string>();
  private readonly touchState = {
    throttle: false,
    brake: false,
    steerLeft: false,
    steerRight: false,
    handbrake: false,
  };

  private readonly camPos = new THREE.Vector3(0, 14, 136);
  private readonly camLook = new THREE.Vector3(0, 1.8, 100);

  private rafId = 0;
  private lastTs = 0;
  private titleOrbit = 0;
  private hudAccum = 0;

  constructor(
    container: HTMLElement,
    private readonly onHudUpdate: (snap: OpenWorldHudSnapshot) => void,
    private readonly onMapReady?: (map: CityMapData) => void,
  ) {
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      58,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.5,
      2000,
    );

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    container.appendChild(this.renderer.domElement);

    this.bindEvents();
    this.initAsync();
  }

  private async initAsync(): Promise<void> {
    const map = await loadMontpelierMap('/maps/montpelier.json');
    this.world = buildCityWorld(this.scene, map);

    const paintHex = cssHexToNumber(this.save.paintColor);
    this.car = new PlayerVehicle(this.scene, this.save.selectedCar, paintHex);
    this.car.reset(map.meta.spawn);

    this.bike = new PlayerBike(this.scene, paintHex);
    this.bike.reset(map.meta.spawn);

    this.walker = new PlayerWalker();
    this.walker.reset(map.meta.spawn);
    this.walkCamYaw = map.meta.spawn.heading;

    this.boy = new BoyCharacter();

    this.traffic = new SandboxTrafficManager(this.scene, map);
    this.traffic.setTrafficEnabled(this.save.trafficEnabled);
    this.traffic.setPoliceEnabled(this.save.policeEnabled);

    this.jobBoard = new JobBoardManager(this.scene, this.world.stops, map.meta.railCrossing);
    this.story = new StoryManager(this.scene);
    this.worldEvents = new OpenWorldEventsManager(this.scene, this.save.collectedTokens);
    this.effects = new EffectsManager(this.scene);

    this.applyModeVisuals(this.traversalMode);

    this.ready = true;
    this.onMapReady?.(map);

    this.snapCameraToChase();
    this.pushHud();
    this.lastTs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public isReady(): boolean {
    return this.ready;
  }

  private getActiveActor(): ActivePlayerActor {
    if (this.traversalMode === 'bike') return this.bike;
    if (this.traversalMode === 'walk') return this.walker;
    return this.car;
  }

  private applyModeVisuals(mode: TraversalMode): void {
    this.traversalMode = mode;
    if (mode === 'bike') {
      this.car.setVisible(false);
      this.bike.setVisible(true);
      this.boy.mountTo(this.bike.getRiderMount(), { x: 0, y: 0, z: 0 }, 0, 0);
      this.boy.setAnimation('sitting_idle', 1);
    } else if (mode === 'walk') {
      this.car.setVisible(false);
      this.bike.setVisible(false);
      this.boy.mountTo(this.scene, { x: this.walker.x, y: this.walker.hopY, z: this.walker.z }, 0, this.walker.heading);
      this.boy.setAnimation('idle', 1);
    } else {
      this.car.setVisible(true);
      this.bike.setVisible(false);
      this.boy.setVisible(false);
    }
  }

  public setTraversalMode(nextMode: TraversalMode, silent = false): void {
    if (!this.ready || nextMode === this.traversalMode) return;
    this.sound.unlock();

    const prev = this.getActiveActor();
    const targetX = prev.x;
    const targetZ = prev.z;
    const targetHeading = prev.heading;
    const targetSpeed = prev.speed;

    if (nextMode === 'bike') {
      const col = this.world.resolveCollisions(targetX, targetZ, 0.72);
      this.bike.x = col.x;
      this.bike.z = col.z;
      this.bike.heading = targetHeading;
      this.bike.speed = Math.max(-2.8, Math.min(8.5, targetSpeed));
      this.bike.hopY = 0;
    } else if (nextMode === 'walk') {
      const col = this.world.resolveCollisions(targetX, targetZ, 0.48);
      this.walker.x = col.x;
      this.walker.z = col.z;
      this.walker.heading = targetHeading;
      this.walker.speed = 0;
      this.walker.hopY = 0;
      this.walkCamYaw = targetHeading;
    } else {
      const col = this.world.resolveCollisions(targetX, targetZ, 1.85);
      this.car.x = col.x;
      this.car.z = col.z;
      this.car.heading = targetHeading;
      this.car.speed = Math.max(-6.0, Math.min(20.0, targetSpeed));
    }

    this.applyModeVisuals(nextMode);
    this.save.traversalMode = nextMode;
    writeSave(this.save);
    this.sound.playPickupChime();

    if (!silent) {
      if (nextMode === 'bike') {
        this.showToast('Riding Bicycle (F to switch • Space to Bunny Hop)', 'info', 2.8);
      } else if (nextMode === 'walk') {
        this.showToast('Walking On Foot (F to switch • Shift to Jog)', 'info', 2.6);
      } else {
        this.showToast(`Driving ${getVehicleSpec(this.save.selectedCar).name} (F to switch)`, 'info', 2.6);
      }
    }

    this.pushHud();
  }

  public cycleTraversalMode(): void {
    const next: TraversalMode =
      this.traversalMode === 'bike'
        ? 'walk'
        : this.traversalMode === 'walk'
          ? 'car'
          : 'bike';
    this.setTraversalMode(next);
  }

  public startFreeRoam(): void {
    if (!this.ready) return;
    this.sound.unlock();
    this.phase = 'roaming';
    this.cameraMode = 'chase';
    this.snapCameraToChase();
    const next = this.story.getNextMission(this.save.storyMissionIndex);
    const tip = next
      ? `Head to the GOLD beacon (${next.start.label}) for ACT ${next.actNumber} or grab cyan side jobs!`
      : 'Free roam active — press F to switch Bike / Walk / Car anytime!';
    this.showToast(tip, 'info', 4.8);
    this.pushHud();
  }

  public respawnAtTown(): void {
    if (!this.ready) return;
    this.sound.unlock();
    const spawn = this.world.map.meta.spawn;
    this.car.reset(spawn);
    this.bike.reset(spawn);
    this.walker.reset(spawn);
    this.walkCamYaw = spawn.heading;
    this.applyModeVisuals(this.traversalMode);
    this.effects.resetProps(this.world.knockableProps);
    this.effects.clearParticles();
    this.snapCameraToChase();
    this.showToast('Returned to 4th & Washington spawn.', 'info', 2.2);
    this.pushHud();
  }

  public launchStoryMission(): void {
    if (!this.ready || this.story.isActive() || this.dialogue.isOpen()) return;
    const next = this.story.getNextMission(this.save.storyMissionIndex);
    if (!next) {
      this.showToast('All 5 Story Acts complete — Master Hustler active!', 'good', 2.6);
      return;
    }
    this.sound.unlock();
    if (this.jobBoard.abandonActiveJob()) {
      this.traffic.clearSprintTrain();
    }
    this.trackStoryNext = false;
    this.story.startMission(next, {
      openDialogue: (req) => this.dialogue.open(req),
      onTriggerHeat: (reason) => {
        if (this.savedPoliceBeforeHeat === null) {
          this.savedPoliceBeforeHeat = this.save.policeEnabled;
        }
        const actor = this.getActiveActor();
        this.traffic.triggerStoryHeat(actor.x, actor.z, reason);
        this.showToast(`ALERT: ${reason}!`, 'bad', 3.2);
      },
      onClearHeat: () => {
        const restore = this.savedPoliceBeforeHeat ?? this.save.policeEnabled;
        this.savedPoliceBeforeHeat = null;
        this.traffic.clearStoryHeat(restore);
      },
      onScheduleTrain: (leadSec) => this.traffic.scheduleSprintTrain(leadSec),
      onClearTrain: () => this.traffic.clearSprintTrain(),
      onCheckpointSound: () => this.sound.playPickupChime(),
      onToast: (text, tone, dur) => this.showToast(text, tone, dur ?? 3.4),
      onMissionComplete: (payload) => {
        this.save.cash += payload.totalPay;
        this.save.reputation += payload.repGain;
        if (!this.save.completedStoryMissions.includes(payload.mission.id)) {
          this.save.completedStoryMissions.push(payload.mission.id);
        }
        this.save.storyMissionIndex = Math.max(
          this.save.storyMissionIndex,
          payload.mission.actNumber,
        );
        if (payload.unlockAllCars) {
          this.save.unlockedCars = VEHICLE_CATALOG.map((c) => c.style);
        }
        writeSave(this.save);
        this.sound.playDropoffChime();
        this.trackStoryNext = this.save.storyMissionIndex < 5;
        const badge = payload.unlockAllCars ? ' ★ MASTER HUSTLER + ALL CARS!' : '';
        this.showToast(
          `ACT ${payload.mission.actNumber} COMPLETE! +$${payload.totalPay} • +${payload.repGain} Rep (${payload.bonusLabel})${badge}`,
          'good',
          5.2,
        );
        this.pushHud();
      },
    });
    this.pushHud();
  }

  public trackNextStory(): void {
    if (!this.ready || this.story.isActive()) return;
    this.sound.unlock();
    this.trackStoryNext = !this.trackStoryNext;
    if (this.trackStoryNext) {
      this.jobBoard.trackOffer(null);
      const next = this.story.getNextMission(this.save.storyMissionIndex);
      if (next) this.showToast(`Tracking ACT ${next.actNumber}: ${next.shortTitle}`, 'info', 2.2);
    }
    this.pushHud();
  }

  public startSideJob(id: string): void {
    if (!this.ready || this.dialogue.isOpen()) return;
    this.sound.unlock();
    if (this.story.isActive()) {
      this.showToast('Finish or abandon the active Story Act first (X).', 'warn', 2.4);
      return;
    }
    const offer = this.jobBoard.startOfferById(id);
    if (!offer) return;
    this.trackStoryNext = false;
    this.sound.playPickupChime();
    if (offer.kind === 'depot_sprint') {
      const lead = offer.bonusTimeSec ?? 32;
      this.traffic.scheduleSprintTrain(lead);
      this.showToast(`DEPOT SPRINT! Beat the train across US-89 (${lead}s)!`, 'warn', 4.6);
    } else if (offer.kind === 'fragile') {
      this.showToast(`FRAGILE CARGO: Easy does it to ${offer.dropoff.name}!`, 'warn', 4.2);
    } else {
      this.showToast(`COURIER RUN: Deliver to ${offer.dropoff.name}!`, 'warn', 4.0);
    }
    this.pushHud();
  }

  public interactNearby(): void {
    if (!this.ready || !this.nearbyPrompt || this.dialogue.isOpen()) return;
    if (this.nearbyPrompt.kind === 'story') {
      this.launchStoryMission();
    } else {
      this.startSideJob(this.nearbyPrompt.id);
    }
  }

  public abandonActiveActivity(): void {
    if (!this.ready) return;
    if (this.story.abandon()) {
      this.showToast('Story mission paused — beacon restored on map.', 'info', 2.4);
      this.pushHud();
      return;
    }
    if (this.jobBoard.abandonActiveJob()) {
      this.traffic.clearSprintTrain();
      this.showToast('Job abandoned — back to Free Roam.', 'info', 2.2);
      this.pushHud();
    }
  }

  public resetStoryOnly(): void {
    if (!this.ready) return;
    this.sound.unlock();
    this.story.abandon();
    this.save = resetStoryProgress(this.save);
    this.trackStoryNext = true;
    this.showToast('Story reset to Act 1 (cars, paint & tokens kept).', 'info', 3.0);
    this.pushHud();
  }

  public toggleCamera(): void {
    if (!this.ready) return;
    this.cameraMode = this.cameraMode === 'chase' ? 'overhead' : 'chase';
    this.showToast(
      this.cameraMode === 'overhead' ? 'Tactical Overhead View (C)' : 'Chase Camera (C)',
      'info',
      1.8,
    );
    this.pushHud();
  }

  public toggleMute(): void {
    this.sound.unlock();
    const muted = this.sound.toggleMute();
    this.showToast(muted ? 'Audio Muted' : 'Audio On', 'info', 1.5);
    if (this.ready) this.pushHud();
  }

  public toggleTraffic(): void {
    if (!this.ready) return;
    this.sound.unlock();
    this.save.trafficEnabled = !this.save.trafficEnabled;
    this.traffic.setTrafficEnabled(this.save.trafficEnabled);
    writeSave(this.save);
    this.showToast(
      this.save.trafficEnabled ? 'Traffic & livestock ON' : 'Traffic & livestock OFF (Quiet town)',
      'info',
      2.2,
    );
    this.pushHud();
  }

  public togglePolice(): void {
    if (!this.ready) return;
    this.sound.unlock();
    this.save.policeEnabled = !this.save.policeEnabled;
    this.savedPoliceBeforeHeat = null;
    this.traffic.setPoliceEnabled(this.save.policeEnabled);
    writeSave(this.save);
    this.showToast(
      this.save.policeEnabled ? 'Police patrols ON (mind the speed limit!)' : 'Police patrols OFF',
      this.save.policeEnabled ? 'warn' : 'info',
      2.6,
    );
    this.pushHud();
  }

  public selectOrUnlockCar(style: PlayerVehicleStyle): void {
    if (!this.ready) return;
    this.sound.unlock();
    const spec = getVehicleSpec(style);
    const unlocked = this.save.unlockedCars.includes(style);

    if (unlocked) {
      this.save.selectedCar = style;
      this.car.setAppearance(style, cssHexToNumber(this.save.paintColor));
      writeSave(this.save);
      if (this.traversalMode !== 'car') {
        this.setTraversalMode('car', true);
      }
      this.sound.playPickupChime();
      this.showToast(`Swapped to ${spec.name}`, 'good', 2.2);
      this.pushHud();
      return;
    }

    if (this.save.cash >= spec.price) {
      this.save.cash -= spec.price;
      this.save.unlockedCars.push(style);
      this.save.selectedCar = style;
      this.car.setAppearance(style, cssHexToNumber(this.save.paintColor));
      writeSave(this.save);
      if (this.traversalMode !== 'car') {
        this.setTraversalMode('car', true);
      }
      this.sound.playDropoffChime();
      this.showToast(`Unlocked & equipped ${spec.name} (-$${spec.price})!`, 'good', 3.4);
      this.pushHud();
      return;
    }

    const needed = spec.price - this.save.cash;
    this.sound.playTicketBuzzer();
    this.showToast(`Need $${needed} more to unlock ${spec.name}.`, 'warn', 2.8);
    this.pushHud();
  }

  public setPaintColor(hexCss: string): void {
    if (!this.ready) return;
    this.sound.unlock();
    this.save.paintColor = hexCss.toLowerCase();
    const num = cssHexToNumber(this.save.paintColor);
    this.car.setAppearance(this.save.selectedCar, num);
    this.bike.setColor(num);
    if (this.traversalMode !== 'car') this.car.setVisible(false);
    writeSave(this.save);
    this.pushHud();
  }

  public trackJob(id: string | null): void {
    if (!this.ready) return;
    this.sound.unlock();
    this.trackStoryNext = false;
    this.jobBoard.trackOffer(id);
    this.pushHud();
  }

  public toggleLeftSignal(): void {
    if (this.phase !== 'roaming' || !this.ready || this.traversalMode !== 'car') return;
    this.sound.unlock();
    this.car.toggleLeftSignal();
    this.sound.playBlinkerClick();
  }

  public toggleRightSignal(): void {
    if (this.phase !== 'roaming' || !this.ready || this.traversalMode !== 'car') return;
    this.sound.unlock();
    this.car.toggleRightSignal();
    this.sound.playBlinkerClick();
  }

  public setTouchInput(
    control: 'throttle' | 'brake' | 'steerLeft' | 'steerRight' | 'handbrake',
    pressed: boolean,
  ): void {
    if (pressed) {
      this.sound.unlock();
      if (control === 'handbrake' && this.traversalMode !== 'car') {
        this.hopQueued = true;
      }
    }
    this.touchState[control] = pressed;
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('resize', this.handleResize);
    this.gamepad.dispose();
    this.renderer.dispose();
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('resize', this.handleResize);
  }

  private readonly handleResize = (): void => {
    const parent = this.renderer.domElement.parentElement;
    if (!parent) return;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space'
    ) {
      e.preventDefault();
    }

    if (e.repeat) return;
    this.sound.unlock();

    // Pause driving keys cleanly while Dialogue Overlay is open
    if (this.dialogue.isOpen()) {
      this.dialogue.handleKeyDown(code);
      this.keys.clear();
      return;
    }

    this.keys.add(code);

    if (code === 'Enter' && this.phase === 'title' && this.ready) {
      this.startFreeRoam();
      return;
    }

    if (code === 'KeyM') {
      this.toggleMute();
      return;
    }

    if (this.phase !== 'roaming') return;
    if (code === 'KeyF') this.cycleTraversalMode();
    else if (code === 'Space' && this.traversalMode !== 'car') this.hopQueued = true;
    else if (code === 'KeyH' && this.bellCooldown <= 0) {
      const actor = this.getActiveActor();
      this.bellCooldown = 0.35;
      if (this.traversalMode === 'bike') this.sound.playBikeBell();
      this.traffic.scatterCowsNear(actor.x, actor.z, 30);
      this.story.notifyBellOrHorn(actor.x, actor.z);
    } else if (code === 'KeyC') this.toggleCamera();
    else if (code === 'KeyQ') this.toggleLeftSignal();
    else if (code === 'KeyE') {
      if (this.nearbyPrompt) this.interactNearby();
      else this.toggleRightSignal();
    } else if (code === 'KeyT') this.toggleTraffic();
    else if (code === 'KeyP') this.togglePolice();
    else if (code === 'KeyX') this.abandonActiveActivity();
    else if (code === 'KeyR') this.respawnAtTown();
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private getInput(gp: ReturnType<GamepadManager['poll']>): InputState {
    const kThrottle = this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchState.throttle ? 1 : 0;
    const kBrake = this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchState.brake ? 1 : 0;
    const kSteer =
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchState.steerLeft ? 1 : 0) -
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchState.steerRight ? 1 : 0);

    const gpHopEdge = gp.handbrake && !this.prevGamepadHop;
    this.prevGamepadHop = gp.handbrake;
    const hopPressed = this.hopQueued || (gpHopEdge && this.traversalMode !== 'car');
    this.hopQueued = false;

    return {
      throttleAmount: Math.max(kThrottle, gp.throttleAmount),
      brakeAmount: Math.max(kBrake, gp.brakeAmount),
      steerAxis: Math.abs(gp.steerAxis) > Math.abs(kSteer) ? gp.steerAxis : kSteer,
      handbrake: this.keys.has('Space') || this.touchState.handbrake || gp.handbrake,
      sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
      hopPressed,
      horn: this.keys.has('KeyH') || gp.horn,
      signalLeft: this.car.signalLeft,
      signalRight: this.car.signalRight,
    };
  }

  private showToast(text: string, tone: 'info' | 'good' | 'warn' | 'bad', duration = 3.2): void {
    this.toastText = text;
    this.toastTone = tone;
    this.toastTimer = duration;
  }

  private snapCameraToChase(): void {
    const actor = this.getActiveActor();
    const yaw = this.traversalMode === 'walk' ? this.walkCamYaw : actor.heading;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const dist = this.traversalMode === 'walk' ? 4.2 : this.traversalMode === 'bike' ? 5.4 : 10.6;
    const height = this.traversalMode === 'walk' ? 2.2 : this.traversalMode === 'bike' ? 2.6 : 5.2;
    const lookAhead = this.traversalMode === 'walk' ? 1.6 : this.traversalMode === 'bike' ? 3.2 : 9.0;
    const lookY = this.traversalMode === 'walk' ? 1.25 : this.traversalMode === 'bike' ? 1.15 : 1.7;

    this.camPos.set(actor.x - fx * dist, height, actor.z - fz * dist);
    this.camLook.set(actor.x + fx * lookAhead, lookY, actor.z + fz * lookAhead);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  private updateCamera(dt: number): void {
    if (this.phase === 'title') {
      this.titleOrbit += dt * 0.12;
      const sig = this.world.map.meta.signal;
      const rx = sig.x + Math.cos(this.titleOrbit) * 76;
      const rz = sig.z - 55 + Math.sin(this.titleOrbit) * 76;
      this.camera.position.set(rx, 40, rz);
      this.camera.lookAt(sig.x, 1.5, sig.z - 36);
      this.camera.fov += (55 - this.camera.fov) * Math.min(1, dt * 4);
      this.camera.updateProjectionMatrix();
      return;
    }

    const actor = this.getActiveActor();

    if (this.cameraMode === 'overhead') {
      const ovH = this.traversalMode === 'car' ? 145 : 85;
      const ovZ = this.traversalMode === 'car' ? 44 : 26;
      const targetPos = new THREE.Vector3(actor.x, ovH, actor.z + ovZ);
      const targetLook = new THREE.Vector3(actor.x, 0, actor.z);
      const lerp = 1 - Math.exp(-5.0 * dt);
      this.camPos.lerp(targetPos, lerp);
      this.camLook.lerp(targetLook, lerp);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camera.fov += (54 - this.camera.fov) * lerp;
      this.camera.updateProjectionMatrix();
    } else if (this.traversalMode === 'walk') {
      const fx = Math.sin(this.walkCamYaw);
      const fz = Math.cos(this.walkCamYaw);
      const targetPos = new THREE.Vector3(actor.x - fx * 4.2, 2.2 + this.walker.hopY * 0.35, actor.z - fz * 4.2);
      const targetLook = new THREE.Vector3(actor.x + fx * 1.6, 1.25 + this.walker.hopY * 0.45, actor.z + fz * 1.6);
      const posLerp = 1 - Math.exp(-8.0 * dt);
      const lookLerp = 1 - Math.exp(-11.0 * dt);
      this.camPos.lerp(targetPos, posLerp);
      this.camLook.lerp(targetLook, lookLerp);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camera.fov += (54 - this.camera.fov) * (1 - Math.exp(-5.0 * dt));
      this.camera.updateProjectionMatrix();
    } else if (this.traversalMode === 'bike') {
      const speedRatio = Math.min(1, actor.getSpeedMph() / 24);
      const fx = Math.sin(actor.heading);
      const fz = Math.cos(actor.heading);
      const camDist = 5.4 + speedRatio * 1.1;
      const camHeight = 2.6 + speedRatio * 0.35 + this.bike.hopY * 0.3;
      const lookAhead = 3.2 + speedRatio * 1.4;

      const targetPos = new THREE.Vector3(actor.x - fx * camDist, camHeight, actor.z - fz * camDist);
      const targetLook = new THREE.Vector3(actor.x + fx * lookAhead, 1.15 + this.bike.hopY * 0.4, actor.z + fz * lookAhead);

      const posLerp = 1 - Math.exp(-7.5 * dt);
      const lookLerp = 1 - Math.exp(-10.5 * dt);
      this.camPos.lerp(targetPos, posLerp);
      this.camLook.lerp(targetLook, lookLerp);
      this.camPos.y = Math.max(1.8, this.camPos.y);

      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);

      const targetFov = 56 + speedRatio * 5;
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-4.5 * dt));
      this.camera.updateProjectionMatrix();
    } else {
      const speedRatio = Math.min(1, actor.getSpeedMph() / 58);
      const fx = Math.sin(actor.heading);
      const fz = Math.cos(actor.heading);
      const camDist = 10.4 + speedRatio * 2.4;
      const camHeight = 4.9 + speedRatio * 0.7;

      const targetPos = new THREE.Vector3(actor.x - fx * camDist, camHeight, actor.z - fz * camDist);
      const targetLook = new THREE.Vector3(
        actor.x + fx * (8.5 + speedRatio * 3.0),
        1.65,
        actor.z + fz * (8.5 + speedRatio * 3.0),
      );

      const posLerp = 1 - Math.exp(-6.5 * dt);
      const lookLerp = 1 - Math.exp(-9.5 * dt);
      this.camPos.lerp(targetPos, posLerp);
      this.camLook.lerp(targetLook, lookLerp);
      this.camPos.y = Math.max(2.6, this.camPos.y);

      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);

      const targetFov = 58 + speedRatio * 10;
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-4.5 * dt));
      this.camera.updateProjectionMatrix();
    }

    let jitter = this.shakeIntensity;
    if (this.phase === 'roaming' && this.currentSurface === 'grass' && actor.getSpeedMph() > 2.5 && this.traversalMode !== 'walk') {
      jitter += this.traversalMode === 'bike' ? 0.04 : 0.08;
    }
    if (jitter > 0.005) {
      this.camera.position.x += (Math.random() - 0.5) * jitter * 1.4;
      this.camera.position.y += (Math.random() - 0.5) * jitter * 1.1;
      this.camera.position.z += (Math.random() - 0.5) * jitter * 1.2;
    }
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 1.9);
  }

  private readonly loop = (ts: number): void => {
    const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;

    if (this.toastTimer > 0) this.toastTimer = Math.max(0, this.toastTimer - dt);
    this.bellCooldown = Math.max(0, this.bellCooldown - dt);

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      this.effects.updateParticles(dt * 0.25);
      this.updateCamera(dt);
      this.renderer.render(this.scene, this.camera);
      this.rafId = requestAnimationFrame(this.loop);
      return;
    }

    const gp = this.gamepad.poll();
    if (gp.resetShift && this.ready && !this.dialogue.isOpen()) {
      if (this.phase === 'title') this.startFreeRoam();
      else this.respawnAtTown();
    }
    if (this.phase === 'roaming' && !this.dialogue.isOpen()) {
      if (gp.toggleLeftSignal) this.toggleLeftSignal();
      if (gp.toggleRightSignal) this.toggleRightSignal();
      if (gp.toggleCamera) this.toggleCamera();
    }

    const actor = this.getActiveActor();
    const paused = this.dialogue.isOpen();

    if (this.phase === 'roaming') {
      if (paused) {
        this.sound.updateEngine(0, 0, false);
        this.sound.updateTireScreech(0);
        this.sound.updateHorn(false);
        this.sound.updateOffRoadRumble('asphalt', 0);
        this.sound.updateSiren(dt, false, 999);
        this.boy.update(dt, 0);
      } else {
        const input = this.getInput(gp);

        if (this.traversalMode === 'car') {
          const vehRes = this.car.update(dt, input, this.world);
          this.currentSurface = vehRes.surface;

          if (input.horn) {
            this.sound.unlock();
            this.traffic.scatterCowsNear(this.car.x, this.car.z, 36);
          }
          this.sound.updateHorn(input.horn);
          this.sound.updateTireScreech(vehRes.skidIntensity);
          this.sound.updateOffRoadRumble(vehRes.surface, this.car.getSpeedMph());
          this.sound.updateEngine(this.car.getSpeedMph(), input.throttleAmount, true);

          if (vehRes.impactIntensity > 0.2) {
            this.sound.playImpact(vehRes.impactIntensity, vehRes.hitSolid);
            this.gamepad.rumble(vehRes.impactIntensity * 0.85, vehRes.impactIntensity * 0.45, 160);
            if (vehRes.hitSolid) {
              this.effects.spawnSparks(vehRes.impactX, 0.85, vehRes.impactZ, 12);
              this.shakeIntensity = Math.max(this.shakeIntensity, vehRes.impactIntensity * 0.42);
              this.jobBoard.notifyBump();
              this.story.notifyBump();
            }
          }
          if (vehRes.blinkerClick) this.sound.playBlinkerClick(vehRes.blinkerClick === 'on');

          if (vehRes.surface === 'grass' && this.car.getSpeedMph() > 1.8) {
            const pvx = Math.sin(this.car.heading) * this.car.speed;
            const pvz = Math.cos(this.car.heading) * this.car.speed;
            this.dirtEmitTimer += dt;
            if (this.dirtEmitTimer >= 0.05) {
              this.dirtEmitTimer = 0;
              this.effects.spawnDirtClods(vehRes.rearLeftX, vehRes.rearLeftZ, pvx, pvz);
              this.effects.spawnDirtClods(vehRes.rearRightX, vehRes.rearRightZ, pvx, pvz);
            }
          }
          if (vehRes.surface === 'grass' && this.car.getSpeedMph() > 4.0) {
            this.gamepad.rumble(0.16, 0.25, 95, 140);
          }
        } else if (this.traversalMode === 'bike') {
          const bikeRes = this.bike.update(dt, input, this.world);
          this.currentSurface = bikeRes.surface;
          this.boy.setAnimation('sitting_idle', 1);
          this.boy.update(dt, Math.abs(this.bike.speed));

          this.sound.updateEngine(0, 0, false);
          this.sound.updateTireScreech(0);
          this.sound.updateHorn(false);
          this.sound.updateOffRoadRumble(bikeRes.surface, this.bike.getSpeedMph());

          if (bikeRes.didHop) {
            this.sound.playBunnyHop();
            this.effects.spawnDustPuff(this.bike.x, 0.1, this.bike.z, 4);
          }
          if (bikeRes.didLand) {
            this.effects.spawnDustPuff(this.bike.x, 0.12, this.bike.z, 6);
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.12);
          }
          if (bikeRes.impactIntensity > 0.2) {
            this.sound.playImpact(bikeRes.impactIntensity * 0.7, false);
            if (bikeRes.hitSolid) {
              this.effects.spawnSparks(bikeRes.impactX, 0.65, bikeRes.impactZ, 7);
              this.shakeIntensity = Math.max(this.shakeIntensity, bikeRes.impactIntensity * 0.26);
              this.jobBoard.notifyBump();
              this.story.notifyBump();
            }
          }
        } else {
          const camFwdX = Math.sin(this.walkCamYaw);
          const camFwdZ = Math.cos(this.walkCamYaw);
          const walkRes = this.walker.update(dt, input, this.world, camFwdX, camFwdZ);
          this.currentSurface = walkRes.surface;

          if (walkRes.moving && input.throttleAmount >= input.brakeAmount) {
            this.walkCamYaw = lerpAngle(this.walkCamYaw, this.walker.heading, Math.min(1, dt * 3.0));
          }

          this.boy.root.position.set(this.walker.x, this.walker.hopY, this.walker.z);
          this.boy.root.rotation.set(0, this.walker.heading, 0);
          if (walkRes.moving) {
            this.boy.setAnimation('walk', walkRes.sprinting ? 1.55 : 1.0);
          } else {
            this.boy.setAnimation('idle', 1);
          }
          this.boy.update(dt, walkRes.moveSpeed);

          if (walkRes.didHop) {
            this.sound.playBunnyHop();
          }
          if (walkRes.didLand) {
            this.effects.spawnDustPuff(this.walker.x, 0.08, this.walker.z, 4);
          }

          this.sound.updateEngine(0, 0, false);
          this.sound.updateTireScreech(0);
          this.sound.updateHorn(false);
          this.sound.updateOffRoadRumble('asphalt', 0);
        }

        this.world.updateShadowFollow(actor.x, actor.z);

        const pvx = Math.sin(actor.heading) * actor.speed;
        const pvz = Math.cos(actor.heading) * actor.speed;
        const knockedKinds = this.effects.updateKnockableProps(
          dt,
          this.world.knockableProps,
          actor.x,
          actor.z,
          pvx,
          pvz,
          actor.speed,
        );
        if (knockedKinds.length > 0) {
          const first = knockedKinds[0];
          this.sound.playPropHit(first);
          actor.scrubSpeed(first === 'cone' ? 0.97 : 0.91);
          this.shakeIntensity = Math.max(this.shakeIntensity, first === 'cone' ? 0.14 : 0.28);
          this.jobBoard.notifyBump();
          this.story.notifyBump();
        }

        const speedMph = actor.getSpeedMph();

        this.traffic.update(
          dt,
          actor,
          this.world,
          this.sound,
          {
            onBump: () => {
              this.jobBoard.notifyBump();
              this.story.notifyBump();
            },
            onPoliceCitation: (fine, reason) => {
              this.save.cash = Math.max(0, this.save.cash - fine);
              writeSave(this.save);
              this.sound.playCitationStamp();
              this.sound.playTicketBuzzer();
              this.gamepad.rumble(0.75, 0.5, 220);
              this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
              this.showToast(`Pulled over: ${reason} (-$${fine})`, 'bad', 3.6);
              this.pushHud();
            },
            onEvaded: () => {
              this.showToast('Police chase cleared! Cruise on.', 'good', 2.6);
            },
            onSpark: (x, y, z, count) => this.effects.spawnSparks(x, y, z, count),
            onDust: (x, y, z, count) => this.effects.spawnDustPuff(x, y, z, count),
            onHitStop: (sec) => {
              this.hitStopTimer = Math.max(this.hitStopTimer, sec);
            },
            onShake: (amt) => {
              this.shakeIntensity = Math.max(this.shakeIntensity, amt);
              this.gamepad.rumble(Math.min(1, amt), Math.min(0.8, amt * 0.7), 160);
            },
          },
          true,
        );

        if (this.traffic.warrantActive && !this.prevWarrantActive) {
          this.gamepad.rumble(0.5, 0.7, 200);
        }
        this.prevWarrantActive = this.traffic.warrantActive;

        this.effects.updateParticles(dt);

        // Update Story Mission Arc
        this.story.update({
          dt,
          playerX: actor.x,
          playerZ: actor.z,
          surface: this.currentSurface,
          paused,
        });

        // Update Repeatable Job Board (hidden while Story Mission is active)
        const rail = this.traffic.getRailStatus();
        const jobEvt = this.jobBoard.update(
          {
            dt,
            playerX: actor.x,
            playerZ: actor.z,
            playerSpeedMph: speedMph,
            railGateDown: rail.gateDown,
            railSprintCountdown: rail.sprintCountdown,
            railCrossingX: rail.crossingX,
          },
          actor.heading,
          !this.story.isActive(),
        );

        if (jobEvt.event === 'completed') {
          const res = jobEvt.result;
          const mult = getJobPayoutMultiplier(this.save);
          const payout = Math.round(res.totalPay * mult);
          this.save.cash += payout;
          this.save.completedJobs += 1;
          this.save.reputation += 10;
          writeSave(this.save);
          this.sound.playDropoffChime();
          if (res.kind === 'depot_sprint') {
            this.traffic.clearSprintTrain();
          }
          const multTag = mult > 1 ? ` ×${mult.toFixed(1)}` : '';
          this.showToast(
            `${res.title.toUpperCase()} DONE! +$${payout}${multTag} • +10 Rep (${res.bonusLabel})`,
            'good',
            4.8,
          );
          this.pushHud();
        }

        // Update World Story Beacon + 12 Spinning Valley Tokens + [E] Prompt
        const nextStory = this.story.getNextMission(this.save.storyMissionIndex);
        const activityBusy = this.story.isActive() || this.jobBoard.hasActiveJob();
        const ev = this.worldEvents.update(
          dt,
          actor.x,
          actor.z,
          !activityBusy && nextStory !== null,
          nextStory,
          this.jobBoard.getOffers(),
          activityBusy,
        );
        this.nearbyPrompt = ev.nearbyPrompt;

        if (ev.collectedNow.length > 0) {
          for (const tok of ev.collectedNow) {
            if (!this.save.collectedTokens.includes(tok.id)) {
              this.save.collectedTokens.push(tok.id);
              this.save.cash += 25;
              this.save.reputation += 5;
            }
          }
          writeSave(this.save);
          this.sound.playDropoffChime();
          const total = this.worldEvents.getTotalTokens();
          const got = this.save.collectedTokens.length;
          this.showToast(
            `VALLEY TOKEN: ${ev.collectedNow[0].name} • +$25 • TOKENS ${got}/${total}`,
            'good',
            3.2,
          );
          this.pushHud();
        }

        // Floating 3D overhead compass arrow for active/tracked Story target
        const tracker = this.story.getTrackerHud(actor.x, actor.z, this.save, this.trackStoryNext);
        const showStoryArrow = this.story.isActive() || (this.trackStoryNext && !this.jobBoard.hasActiveJob() && tracker.nextMissionAvailable);
        this.story.updateCompassArrow(
          actor.x,
          actor.z,
          actor.heading,
          tracker.targetX,
          tracker.targetZ,
          this.story.isActive() ? 0x2ef27d : 0xffd836,
          showStoryArrow,
        );

        this.sound.updateSiren(
          dt,
          this.traffic.warrantActive,
          this.traffic.getNearestChaseDistance(actor.x, actor.z),
        );
      }
    } else {
      this.world.updateShadowFollow(this.world.map.meta.signal.x, this.world.map.meta.signal.z);
      this.boy.update(dt, 0);
      this.story.updateCompassArrow(0, 0, 0, 0, 0, 0xffd836, false);
      this.traffic.update(
        dt,
        actor,
        this.world,
        this.sound,
        {
          onBump: () => {},
          onPoliceCitation: () => {},
          onEvaded: () => {},
          onSpark: () => {},
          onDust: () => {},
          onHitStop: () => {},
          onShake: () => {},
        },
        false,
      );
      this.effects.updateParticles(dt);
      this.jobBoard.update(
        {
          dt,
          playerX: actor.x,
          playerZ: actor.z,
          playerSpeedMph: 0,
          railGateDown: false,
          railSprintCountdown: 0,
          railCrossingX: this.world.map.meta.railCrossing.x,
        },
        actor.heading,
        false,
      );
      this.sound.updateEngine(0, 0, false);
      this.sound.updateTireScreech(0);
      this.sound.updateHorn(false);
      this.sound.updateOffRoadRumble('asphalt', 0);
      this.sound.updateSiren(dt, false, 999);
    }

    this.updateCamera(dt);
    this.renderer.render(this.scene, this.camera);

    this.hudAccum += dt;
    if (this.hudAccum >= 0.05) {
      this.hudAccum = 0;
      this.pushHud();
    }

    this.rafId = requestAnimationFrame(this.loop);
  };

  private buildGarageSnapshot(): GarageCarSnapshot[] {
    return VEHICLE_CATALOG.map((spec) => ({
      style: spec.style,
      name: spec.name,
      tagline: spec.tagline,
      price: spec.price,
      unlocked: this.save.unlockedCars.includes(spec.style),
      equipped: this.save.selectedCar === spec.style,
    }));
  }

  private pushHud(): void {
    const actor = this.getActiveActor();
    const limit = this.world.getSpeedLimit(actor.x, actor.z);
    const speedMph = actor.getSpeedMph();
    const gear: 'P' | 'D' | 'R' =
      this.traversalMode === 'walk'
        ? actor.speed > 0.2 ? 'D' : 'P'
        : actor.speed < -0.2 ? 'R' : actor.speed > 0.2 ? 'D' : 'P';
    const spec = getVehicleSpec(this.save.selectedCar);
    const activeRideLabel =
      this.traversalMode === 'bike'
        ? 'Bicycle'
        : this.traversalMode === 'walk'
          ? 'On Foot'
          : spec.name.replace('Montpelier ', '').replace('Bear Lake ', '').replace('Ranch ', '').replace('Canyon ', '').replace('Formal ', '');

    const nextStory = this.story.getNextMission(this.save.storyMissionIndex);
    const storyBeaconPos = this.story.isActive()
      ? this.story.getActiveBeaconPos()
      : nextStory && !this.jobBoard.hasActiveJob()
        ? { x: nextStory.start.x, z: nextStory.start.z, color: '#ffd836' }
        : null;

    this.onHudUpdate({
      phase: this.phase,
      traversalMode: this.traversalMode,
      activeRideLabel,
      cameraMode: this.cameraMode,
      muted: this.sound.isMuted(),
      cash: this.save.cash,
      completedJobs: this.save.completedJobs,
      reputation: this.save.reputation,
      tokensCollected: this.save.collectedTokens.length,
      tokensTotal: this.worldEvents ? this.worldEvents.getTotalTokens() : 12,
      masterHustler: hasMasterHustler(this.save),
      trafficEnabled: this.save.trafficEnabled,
      policeEnabled: this.save.policeEnabled,
      selectedCar: this.save.selectedCar,
      selectedCarName: spec.name,
      paintColor: this.save.paintColor,
      garageCars: this.buildGarageSnapshot(),
      speedMph,
      speedLimitMph: limit,
      speeding: this.traversalMode === 'car' && speedMph > limit + 5,
      gear,
      zoneLabel: this.world.getZoneLabel(actor.x, actor.z),
      surface: this.currentSurface,
      signalLeft: this.traversalMode === 'car' && this.car.signalLeft,
      signalRight: this.traversalMode === 'car' && this.car.signalRight,
      signalBlinkOn: this.car.signalBlinkOn,
      warrantActive: this.traffic.warrantActive,
      warrantProgress: this.traffic.catchProgress,
      pendingFine: this.traffic.pendingFine,
      pendingReason: this.traffic.pendingReason,
      activeJob: this.jobBoard.getActiveHud(actor.x, actor.z),
      availableJobs: this.jobBoard.getOfferSummaries(actor.x, actor.z),
      storyTracker: this.story.getTrackerHud(actor.x, actor.z, this.save, this.trackStoryNext),
      nearbyPrompt: this.nearbyPrompt,
      dialogueOpen: this.dialogue.isOpen(),
      storyBeaconPos,
      uncollectedTokens: this.worldEvents ? this.worldEvents.getUncollectedPositions() : [],
      toastText: this.toastText,
      toastTone: this.toastTone,
      toastVisible: this.toastTimer > 0 && this.toastText.length > 0,
      playerX: actor.x,
      playerZ: actor.z,
      playerHeading: actor.heading,
      chasingCops: this.traffic.getChasingCopPositions(),
      gamepadConnected: this.gamepad.connected,
    });
  }
}
