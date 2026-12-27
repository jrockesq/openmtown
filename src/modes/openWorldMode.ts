import * as THREE from 'three';
import {
  CameraMode,
  GarageCarSnapshot,
  InputState,
  OpenWorldHudSnapshot,
  OpenWorldPhase,
  PlayerVehicleStyle,
  SurfaceType,
} from '../types';
import { CityMapData } from '../world/mapTypes';
import { buildCityWorld, CityWorld, loadMontpelierMap } from '../world/montpelierMap';
import { SandboxTrafficManager } from '../world/sandboxTraffic';
import { getVehicleSpec, PlayerVehicle, VEHICLE_CATALOG } from '../vehicle';
import { JobBoardManager } from './jobs/jobBoard';
import { EffectsManager } from '../effects';
import { SoundEngine } from '../audio/soundEngine';
import { GamepadManager } from '../input/gamepad';
import { cssHexToNumber, loadSave, OpenMtownSave, writeSave } from '../state/saveStore';

export class OpenWorldMode {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly sound = new SoundEngine();
  private readonly gamepad = new GamepadManager();

  private save: OpenMtownSave = loadSave();
  private world!: CityWorld;
  private player!: PlayerVehicle;
  private traffic!: SandboxTrafficManager;
  private jobBoard!: JobBoardManager;
  private effects!: EffectsManager;
  private ready = false;

  private phase: OpenWorldPhase = 'title';
  private cameraMode: CameraMode = 'chase';
  private currentSurface: SurfaceType = 'asphalt';
  private dirtEmitTimer = 0;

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
    this.player = new PlayerVehicle(
      this.scene,
      this.save.selectedCar,
      cssHexToNumber(this.save.paintColor),
    );
    this.player.reset(map.meta.spawn);

    this.traffic = new SandboxTrafficManager(this.scene, map);
    this.traffic.setTrafficEnabled(this.save.trafficEnabled);
    this.traffic.setPoliceEnabled(this.save.policeEnabled);

    this.jobBoard = new JobBoardManager(this.scene, this.world.stops, map.meta.railCrossing);
    this.effects = new EffectsManager(this.scene);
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

  public startFreeRoam(): void {
    if (!this.ready) return;
    this.sound.unlock();
    this.phase = 'roaming';
    this.cameraMode = 'chase';
    this.snapCameraToChase();
    this.showToast('Free roam active — hit a map beacon or pick a job from Dispatch!', 'info', 4.5);
    this.pushHud();
  }

  public respawnAtTown(): void {
    if (!this.ready) return;
    this.sound.unlock();
    this.player.reset(this.world.map.meta.spawn);
    this.effects.resetProps(this.world.knockableProps);
    this.effects.clearParticles();
    this.snapCameraToChase();
    this.showToast('Returned to 4th & Washington spawn.', 'info', 2.2);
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
      this.player.setAppearance(style, cssHexToNumber(this.save.paintColor));
      writeSave(this.save);
      this.sound.playPickupChime();
      this.showToast(`Swapped to ${spec.name}`, 'good', 2.2);
      this.pushHud();
      return;
    }

    if (this.save.cash >= spec.price) {
      this.save.cash -= spec.price;
      this.save.unlockedCars.push(style);
      this.save.selectedCar = style;
      this.player.setAppearance(style, cssHexToNumber(this.save.paintColor));
      writeSave(this.save);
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
    this.player.setAppearance(this.save.selectedCar, cssHexToNumber(this.save.paintColor));
    writeSave(this.save);
    this.pushHud();
  }

  public trackJob(id: string | null): void {
    if (!this.ready) return;
    this.sound.unlock();
    this.jobBoard.trackOffer(id);
    this.pushHud();
  }

  public abandonJob(): void {
    if (!this.ready) return;
    if (this.jobBoard.abandonActiveJob()) {
      this.traffic.clearSprintTrain();
      this.showToast('Job abandoned — back to Free Roam.', 'info', 2.2);
      this.pushHud();
    }
  }

  public toggleLeftSignal(): void {
    if (this.phase !== 'roaming' || !this.ready) return;
    this.sound.unlock();
    this.player.toggleLeftSignal();
    this.sound.playBlinkerClick();
  }

  public toggleRightSignal(): void {
    if (this.phase !== 'roaming' || !this.ready) return;
    this.sound.unlock();
    this.player.toggleRightSignal();
    this.sound.playBlinkerClick();
  }

  public setTouchInput(
    control: 'throttle' | 'brake' | 'steerLeft' | 'steerRight' | 'handbrake',
    pressed: boolean,
  ): void {
    if (pressed) this.sound.unlock();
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
    this.keys.add(code);
    this.sound.unlock();

    if (code === 'Enter' && this.phase === 'title' && this.ready) {
      this.startFreeRoam();
      return;
    }

    if (code === 'KeyM') {
      this.toggleMute();
      return;
    }

    if (this.phase !== 'roaming') return;
    if (code === 'KeyC') this.toggleCamera();
    else if (code === 'KeyQ') this.toggleLeftSignal();
    else if (code === 'KeyE') this.toggleRightSignal();
    else if (code === 'KeyT') this.toggleTraffic();
    else if (code === 'KeyP') this.togglePolice();
    else if (code === 'KeyX') this.abandonJob();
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

    return {
      throttleAmount: Math.max(kThrottle, gp.throttleAmount),
      brakeAmount: Math.max(kBrake, gp.brakeAmount),
      steerAxis: Math.abs(gp.steerAxis) > Math.abs(kSteer) ? gp.steerAxis : kSteer,
      handbrake: this.keys.has('Space') || this.touchState.handbrake || gp.handbrake,
      horn: this.keys.has('KeyH') || gp.horn,
      signalLeft: this.player.signalLeft,
      signalRight: this.player.signalRight,
    };
  }

  private showToast(text: string, tone: 'info' | 'good' | 'warn' | 'bad', duration = 3.2): void {
    this.toastText = text;
    this.toastTone = tone;
    this.toastTimer = duration;
  }

  private snapCameraToChase(): void {
    const fwd = this.player.getForwardVector();
    this.camPos.set(
      this.player.x - fwd.x * 10.6,
      5.2,
      this.player.z - fwd.z * 10.6,
    );
    this.camLook.set(
      this.player.x + fwd.x * 9.0,
      1.7,
      this.player.z + fwd.z * 9.0,
    );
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

    const speedRatio = Math.min(1, this.player.getSpeedMph() / 58);

    if (this.cameraMode === 'overhead') {
      const targetPos = new THREE.Vector3(this.player.x, 145, this.player.z + 44);
      const targetLook = new THREE.Vector3(this.player.x, 0, this.player.z);
      const lerp = 1 - Math.exp(-5.0 * dt);
      this.camPos.lerp(targetPos, lerp);
      this.camLook.lerp(targetLook, lerp);
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camera.fov += (54 - this.camera.fov) * lerp;
      this.camera.updateProjectionMatrix();
    } else {
      const fwd = this.player.getForwardVector();
      const camDist = 10.4 + speedRatio * 2.4;
      const camHeight = 4.9 + speedRatio * 0.7;

      const targetPos = new THREE.Vector3(
        this.player.x - fwd.x * camDist,
        camHeight,
        this.player.z - fwd.z * camDist,
      );
      const targetLook = new THREE.Vector3(
        this.player.x + fwd.x * (8.5 + speedRatio * 3.0),
        1.65,
        this.player.z + fwd.z * (8.5 + speedRatio * 3.0),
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
    if (this.phase === 'roaming' && this.currentSurface === 'grass' && this.player.getSpeedMph() > 2.5) {
      jitter += 0.08;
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

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - dt);
      this.effects.updateParticles(dt * 0.25);
      this.updateCamera(dt);
      this.renderer.render(this.scene, this.camera);
      this.rafId = requestAnimationFrame(this.loop);
      return;
    }

    const gp = this.gamepad.poll();
    if (gp.resetShift && this.ready) {
      if (this.phase === 'title') this.startFreeRoam();
      else this.respawnAtTown();
    }
    if (this.phase === 'roaming') {
      if (gp.toggleLeftSignal) this.toggleLeftSignal();
      if (gp.toggleRightSignal) this.toggleRightSignal();
      if (gp.toggleCamera) this.toggleCamera();
    }

    if (this.phase === 'roaming') {
      const input = this.getInput(gp);
      const vehRes = this.player.update(dt, input, this.world);
      this.currentSurface = vehRes.surface;
      this.world.updateShadowFollow(this.player.x, this.player.z);

      if (input.horn) {
        this.sound.unlock();
        this.traffic.scatterCowsNear(this.player.x, this.player.z, 36);
      }
      this.sound.updateHorn(input.horn);
      this.sound.updateTireScreech(vehRes.skidIntensity);

      if (vehRes.impactIntensity > 0.2) {
        this.sound.playImpact(vehRes.impactIntensity, vehRes.hitSolid);
        this.gamepad.rumble(vehRes.impactIntensity * 0.85, vehRes.impactIntensity * 0.45, 160);
        if (vehRes.hitSolid) {
          this.effects.spawnSparks(vehRes.impactX, 0.85, vehRes.impactZ, 12);
          this.shakeIntensity = Math.max(this.shakeIntensity, vehRes.impactIntensity * 0.42);
          this.jobBoard.notifyBump();
        }
      }
      if (vehRes.blinkerClick) this.sound.playBlinkerClick(vehRes.blinkerClick === 'on');

      const pvx = Math.sin(this.player.heading) * this.player.speed;
      const pvz = Math.cos(this.player.heading) * this.player.speed;
      const knockedKinds = this.effects.updateKnockableProps(
        dt,
        this.world.knockableProps,
        this.player.x,
        this.player.z,
        pvx,
        pvz,
        this.player.speed,
      );
      if (knockedKinds.length > 0) {
        const first = knockedKinds[0];
        this.sound.playPropHit(first);
        this.player.scrubSpeed(first === 'cone' ? 0.97 : 0.91);
        this.shakeIntensity = Math.max(this.shakeIntensity, first === 'cone' ? 0.14 : 0.28);
        this.jobBoard.notifyBump();
      }

      const speedMph = this.player.getSpeedMph();
      if (vehRes.surface === 'grass' && speedMph > 1.8) {
        this.dirtEmitTimer += dt;
        if (this.dirtEmitTimer >= 0.05) {
          this.dirtEmitTimer = 0;
          this.effects.spawnDirtClods(vehRes.rearLeftX, vehRes.rearLeftZ, pvx, pvz);
          this.effects.spawnDirtClods(vehRes.rearRightX, vehRes.rearRightZ, pvx, pvz);
        }
      }

      this.sound.updateOffRoadRumble(vehRes.surface, speedMph);
      if (vehRes.surface === 'grass' && speedMph > 4.0) {
        this.gamepad.rumble(0.16, 0.25, 95, 140);
      }

      this.traffic.update(
        dt,
        this.player,
        this.world,
        this.sound,
        {
          onBump: () => {
            this.jobBoard.notifyBump();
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

      const rail = this.traffic.getRailStatus();
      const jobEvt = this.jobBoard.update(
        {
          dt,
          playerX: this.player.x,
          playerZ: this.player.z,
          playerSpeedMph: speedMph,
          railGateDown: rail.gateDown,
          railSprintCountdown: rail.sprintCountdown,
          railCrossingX: rail.crossingX,
        },
        this.player.heading,
        true,
      );

      if (jobEvt.event === 'started') {
        this.sound.playPickupChime();
        if (jobEvt.offer.kind === 'depot_sprint') {
          const lead = jobEvt.offer.bonusTimeSec ?? 32;
          this.traffic.scheduleSprintTrain(lead);
          this.showToast(`DEPOT SPRINT! Beat the train across US-89 (${lead}s)!`, 'warn', 4.6);
        } else if (jobEvt.offer.kind === 'fragile') {
          this.showToast(`FRAGILE CARGO: Easy does it to ${jobEvt.offer.dropoff.name}!`, 'warn', 4.2);
        } else {
          this.showToast(`COURIER RUN: Deliver to ${jobEvt.offer.dropoff.name}!`, 'warn', 4.0);
        }
        this.pushHud();
      } else if (jobEvt.event === 'completed') {
        const res = jobEvt.result;
        this.save.cash += res.totalPay;
        this.save.completedJobs += 1;
        writeSave(this.save);
        this.sound.playDropoffChime();
        if (res.kind === 'depot_sprint') {
          this.traffic.clearSprintTrain();
        }
        this.showToast(
          `${res.title.toUpperCase()} DONE! +$${res.totalPay} ($${res.basePay} • ${res.bonusLabel})`,
          'good',
          4.8,
        );
        this.pushHud();
      }

      this.sound.updateEngine(speedMph, input.throttleAmount, true);
      this.sound.updateSiren(
        dt,
        this.traffic.warrantActive,
        this.traffic.getNearestChaseDistance(this.player.x, this.player.z),
      );
    } else {
      this.world.updateShadowFollow(this.world.map.meta.signal.x, this.world.map.meta.signal.z);
      this.traffic.update(
        dt,
        this.player,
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
          playerX: this.player.x,
          playerZ: this.player.z,
          playerSpeedMph: 0,
          railGateDown: false,
          railSprintCountdown: 0,
          railCrossingX: this.world.map.meta.railCrossing.x,
        },
        this.player.heading,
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
    const limit = this.world.getSpeedLimit(this.player.x, this.player.z);
    const speedMph = this.player.getSpeedMph();
    const gear: 'P' | 'D' | 'R' =
      this.player.speed < -0.2 ? 'R' : this.player.speed > 0.2 ? 'D' : 'P';
    const spec = getVehicleSpec(this.save.selectedCar);

    this.onHudUpdate({
      phase: this.phase,
      cameraMode: this.cameraMode,
      muted: this.sound.isMuted(),
      cash: this.save.cash,
      completedJobs: this.save.completedJobs,
      trafficEnabled: this.save.trafficEnabled,
      policeEnabled: this.save.policeEnabled,
      selectedCar: this.save.selectedCar,
      selectedCarName: spec.name,
      paintColor: this.save.paintColor,
      garageCars: this.buildGarageSnapshot(),
      speedMph,
      speedLimitMph: limit,
      speeding: speedMph > limit + 5,
      gear,
      zoneLabel: this.world.getZoneLabel(this.player.x, this.player.z),
      surface: this.currentSurface,
      signalLeft: this.player.signalLeft,
      signalRight: this.player.signalRight,
      signalBlinkOn: this.player.signalBlinkOn,
      warrantActive: this.traffic.warrantActive,
      warrantProgress: this.traffic.catchProgress,
      pendingFine: this.traffic.pendingFine,
      pendingReason: this.traffic.pendingReason,
      activeJob: this.jobBoard.getActiveHud(this.player.x, this.player.z),
      availableJobs: this.jobBoard.getOfferSummaries(this.player.x, this.player.z),
      toastText: this.toastText,
      toastTone: this.toastTone,
      toastVisible: this.toastTimer > 0 && this.toastText.length > 0,
      playerX: this.player.x,
      playerZ: this.player.z,
      playerHeading: this.player.heading,
      chasingCops: this.traffic.getChasingCopPositions(),
      gamepadConnected: this.gamepad.connected,
    });
  }
}
