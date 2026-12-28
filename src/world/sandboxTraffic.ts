import * as THREE from 'three';
import { createGateStripeTexture } from '../textures';
import { ActivePlayerActor } from '../types';
import { CityMapData } from './mapTypes';
import { CityWorld } from './montpelierMap';
import { SoundEngine } from '../audio/soundEngine';
import { buildSculptedVehicle, VehicleStyle } from '../vehicles/carBuilder';

export interface SandboxTrafficCallbacks {
  onBump(source: 'traffic' | 'cow' | 'pedestrian' | 'gate' | 'train'): void;
  onPoliceCitation(fine: number, reason: string): void;
  onEvaded(): void;
  onSpark(x: number, y: number, z: number, count: number): void;
  onDust(x: number, y: number, z: number, count: number): void;
  onHitStop(seconds: number): void;
  onShake(amount: number): void;
}

export type RailCrossingPhase = 'IDLE' | 'WARNING' | 'DOWN' | 'CLEARING';

function makeSimpleCarMesh(
  bodyColor: number,
  options?: {
    style?: VehicleStyle;
    isHearse?: boolean;
    isCop?: boolean;
    headlights?: boolean;
    hazards?: boolean;
  },
): {
  group: THREE.Group;
  hazardMats: THREE.MeshStandardMaterial[];
  redBarMat?: THREE.MeshStandardMaterial;
  blueBarMat?: THREE.MeshStandardMaterial;
  beaconGroup?: THREE.Group;
} {
  const style: VehicleStyle = options?.isHearse
    ? 'hearse'
    : options?.isCop
      ? 'cop'
      : options?.style ?? 'sedan';
  const built = buildSculptedVehicle({
    style,
    bodyColor,
    headlightBeams: Boolean(options?.headlights),
    hazards: Boolean(options?.hazards),
  });
  return {
    group: built.group,
    hazardMats: built.hazardMats,
    redBarMat: built.redBarMat,
    blueBarMat: built.blueBarMat,
    beaconGroup: built.beaconGroup,
  };
}

interface RoundaboutCar {
  mesh: THREE.Group;
  alpha: number;
  speed: number;
}

interface GateArm {
  pivot: THREE.Group;
  postX: number;
  postZ: number;
  broken: boolean;
  brokenTiltY: number;
}

interface CowEntity {
  group: THREE.Group;
  legs: THREE.Mesh[];
  homeX: number;
  homeZ: number;
  axis: 'x' | 'z';
  offset: number;
  dir: number;
  speed: number;
  waitTimer: number;
  walkPhase: number;
  hitCooldown: number;
  state: 'roaming' | 'airborne' | 'recovering';
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  landedOnce: boolean;
  recoverTimer: number;
}

interface CopEntity {
  group: THREE.Group;
  redMat: THREE.MeshStandardMaterial;
  blueMat: THREE.MeshStandardMaterial;
  homeX: number;
  homeZ: number;
  homeHeading: number;
  x: number;
  z: number;
  heading: number;
  speed: number;
  radarDirX: number;
  radarDirZ: number;
  chasing: boolean;
  returning: boolean;
}

export class SandboxTrafficManager {
  private trafficEnabled = true;
  private policeEnabled = false;

  // 1. Roundabout CCW cars (Canyon Rd & 4th St)
  private readonly rbCars: RoundaboutCar[] = [];
  private readonly rbCenterX: number;
  private readonly rbCenterZ: number;
  private readonly rbInnerR: number;
  private readonly rbOuterR: number;
  private readonly rbLaneR: number;
  private rbBumpCooldown = 0;

  // 2. At-Grade Railroad Crossing & Freight Train (4-phase + Depot Sprint sync)
  private readonly rcX: number;
  private readonly rcZ: number;
  private readonly railAngle: number;
  private readonly roadAngle: number;
  private readonly railDirX: number;
  private readonly railDirZ: number;
  private readonly gates: GateArm[] = [];
  private readonly lampMats: THREE.MeshStandardMaterial[] = [];
  private readonly trainGroup = new THREE.Group();
  private railPhase: RailCrossingPhase = 'IDLE';
  private railPhaseTimer = 2.0;
  private sprintActive = false;
  private sprintCountdown = 0;
  private flashClock = 0;
  private trainPos = -280;
  private trainBellTimer = 0;
  private trainHornPlayed = false;
  private trainBumpCooldown = 0;
  private gatesDownAmount = 0;

  // 3. 4th & Washington Traffic Signal + Funeral/Town Convoy
  private readonly sigX: number;
  private readonly sigZ: number;
  private readonly sigAngle: number;
  private readonly funeralCars: {
    group: THREE.Group;
    hazardMats: THREE.MeshStandardMaterial[];
    beaconGroup?: THREE.Group;
    offset: number;
  }[] = [];
  private funeralLeadOffset = -60;
  private funeralHazardTimer = 0;
  private funeralHazardOn = false;
  private funeralBumpCooldown = 0;
  private signalTimer = 0;
  private readonly nsLights: { red: THREE.MeshStandardMaterial; yel: THREE.MeshStandardMaterial; grn: THREE.MeshStandardMaterial }[] = [];
  private readonly ewLights: { red: THREE.MeshStandardMaterial; yel: THREE.MeshStandardMaterial; grn: THREE.MeshStandardMaterial }[] = [];

  // 4. Open Range Livestock
  private readonly cows: CowEntity[] = [];

  // 5. White-Cane Pedestrian (downtown crosswalk)
  private readonly cwX: number;
  private readonly cwZ: number;
  private readonly cwNormX: number;
  private readonly cwNormZ: number;
  private readonly pedGroup = new THREE.Group();
  private pedLeftLeg!: THREE.Mesh;
  private pedRightLeg!: THREE.Mesh;
  private pedCaneArm!: THREE.Group;
  private pedHeldCaneGroup!: THREE.Group;
  private readonly flyingCaneGroup = new THREE.Group();
  private pedState: 'walking' | 'airborne' | 'recovering' = 'walking';
  private pedCrossPos = -9.5;
  private pedX = 0;
  private pedY = 0;
  private pedZ = 0;
  private pedVx = 0;
  private pedVy = 0;
  private pedVz = 0;
  private pedSpinX = 0;
  private pedSpinY = 0;
  private pedSpinZ = 0;
  private pedLandedOnce = false;
  private pedRecoverTimer = 0;
  private pedDir = 1;
  private pedWait = 0;
  private pedPhase = 0;
  private pedBumpCooldown = 0;
  private caneX = 0;
  private caneY = 0;
  private caneZ = 0;
  private caneVx = 0;
  private caneVy = 0;
  private caneVz = 0;
  private caneSpinX = 0;
  private caneSpinY = 0;
  private caneSpinZ = 0;
  private caneBounces = 0;
  private caneSettled = true;

  // 6. Toggleable Police Cruisers
  private readonly cops: CopEntity[] = [];
  public warrantActive = false;
  public catchProgress = 0;
  public pendingFine = 0;
  public pendingReason = '';
  private evadeTimer = 0;
  private graceCooldown = 0;
  private speedViolationCooldown = 0;
  private sirenFlashTimer = 0;
  private sirenFlashState = false;

  constructor(scene: THREE.Scene, map: CityMapData) {
    this.rbCenterX = map.meta.roundabout.x;
    this.rbCenterZ = map.meta.roundabout.z;
    this.rbInnerR = map.meta.roundabout.innerR;
    this.rbOuterR = map.meta.roundabout.outerR;
    this.rbLaneR = (this.rbInnerR + this.rbOuterR) * 0.5;

    this.rcX = map.meta.railCrossing.x;
    this.rcZ = map.meta.railCrossing.z;
    this.railAngle = map.meta.railCrossing.railAngle;
    this.roadAngle = map.meta.railCrossing.roadAngle;
    this.railDirX = Math.sin(this.railAngle);
    this.railDirZ = Math.cos(this.railAngle);

    this.sigX = map.meta.signal.x;
    this.sigZ = map.meta.signal.z;
    this.sigAngle = map.meta.signal.angle;

    this.cwX = map.meta.crosswalk.x;
    this.cwZ = map.meta.crosswalk.z;
    const cwFwdX = Math.sin(map.meta.crosswalk.roadAngle);
    const cwFwdZ = Math.cos(map.meta.crosswalk.roadAngle);
    this.cwNormX = -cwFwdZ;
    this.cwNormZ = cwFwdX;

    this.buildRoundaboutTraffic(scene);
    this.buildRailroadAndTrain(scene);
    this.buildFuneralAndSignal(scene);
    this.buildCattle(scene);
    this.buildWhiteCanePedestrian(scene);
    this.buildPolice(scene, map);

    this.setTrafficEnabled(this.trafficEnabled);
    this.setPoliceEnabled(this.policeEnabled);
  }

  public setTrafficEnabled(enabled: boolean): void {
    this.trafficEnabled = enabled;
    for (const car of this.rbCars) car.mesh.visible = enabled;
    for (const c of this.funeralCars) c.group.visible = enabled;
    for (const cow of this.cows) cow.group.visible = enabled;
    this.pedGroup.visible = enabled;
    if (!enabled) {
      this.flyingCaneGroup.visible = false;
    }
  }

  public setPoliceEnabled(enabled: boolean): void {
    this.policeEnabled = enabled;
    for (const cop of this.cops) {
      cop.group.visible = enabled;
      if (!enabled) {
        cop.chasing = false;
        cop.returning = false;
        cop.x = cop.homeX;
        cop.z = cop.homeZ;
        cop.heading = cop.homeHeading;
        cop.speed = 0;
        cop.group.position.set(cop.x, 0, cop.z);
        cop.group.rotation.y = cop.heading;
        cop.redMat.emissiveIntensity = 0;
        cop.blueMat.emissiveIntensity = 0;
      }
    }
    if (!enabled) {
      this.warrantActive = false;
      this.catchProgress = 0;
      this.pendingFine = 0;
      this.pendingReason = '';
      this.evadeTimer = 0;
    }
  }

  public scheduleSprintTrain(leadSec: number): void {
    this.sprintActive = true;
    this.sprintCountdown = Math.max(6, leadSec);
    this.railPhase = 'IDLE';
    this.railPhaseTimer = 0;
    this.trainPos = -280;
    this.trainHornPlayed = false;
    this.trainBellTimer = 0;
    this.gatesDownAmount = 0;
    for (const g of this.gates) {
      g.broken = false;
      g.brokenTiltY = 0;
      g.pivot.rotation.set(0, 0, 0);
    }
    this.trainGroup.position.set(
      this.rcX + this.railDirX * this.trainPos,
      0,
      this.rcZ + this.railDirZ * this.trainPos,
    );
  }

  public clearSprintTrain(): void {
    this.sprintActive = false;
    this.sprintCountdown = 0;
  }

  public getRailStatus(): {
    phase: RailCrossingPhase;
    gateDown: boolean;
    sprintCountdown: number;
    crossingX: number;
    crossingZ: number;
  } {
    return {
      phase: this.railPhase,
      gateDown: this.railPhase === 'DOWN' || this.gatesDownAmount > 0.72,
      sprintCountdown: this.sprintCountdown,
      crossingX: this.rcX,
      crossingZ: this.rcZ,
    };
  }

  public reset(): void {
    this.rbBumpCooldown = 0;
    this.railPhase = 'IDLE';
    this.railPhaseTimer = 2.0;
    this.sprintActive = false;
    this.sprintCountdown = 0;
    this.flashClock = 0;
    this.trainPos = -280;
    this.trainHornPlayed = false;
    this.trainBellTimer = 0;
    this.gatesDownAmount = 0;
    this.trainBumpCooldown = 0;
    for (const g of this.gates) {
      g.broken = false;
      g.brokenTiltY = 0;
      g.pivot.rotation.set(0, 0, 0);
    }

    this.funeralLeadOffset = -60;
    this.funeralBumpCooldown = 0;
    this.signalTimer = 0;

    this.pedState = 'walking';
    this.pedCrossPos = -9.5;
    this.pedDir = 1;
    this.pedWait = 0;
    this.pedBumpCooldown = 0;
    this.pedX = this.cwX + this.cwNormX * this.pedCrossPos;
    this.pedY = 0;
    this.pedZ = this.cwZ + this.cwNormZ * this.pedCrossPos;
    this.pedGroup.visible = this.trafficEnabled;
    this.pedGroup.position.set(this.pedX, 0, this.pedZ);
    this.pedGroup.rotation.set(0, 0, 0);
    this.pedCaneArm.rotation.set(0, 0, 0);
    this.pedHeldCaneGroup.visible = true;
    this.flyingCaneGroup.visible = false;
    this.caneSettled = true;

    for (const cow of this.cows) {
      cow.state = 'roaming';
      cow.y = 0;
      cow.vx = 0;
      cow.vy = 0;
      cow.vz = 0;
      cow.spinX = 0;
      cow.spinY = 0;
      cow.spinZ = 0;
      cow.landedOnce = false;
      cow.recoverTimer = 0;
      cow.hitCooldown = 0;
      cow.group.visible = this.trafficEnabled;
      cow.group.rotation.set(0, 0, 0);
    }

    this.warrantActive = false;
    this.catchProgress = 0;
    this.pendingFine = 0;
    this.pendingReason = '';
    this.evadeTimer = 0;
    this.graceCooldown = 0;
    this.speedViolationCooldown = 0;
    for (const cop of this.cops) {
      cop.chasing = false;
      cop.returning = false;
      cop.x = cop.homeX;
      cop.z = cop.homeZ;
      cop.heading = cop.homeHeading;
      cop.speed = 0;
      cop.group.visible = this.policeEnabled;
      cop.group.position.set(cop.x, 0, cop.z);
      cop.group.rotation.y = cop.heading;
      cop.redMat.emissiveIntensity = 0;
      cop.blueMat.emissiveIntensity = 0;
    }
  }

  public getNearestChaseDistance(px: number, pz: number): number {
    if (!this.policeEnabled) return 999;
    let best = 999;
    for (const cop of this.cops) {
      if (!cop.chasing) continue;
      best = Math.min(best, Math.hypot(cop.x - px, cop.z - pz));
    }
    return best;
  }

  public getChasingCopPositions(): { x: number; z: number }[] {
    if (!this.policeEnabled) return [];
    const out: { x: number; z: number }[] = [];
    for (const cop of this.cops) {
      if (cop.chasing) out.push({ x: cop.x, z: cop.z });
    }
    return out;
  }

  /** Honking near Open Range cattle makes them scamper out of the road! */
  public scatterCowsNear(px: number, pz: number, radius = 34): void {
    if (!this.trafficEnabled) return;
    for (const cow of this.cows) {
      if (cow.state !== 'roaming') continue;
      if (Math.hypot(cow.x - px, cow.z - pz) <= radius) {
        cow.waitTimer = 0;
        const delta = cow.axis === 'x' ? cow.x - px : cow.z - pz;
        cow.dir = delta >= 0 ? 1 : -1;
        cow.offset += cow.dir * 0.24;
      }
    }
  }

  public triggerStoryHeat(px: number, pz: number, reason: string): void {
    if (!this.policeEnabled) {
      this.setPoliceEnabled(true);
    }
    this.graceCooldown = 0;
    this.triggerPoliceChase(px, pz, 60, reason);
  }

  public clearStoryHeat(restorePoliceEnabled: boolean): void {
    for (const cop of this.cops) {
      if (cop.chasing) {
        cop.chasing = false;
        cop.returning = true;
      }
    }
    this.warrantActive = false;
    this.catchProgress = 0;
    this.pendingFine = 0;
    this.pendingReason = '';
    this.evadeTimer = 0;
    if (!restorePoliceEnabled) {
      this.setPoliceEnabled(false);
    }
  }

  private triggerPoliceChase(px: number, pz: number, fine: number, reason: string): void {
    if (!this.policeEnabled || this.graceCooldown > 0) return;
    let nearest: CopEntity | null = null;
    let bestDist = Infinity;
    for (const cop of this.cops) {
      const d = Math.hypot(cop.x - px, cop.z - pz);
      if (d < bestDist) {
        bestDist = d;
        nearest = cop;
      }
    }
    if (nearest) {
      nearest.chasing = true;
      nearest.returning = false;
      this.warrantActive = true;
      this.evadeTimer = 0;
      this.pendingFine = Math.min(75, Math.max(this.pendingFine, fine));
      this.pendingReason = reason;
    }
  }

  private buildRoundaboutTraffic(scene: THREE.Scene): void {
    const specs: { color: number; style: VehicleStyle }[] = [
      { color: 0x2a9d8f, style: 'sedan' },
      { color: 0xc97b32, style: 'pickup' },
      { color: 0x457b9d, style: 'suv' },
      { color: 0xdcb957, style: 'sedan' },
    ];
    for (let i = 0; i < specs.length; i++) {
      const alpha = (i * Math.PI) / 2 + 0.35;
      const { group } = makeSimpleCarMesh(specs[i].color, { style: specs[i].style });
      scene.add(group);
      this.rbCars.push({ mesh: group, alpha, speed: 6.8 });
    }
    this.syncRoundaboutCars();
  }

  private syncRoundaboutCars(): void {
    for (const car of this.rbCars) {
      car.mesh.position.set(
        this.rbCenterX + this.rbLaneR * Math.cos(car.alpha),
        0,
        this.rbCenterZ - this.rbLaneR * Math.sin(car.alpha),
      );
      car.mesh.rotation.y = car.alpha + Math.PI;
    }
  }

  private buildRailroadAndTrain(scene: THREE.Scene): void {
    const gateTex = createGateStripeTexture();
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x4c5258, metalness: 0.6, roughness: 0.4 });
    const gateMat = new THREE.MeshStandardMaterial({ map: gateTex, roughness: 0.5 });

    const roadFwdX = Math.sin(this.roadAngle);
    const roadFwdZ = Math.cos(this.roadAngle);
    const roadRightX = -roadFwdZ;
    const roadRightZ = roadFwdX;

    const sideConfigs = [
      {
        gx: this.rcX - roadFwdX * 8.0 + roadRightX * 8.4,
        gz: this.rcZ - roadFwdZ * 8.0 + roadRightZ * 8.4,
        yaw: this.roadAngle + Math.PI,
      },
      {
        gx: this.rcX + roadFwdX * 8.0 - roadRightX * 8.4,
        gz: this.rcZ + roadFwdZ * 8.0 - roadRightZ * 8.4,
        yaw: this.roadAngle,
      },
    ];

    for (const cfg of sideConfigs) {
      const rig = new THREE.Group();
      rig.position.set(cfg.gx, 0, cfg.gz);
      rig.rotation.y = cfg.yaw;

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 4.4, 8), poleMat);
      mast.position.y = 2.2;
      mast.castShadow = true;
      rig.add(mast);

      for (const lx of [-0.55, 0.55]) {
        const housing = new THREE.Mesh(
          new THREE.CylinderGeometry(0.36, 0.36, 0.24, 12),
          new THREE.MeshStandardMaterial({ color: 0x1a1a1a }),
        );
        housing.rotation.z = Math.PI / 2;
        housing.rotation.y = Math.PI / 2;
        housing.position.set(lx, 3.25, 0.22);
        rig.add(housing);

        const lm = new THREE.MeshStandardMaterial({
          color: 0x420c0c,
          emissive: 0xff1111,
          emissiveIntensity: 0,
        });
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), lm);
        bulb.position.set(lx, 3.25, 0.36);
        rig.add(bulb);
        this.lampMats.push(lm);
      }

      const pivot = new THREE.Group();
      pivot.position.set(0, 1.35, 0.28);
      const armMesh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 8.2, 0.14), gateMat);
      armMesh.position.set(0, 4.1, 0);
      armMesh.castShadow = true;
      pivot.add(armMesh);
      rig.add(pivot);

      this.gates.push({
        pivot,
        postX: cfg.gx,
        postZ: cfg.gz,
        broken: false,
        brokenTiltY: 0,
      });

      scene.add(rig);
    }

    // 6-car 3D Union Pacific freight train
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x222529, metalness: 0.7, roughness: 0.4 });
    const makeBogies = (carGroup: THREE.Group, len: number) => {
      for (const bz of [-len * 0.34, len * 0.34]) {
        for (const bx of [-1.25, 1.25]) {
          const w = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.35, 10), wheelMat);
          w.rotation.z = Math.PI / 2;
          w.position.set(bx, 0.58, bz);
          carGroup.add(w);
        }
      }
    };

    const loco = new THREE.Group();
    const locoBody = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 3.1, 14),
      new THREE.MeshStandardMaterial({ color: 0xe6b800, roughness: 0.45 }),
    );
    locoBody.position.y = 2.4;
    locoBody.castShadow = true;
    const locoStripe = new THREE.Mesh(
      new THREE.BoxGeometry(3.26, 0.65, 14.05),
      new THREE.MeshStandardMaterial({ color: 0xc1121f, roughness: 0.5 }),
    );
    locoStripe.position.y = 1.65;
    const locoCab = new THREE.Mesh(
      new THREE.BoxGeometry(3.18, 1.4, 4.2),
      new THREE.MeshStandardMaterial({ color: 0x4f555c, roughness: 0.4 }),
    );
    locoCab.position.set(0, 4.1, 2.4);
    locoCab.castShadow = true;
    const locoLight = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0b3, emissiveIntensity: 3.0 }),
    );
    locoLight.position.set(0, 3.1, 7.15);
    loco.add(locoBody, locoStripe, locoCab, locoLight);
    makeBogies(loco, 14);
    this.trainGroup.add(loco);

    const freightColors = [0x9e3b2f, 0x3b6073, 0xc97b2c, 0x4f6d46];
    for (let i = 0; i < 4; i++) {
      const car = new THREE.Group();
      car.position.z = -(i + 1) * 15.8;
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(3.1, 3.4, 14.2),
        new THREE.MeshStandardMaterial({ color: freightColors[i], roughness: 0.68 }),
      );
      box.position.y = 2.55;
      box.castShadow = true;
      car.add(box);
      makeBogies(car, 14.2);
      this.trainGroup.add(car);
    }

    const caboose = new THREE.Group();
    caboose.position.z = -5 * 15.8;
    const cbBody = new THREE.Mesh(
      new THREE.BoxGeometry(3.0, 2.8, 11.5),
      new THREE.MeshStandardMaterial({ color: 0xc1121f, roughness: 0.55 }),
    );
    cbBody.position.y = 2.25;
    cbBody.castShadow = true;
    const cupola = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 1.2, 3.4),
      new THREE.MeshStandardMaterial({ color: 0xa40f19, roughness: 0.55 }),
    );
    cupola.position.y = 4.1;
    caboose.add(cbBody, cupola);
    makeBogies(caboose, 11.5);
    this.trainGroup.add(caboose);

    this.trainGroup.rotation.y = this.railAngle;
    this.trainGroup.position.set(
      this.rcX + this.railDirX * this.trainPos,
      0,
      this.rcZ + this.railDirZ * this.trainPos,
    );
    scene.add(this.trainGroup);
  }

  private buildFuneralAndSignal(scene: THREE.Scene): void {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b4046, metalness: 0.6, roughness: 0.45 });
    const makeSignalHead = (parent: THREE.Group, x: number, y: number, z: number, yaw: number, isNS: boolean) => {
      const head = new THREE.Group();
      head.position.set(x, y, z);
      head.rotation.y = yaw;
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.25, 0.55), new THREE.MeshStandardMaterial({ color: 0x1e2124 }));
      head.add(box);
      const red = new THREE.MeshStandardMaterial({ color: 0x330808, emissive: 0xff1e1e, emissiveIntensity: 0 });
      const yel = new THREE.MeshStandardMaterial({ color: 0x332c08, emissive: 0xffd000, emissiveIntensity: 0 });
      const grn = new THREE.MeshStandardMaterial({ color: 0x083316, emissive: 0x1cff64, emissiveIntensity: 0 });
      const lR = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), red);
      lR.position.set(0, 0.68, 0.25);
      const lY = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), yel);
      lY.position.set(0, 0, 0.25);
      const lG = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), grn);
      lG.position.set(0, -0.68, 0.25);
      head.add(lR, lY, lG);
      parent.add(head);
      if (isNS) this.nsLights.push({ red, yel, grn });
      else this.ewLights.push({ red, yel, grn });
    };

    const gantry = new THREE.Group();
    gantry.position.set(this.sigX, 0, this.sigZ);
    gantry.rotation.y = this.sigAngle - Math.PI / 2;
    for (const [px, pz] of [[-8.6, -8.6], [8.6, 8.6]]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 7.2, 8), poleMat);
      pole.position.set(px, 3.6, pz);
      pole.castShadow = true;
      gantry.add(pole);
    }
    const bar1 = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 17.5, 8), poleMat);
    bar1.position.set(0, 6.8, -8.6);
    bar1.rotation.z = Math.PI / 2;
    const bar2 = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 17.5, 8), poleMat);
    bar2.position.set(0, 6.8, 8.6);
    bar2.rotation.z = Math.PI / 2;
    gantry.add(bar1, bar2);

    makeSignalHead(gantry, 2.2, 6.2, -8.6, 0, true);
    makeSignalHead(gantry, -2.2, 6.2, 8.6, Math.PI, true);
    makeSignalHead(gantry, 8.6, 6.2, 2.2, -Math.PI / 2, false);
    makeSignalHead(gantry, -8.6, 6.2, -2.2, Math.PI / 2, false);
    scene.add(gantry);

    // 4-car dark convoy rolling Eastbound across 4th & Washington
    for (let i = 0; i < 4; i++) {
      const isHearse = i === 0;
      const { group, hazardMats, beaconGroup } = makeSimpleCarMesh(isHearse ? 0x16181c : 0x202329, {
        isHearse,
        headlights: true,
        hazards: true,
      });
      group.rotation.y = this.sigAngle;
      scene.add(group);
      this.funeralCars.push({ group, hazardMats, beaconGroup, offset: -i * 9.8 });
    }
  }

  private buildCattle(scene: THREE.Scene): void {
    const cowDefs: [number, number, 'x' | 'z', number][] = [
      [625, 0, 'z', 3.4],
      [690, 0, 'z', 2.9],
      [780, 0, 'z', 3.2],
      [520, -370, 'z', 3.1],
      [-620, 0, 'z', 3.3],
      [0, 590, 'x', 3.4],
      [0, 680, 'x', 2.8],
      [0, -610, 'x', 3.0],
    ];
    const coatColors = [0x4a2f1d, 0xf2efe9, 0x262423, 0x6b3f22, 0xebe6db, 0x3b281c, 0xf4f1ea, 0x5c3721];

    cowDefs.forEach(([hx, hz, axis, speed], idx) => {
      const g = new THREE.Group();
      const coatMat = new THREE.MeshStandardMaterial({ color: coatColors[idx], roughness: 0.9 });
      const spotMat = new THREE.MeshStandardMaterial({ color: 0x222020, roughness: 0.9 });
      const hornMat = new THREE.MeshStandardMaterial({ color: 0xe3d6b8, roughness: 0.7 });

      const body = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.0, 2.25), coatMat);
      body.position.y = 1.15;
      body.castShadow = true;
      g.add(body);

      if (idx % 2 === 1) {
        const spot = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.55, 0.75), spotMat);
        spot.position.set(0, 1.25, 0.15);
        g.add(spot);
      }

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.65, 0.75), coatMat);
      head.position.set(0, 1.45, 1.38);
      head.castShadow = true;
      g.add(head);

      for (const hxOff of [-0.36, 0.36]) {
        const horn = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.36, 6), hornMat);
        horn.position.set(hxOff, 1.82, 1.35);
        horn.rotation.z = hxOff > 0 ? -0.6 : 0.6;
        g.add(horn);
      }

      const legs: THREE.Mesh[] = [];
      for (const [lx, lz] of [[-0.36, 0.72], [0.36, 0.72], [-0.36, -0.72], [0.36, -0.72]]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.8, 0.24), coatMat);
        leg.position.set(lx, 0.4, lz);
        leg.castShadow = true;
        g.add(leg);
        legs.push(leg);
      }

      scene.add(g);
      this.cows.push({
        group: g,
        legs,
        homeX: hx,
        homeZ: hz,
        axis,
        offset: (idx % 2 === 0 ? -1 : 1) * 5.5,
        dir: idx % 2 === 0 ? 1 : -1,
        speed,
        waitTimer: idx * 0.6,
        walkPhase: idx,
        hitCooldown: 0,
        state: 'roaming',
        x: hx,
        y: 0,
        z: hz,
        vx: 0,
        vy: 0,
        vz: 0,
        spinX: 0,
        spinY: 0,
        spinZ: 0,
        landedOnce: false,
        recoverTimer: 0,
      });
    });
  }

  private buildWhiteCanePedestrian(scene: THREE.Scene): void {
    const jacketMat = new THREE.MeshStandardMaterial({ color: 0x2b6cb0, roughness: 0.7 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x2d3748, roughness: 0.85 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xf1c29b, roughness: 0.7 });
    const caneMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.25 });
    const tipMat = new THREE.MeshStandardMaterial({ color: 0xe62020, emissive: 0xe62020, emissiveIntensity: 0.5 });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.92, 0.38), jacketMat);
    torso.position.y = 1.32;
    torso.castShadow = true;
    this.pedGroup.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), skinMat);
    head.position.y = 2.08;
    head.castShadow = true;
    this.pedGroup.add(head);

    this.pedLeftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.86, 0.24), pantsMat);
    this.pedLeftLeg.position.set(0.18, 0.43, 0);
    this.pedRightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.86, 0.24), pantsMat);
    this.pedRightLeg.position.set(-0.18, 0.43, 0);
    this.pedGroup.add(this.pedLeftLeg, this.pedRightLeg);

    this.pedCaneArm = new THREE.Group();
    this.pedCaneArm.position.set(-0.42, 1.38, 0.15);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.65, 0.2), jacketMat);
    arm.position.set(0, -0.22, 0.18);
    arm.rotation.x = -0.65;
    this.pedHeldCaneGroup = new THREE.Group();
    const cane = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.05, 8), caneMat);
    cane.position.set(0, -0.82, 0.98);
    cane.rotation.x = -0.92;
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.34, 8), tipMat);
    tip.position.set(0, -1.32, 1.64);
    tip.rotation.x = -0.92;
    this.pedHeldCaneGroup.add(cane, tip);
    this.pedCaneArm.add(arm, this.pedHeldCaneGroup);
    this.pedGroup.add(this.pedCaneArm);

    this.pedX = this.cwX + this.cwNormX * this.pedCrossPos;
    this.pedZ = this.cwZ + this.cwNormZ * this.pedCrossPos;
    this.pedGroup.position.set(this.pedX, 0, this.pedZ);
    scene.add(this.pedGroup);

    const flyShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.05, 8), caneMat);
    const flyTip = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.36, 8), tipMat);
    flyTip.position.y = 1.02;
    this.flyingCaneGroup.add(flyShaft, flyTip);
    this.flyingCaneGroup.visible = false;
    scene.add(this.flyingCaneGroup);
  }

  private buildPolice(scene: THREE.Scene, map: CityMapData): void {
    const sig = map.meta.signal;
    const rb = map.meta.roundabout;
    const rc = map.meta.railCrossing;
    const spots: { x: number; z: number; heading: number; rdx: number; rdz: number }[] = [
      { x: sig.x + 14, z: sig.z + 185, heading: Math.PI, rdx: -0.35, rdz: -0.94 },
      { x: rb.x + 115, z: rb.z - 6, heading: Math.PI / 2, rdx: 0.94, rdz: -0.34 },
      { x: sig.x + 620, z: sig.z + 14, heading: -Math.PI / 2, rdx: -0.94, rdz: -0.34 },
      { x: rc.x + 120, z: rc.z - 14, heading: Math.PI / 2, rdx: 0.94, rdz: 0.34 },
      { x: sig.x - 14, z: sig.z + 500, heading: 0, rdx: 0.34, rdz: 0.94 },
    ];

    for (const s of spots) {
      const { group, redBarMat, blueBarMat } = makeSimpleCarMesh(0x161d29, { isCop: true });
      group.position.set(s.x, 0, s.z);
      group.rotation.y = s.heading;
      scene.add(group);
      this.cops.push({
        group,
        redMat: redBarMat!,
        blueMat: blueBarMat!,
        homeX: s.x,
        homeZ: s.z,
        homeHeading: s.heading,
        x: s.x,
        z: s.z,
        heading: s.heading,
        speed: 0,
        radarDirX: s.rdx,
        radarDirZ: s.rdz,
        chasing: false,
        returning: false,
      });
    }
  }

  public update(
    dt: number,
    player: ActivePlayerActor,
    world: CityWorld,
    sound: SoundEngine,
    callbacks: SandboxTrafficCallbacks,
    activePlayer = true,
  ): void {
    this.graceCooldown = Math.max(0, this.graceCooldown - dt);
    this.rbBumpCooldown = Math.max(0, this.rbBumpCooldown - dt);
    this.trainBumpCooldown = Math.max(0, this.trainBumpCooldown - dt);
    this.funeralBumpCooldown = Math.max(0, this.funeralBumpCooldown - dt);
    this.pedBumpCooldown = Math.max(0, this.pedBumpCooldown - dt);
    this.speedViolationCooldown = Math.max(0, this.speedViolationCooldown - dt);

    this.updateSignal(dt);
    this.updateRailroad(dt, player, sound, callbacks, activePlayer);

    if (this.trafficEnabled) {
      this.updateRoundabout(dt, player, sound, callbacks, activePlayer);
      this.updateFuneralConvoy(dt, player, sound, callbacks, activePlayer);
      this.updateCattle(dt, player, sound, callbacks, activePlayer);
      this.updatePedestrian(dt, player, sound, callbacks, activePlayer);
    }

    if (this.policeEnabled && activePlayer) {
      this.updatePolice(dt, player, world, callbacks);
    }
  }

  private updateSignal(dt: number): void {
    this.signalTimer = (this.signalTimer + dt) % 20;
    const nsState = this.signalTimer < 8 ? 'G' : this.signalTimer < 10 ? 'Y' : 'R';
    const ewState = this.signalTimer < 10 ? 'R' : this.signalTimer < 18 ? 'G' : 'Y';
    const applyState = (
      arr: { red: THREE.MeshStandardMaterial; yel: THREE.MeshStandardMaterial; grn: THREE.MeshStandardMaterial }[],
      st: string,
    ) => {
      for (const h of arr) {
        h.red.emissiveIntensity = st === 'R' ? 2.8 : 0;
        h.yel.emissiveIntensity = st === 'Y' ? 2.8 : 0;
        h.grn.emissiveIntensity = st === 'G' ? 2.8 : 0;
      }
    };
    applyState(this.nsLights, nsState);
    applyState(this.ewLights, ewState);
  }

  private updateRoundabout(
    dt: number,
    player: ActivePlayerActor,
    sound: SoundEngine,
    callbacks: SandboxTrafficCallbacks,
    activePlayer: boolean,
  ): void {
    for (const car of this.rbCars) {
      car.alpha = (car.alpha + (car.speed / this.rbLaneR) * dt) % (Math.PI * 2);
      if (!activePlayer) continue;
      const carX = this.rbCenterX + this.rbLaneR * Math.cos(car.alpha);
      const carZ = this.rbCenterZ - this.rbLaneR * Math.sin(car.alpha);
      const dist = Math.hypot(player.x - carX, player.z - carZ);
      if (dist < 3.4) {
        const nx = (player.x - carX) / Math.max(0.01, dist);
        const nz = (player.z - carZ) / Math.max(0.01, dist);
        player.applyImpulseBounce(nx, nz, 1.5, 0.34);
        sound.playImpact(0.7);
        callbacks.onSpark((player.x + carX) * 0.5, 0.9, (player.z + carZ) * 0.5, 16);
        callbacks.onShake(0.35);
        if (this.rbBumpCooldown <= 0) {
          this.rbBumpCooldown = 1.2;
          callbacks.onBump('traffic');
        }
      }
    }
    this.syncRoundaboutCars();
  }

  private updateRailroad(
    dt: number,
    player: ActivePlayerActor,
    sound: SoundEngine,
    callbacks: SandboxTrafficCallbacks,
    activePlayer: boolean,
  ): void {
    this.flashClock += dt;

    const px = player.x - this.rcX;
    const pz = player.z - this.rcZ;
    const railNormX = -this.railDirZ;
    const railNormZ = this.railDirX;
    const distFromRailLine = Math.abs(px * railNormX + pz * railNormZ);
    const distFromCrossing = Math.hypot(px, pz);

    if (this.sprintActive) {
      this.sprintCountdown = Math.max(0, this.sprintCountdown - dt);
      if (this.railPhase === 'IDLE') {
        this.gatesDownAmount = 0;
        this.trainPos = -280;
        if (this.sprintCountdown <= 4.5) {
          this.railPhase = 'WARNING';
          this.railPhaseTimer = 0;
          if (!this.trainHornPlayed) {
            this.trainHornPlayed = true;
            if (activePlayer) sound.playTrainHorn(distFromCrossing);
          }
        }
      } else if (this.railPhase === 'WARNING') {
        this.railPhaseTimer += dt;
        this.gatesDownAmount = Math.min(1, this.railPhaseTimer / 2.4);
        this.trainPos = -280;
        if (this.sprintCountdown <= 0) {
          this.railPhase = 'DOWN';
          this.railPhaseTimer = 0;
        }
      } else if (this.railPhase === 'DOWN') {
        this.railPhaseTimer += dt;
        this.gatesDownAmount = 1;
        const t = Math.min(1, this.railPhaseTimer / 11.0);
        this.trainPos = -220 + t * 520;
        if (this.railPhaseTimer >= 11.0) {
          this.railPhase = 'CLEARING';
          this.railPhaseTimer = 0;
        }
      } else {
        this.railPhaseTimer += dt;
        this.gatesDownAmount = Math.max(0, 1 - this.railPhaseTimer / 2.0);
        this.trainPos = 320;
        if (this.railPhaseTimer >= 2.5) {
          this.sprintActive = false;
          this.railPhase = 'IDLE';
          this.railPhaseTimer = 0;
          this.gatesDownAmount = 0;
          for (const g of this.gates) {
            g.broken = false;
            g.brokenTiltY = 0;
            g.pivot.rotation.set(0, 0, 0);
          }
        }
      }
    } else {
      this.railPhaseTimer += dt;
      if (this.railPhase === 'IDLE') {
        this.gatesDownAmount = 0;
        this.trainPos = -280;
        this.trainHornPlayed = false;
        if (this.railPhaseTimer >= 18.0) {
          this.railPhase = 'WARNING';
          this.railPhaseTimer = 0;
          if (!this.trainHornPlayed) {
            this.trainHornPlayed = true;
            if (activePlayer) sound.playTrainHorn(distFromCrossing);
          }
        }
      } else if (this.railPhase === 'WARNING') {
        this.gatesDownAmount = Math.min(1, this.railPhaseTimer / 2.4);
        this.trainPos = -280;
        if (this.railPhaseTimer >= 4.5) {
          this.railPhase = 'DOWN';
          this.railPhaseTimer = 0;
        }
      } else if (this.railPhase === 'DOWN') {
        this.gatesDownAmount = 1;
        const t = Math.min(1, this.railPhaseTimer / 11.0);
        this.trainPos = -220 + t * 520;
        if (this.railPhaseTimer >= 11.0) {
          this.railPhase = 'CLEARING';
          this.railPhaseTimer = 0;
        }
      } else {
        this.gatesDownAmount = Math.max(0, 1 - this.railPhaseTimer / 2.0);
        this.trainPos = 320;
        if (this.railPhaseTimer >= 2.5) {
          this.railPhase = 'IDLE';
          this.railPhaseTimer = 0;
          this.gatesDownAmount = 0;
          for (const g of this.gates) {
            g.broken = false;
            g.brokenTiltY = 0;
            g.pivot.rotation.set(0, 0, 0);
          }
        }
      }
    }

    const flashing =
      this.railPhase === 'WARNING' ||
      this.railPhase === 'DOWN' ||
      (this.railPhase === 'CLEARING' && this.gatesDownAmount >= 0.55);

    if (activePlayer && (this.railPhase === 'WARNING' || this.railPhase === 'DOWN')) {
      this.trainBellTimer += dt;
      if (this.trainBellTimer >= 0.55) {
        this.trainBellTimer = 0;
        sound.playCrossingBell(distFromCrossing);
      }
    }

    const gateRotZ = this.gatesDownAmount * (Math.PI / 2 - 0.04);
    const flashPhase = Math.floor(this.flashClock * 3.8) % 2 === 0;
    for (const g of this.gates) {
      if (g.broken) {
        g.pivot.rotation.z = gateRotZ - 0.3;
        g.pivot.rotation.y = g.brokenTiltY;
      } else {
        g.pivot.rotation.z = gateRotZ;
        g.pivot.rotation.y = 0;
      }
    }
    this.lampMats.forEach((m, idx) => {
      if (!flashing) m.emissiveIntensity = 0;
      else m.emissiveIntensity = (idx % 2 === 0) === flashPhase ? 2.8 : 0.1;
    });

    this.trainGroup.position.set(
      this.rcX + this.railDirX * this.trainPos,
      0,
      this.rcZ + this.railDirZ * this.trainPos,
    );

    if (!activePlayer) return;

    // Gate arm knockoff
    if (this.gatesDownAmount > 0.45 && distFromCrossing < 20 && Math.abs(player.speed) > 1.2) {
      for (const g of this.gates) {
        if (g.broken) continue;
        if (Math.hypot(player.x - g.postX, player.z - g.postZ) < 6.5) {
          g.broken = true;
          g.brokenTiltY = -0.95;
          player.scrubSpeed(0.82);
          sound.playPropHit('fence');
          callbacks.onSpark(player.x, 1.35, player.z, 12);
          callbacks.onDust(player.x, 0.5, player.z, 6);
          callbacks.onShake(0.32);
          callbacks.onBump('gate');
        }
      }
    }

    // Train body collision
    if (this.railPhase === 'DOWN' && distFromRailLine < 3.6) {
      const alongTrain = px * this.railDirX + pz * this.railDirZ;
      if (alongTrain > this.trainPos - 85 && alongTrain < this.trainPos + 7.2) {
        const side = px * railNormX + pz * railNormZ >= 0 ? 1 : -1;
        player.applyImpulseBounce(railNormX * side, railNormZ * side, 3.8, 0.4);
        sound.playImpact(1.0);
        callbacks.onSpark(player.x, 1.1, player.z, 24);
        callbacks.onShake(0.65);
        callbacks.onHitStop(0.06);
        if (this.trainBumpCooldown <= 0) {
          this.trainBumpCooldown = 1.6;
          callbacks.onBump('train');
          this.triggerPoliceChase(player.x, player.z, 75, 'RAILROAD INCIDENT');
        }
      }
    }
  }

  private updateFuneralConvoy(
    dt: number,
    player: ActivePlayerActor,
    sound: SoundEngine,
    callbacks: SandboxTrafficCallbacks,
    activePlayer: boolean,
  ): void {
    this.funeralLeadOffset += 7.2 * dt;
    if (this.funeralLeadOffset > 82) this.funeralLeadOffset = -80;

    this.funeralHazardTimer += dt;
    if (this.funeralHazardTimer >= 0.35) {
      this.funeralHazardTimer = 0;
      this.funeralHazardOn = !this.funeralHazardOn;
    }

    const fx = Math.sin(this.sigAngle);
    const fz = Math.cos(this.sigAngle);
    const sideX = -fz;
    const sideZ = fx;

    for (const c of this.funeralCars) {
      const off = this.funeralLeadOffset + c.offset;
      const cx = this.sigX + fx * off + sideX * 3.2;
      const cz = this.sigZ + fz * off + sideZ * 3.2;
      c.group.position.set(cx, 0, cz);
      for (const m of c.hazardMats) m.emissiveIntensity = this.funeralHazardOn ? 2.5 : 0;
      if (c.beaconGroup) c.beaconGroup.rotation.y += dt * 10;

      if (!activePlayer) continue;
      const dist = Math.hypot(player.x - cx, player.z - cz);
      if (dist < 3.4) {
        const nx = (player.x - cx) / Math.max(0.01, dist);
        const nz = (player.z - cz) / Math.max(0.01, dist);
        player.applyImpulseBounce(nx, nz, 1.9, 0.3);
        sound.playImpact(0.75);
        callbacks.onSpark((player.x + cx) * 0.5, 0.9, (player.z + cz) * 0.5, 16);
        callbacks.onShake(0.38);
        if (this.funeralBumpCooldown <= 0) {
          this.funeralBumpCooldown = 1.4;
          callbacks.onBump('traffic');
        }
      }
    }
  }

  private updateCattle(
    dt: number,
    player: ActivePlayerActor,
    sound: SoundEngine,
    callbacks: SandboxTrafficCallbacks,
    activePlayer: boolean,
  ): void {
    for (const cow of this.cows) {
      cow.hitCooldown = Math.max(0, cow.hitCooldown - dt);

      if (cow.state === 'airborne') {
        cow.vy -= 21 * dt;
        cow.x += cow.vx * dt;
        cow.y += cow.vy * dt;
        cow.z += cow.vz * dt;
        cow.group.position.set(cow.x, Math.max(0, cow.y), cow.z);
        cow.group.rotation.x += cow.spinX * dt;
        cow.group.rotation.y += cow.spinY * dt;
        cow.group.rotation.z += cow.spinZ * dt;

        if (cow.y <= 0) {
          cow.y = 0;
          if (!cow.landedOnce) {
            cow.landedOnce = true;
            cow.vy = 3.6;
            cow.vx *= 0.45;
            cow.vz *= 0.45;
            cow.spinX *= 0.45;
            cow.spinZ *= 0.45;
            callbacks.onDust(cow.x, 0.2, cow.z, 12);
          } else {
            cow.state = 'recovering';
            cow.recoverTimer = 2.2;
            cow.group.position.set(cow.x, 0, cow.z);
            callbacks.onDust(cow.x, 0.2, cow.z, 8);
          }
        }
        continue;
      }

      if (cow.state === 'recovering') {
        cow.recoverTimer -= dt;
        const t = 1 - Math.max(0, cow.recoverTimer / 2.2);
        cow.group.visible =
          this.trafficEnabled && (Math.floor(cow.recoverTimer * 10) % 2 === 0 || cow.recoverTimer < 0.5);
        cow.group.rotation.x *= Math.max(0, 1 - 6 * dt);
        cow.group.rotation.z *= Math.max(0, 1 - 6 * dt);
        cow.group.position.y = Math.max(0, Math.sin(t * Math.PI * 3) * 0.25 * (1 - t));
        if (cow.recoverTimer <= 0) {
          cow.state = 'roaming';
          cow.group.visible = this.trafficEnabled;
          cow.group.position.y = 0;
          cow.group.rotation.set(0, 0, 0);
          cow.homeX = cow.x;
          cow.homeZ = cow.z;
          cow.offset = 0;
          cow.waitTimer = 0.8;
        }
        continue;
      }

      if (cow.waitTimer > 0) cow.waitTimer -= dt;
      else {
        cow.offset += cow.dir * cow.speed * dt;
        cow.walkPhase += dt * 7.5;
        if (Math.abs(cow.offset) >= 10.5) {
          cow.dir *= -1;
          cow.waitTimer = 1.6;
        }
      }

      const cx = cow.axis === 'x' ? cow.homeX + cow.offset : cow.homeX;
      const cz = cow.axis === 'z' ? cow.homeZ + cow.offset : cow.homeZ;
      cow.x = cx;
      cow.y = 0;
      cow.z = cz;
      cow.group.position.set(cx, 0, cz);
      cow.group.rotation.set(
        0,
        cow.axis === 'x' ? (cow.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : cow.dir > 0 ? 0 : Math.PI,
        0,
      );

      const swing = cow.waitTimer > 0 ? 0 : Math.sin(cow.walkPhase) * 0.25;
      cow.legs[0].rotation.x = swing;
      cow.legs[1].rotation.x = -swing;
      cow.legs[2].rotation.x = -swing;
      cow.legs[3].rotation.x = swing;

      if (!activePlayer) continue;
      const dist = Math.hypot(player.x - cx, player.z - cz);
      if (dist < 2.95 && cow.hitCooldown <= 0) {
        cow.hitCooldown = 3.6;
        const nx = (cx - player.x) / Math.max(0.01, dist);
        const nz = (cz - player.z) / Math.max(0.01, dist);
        const pSpd = Math.abs(player.speed);

        cow.state = 'airborne';
        cow.landedOnce = false;
        cow.vx = nx * (7.5 + Math.min(6.0, pSpd * 0.35)) + (Math.random() - 0.5) * 2.5;
        cow.vz = nz * (7.5 + Math.min(6.0, pSpd * 0.35)) + (Math.random() - 0.5) * 2.5;
        cow.vy = 8.4 + Math.min(4.8, pSpd * 0.2);
        cow.spinX = (Math.random() > 0.5 ? 1 : -1) * (8.5 + Math.random() * 3.0);
        cow.spinY = (Math.random() - 0.5) * 9.0;
        cow.spinZ = (Math.random() > 0.5 ? 1 : -1) * (7.5 + Math.random() * 3.0);

        player.scrubSpeed(0.62);
        sound.playCowBump();
        callbacks.onDust(cx, 0.4, cz, 10);
        callbacks.onHitStop(0.055);
        callbacks.onShake(0.5);
        callbacks.onBump('cow');
        this.triggerPoliceChase(player.x, player.z, 60, 'LIVESTOCK BUMP');
      }
    }
  }

  private updatePedestrian(
    dt: number,
    player: ActivePlayerActor,
    sound: SoundEngine,
    callbacks: SandboxTrafficCallbacks,
    activePlayer: boolean,
  ): void {
    if (this.flyingCaneGroup.visible && !this.caneSettled) {
      this.caneVy -= 19 * dt;
      this.caneX += this.caneVx * dt;
      this.caneY += this.caneVy * dt;
      this.caneZ += this.caneVz * dt;
      this.flyingCaneGroup.position.set(this.caneX, Math.max(0.14, this.caneY), this.caneZ);
      this.flyingCaneGroup.rotation.x += this.caneSpinX * dt;
      this.flyingCaneGroup.rotation.y += this.caneSpinY * dt;
      this.flyingCaneGroup.rotation.z += this.caneSpinZ * dt;

      if (this.caneY <= 0.14) {
        this.caneY = 0.14;
        this.caneBounces += 1;
        if (this.caneBounces === 1) {
          callbacks.onDust(this.caneX, 0.15, this.caneZ, 6);
          this.caneVy = 3.4;
          this.caneVx *= 0.45;
          this.caneVz *= 0.45;
          this.caneSpinX *= 0.45;
          this.caneSpinY *= 0.45;
          this.caneSpinZ *= 0.45;
        } else {
          this.caneSettled = true;
          this.flyingCaneGroup.rotation.x = Math.PI / 2;
        }
      }
    }

    if (this.pedState === 'airborne') {
      this.pedVy -= 20 * dt;
      this.pedX += this.pedVx * dt;
      this.pedY += this.pedVy * dt;
      this.pedZ += this.pedVz * dt;
      this.pedGroup.position.set(this.pedX, Math.max(0, this.pedY), this.pedZ);
      this.pedGroup.rotation.x += this.pedSpinX * dt;
      this.pedGroup.rotation.y += this.pedSpinY * dt;
      this.pedGroup.rotation.z += this.pedSpinZ * dt;

      if (this.pedY <= 0) {
        this.pedY = 0;
        if (!this.pedLandedOnce) {
          this.pedLandedOnce = true;
          this.pedVy = 2.6;
          this.pedVx *= 0.45;
          this.pedVz *= 0.45;
          this.pedSpinX *= 0.45;
          this.pedSpinZ *= 0.45;
          callbacks.onDust(this.pedX, 0.2, this.pedZ, 10);
        } else {
          this.pedState = 'recovering';
          this.pedRecoverTimer = 2.4;
          this.pedGroup.position.set(this.pedX, 0, this.pedZ);
          callbacks.onDust(this.pedX, 0.2, this.pedZ, 8);
        }
      }
      return;
    }

    if (this.pedState === 'recovering') {
      this.pedRecoverTimer -= dt;
      const curbSign = this.pedCrossPos >= 0 ? 1 : -1;
      const targetX = this.cwX + this.cwNormX * (curbSign * 9.5);
      const targetZ = this.cwZ + this.cwNormZ * (curbSign * 9.5);
      this.pedX += (targetX - this.pedX) * Math.min(1, 3.0 * dt);
      this.pedZ += (targetZ - this.pedZ) * Math.min(1, 3.0 * dt);
      this.pedGroup.position.set(this.pedX, 0, this.pedZ);
      this.pedGroup.rotation.x *= Math.max(0, 1 - 6.5 * dt);
      this.pedGroup.rotation.z *= Math.max(0, 1 - 6.5 * dt);
      this.pedGroup.visible =
        this.trafficEnabled && (Math.floor(this.pedRecoverTimer * 10) % 2 === 0 || this.pedRecoverTimer < 0.45);

      if (this.pedRecoverTimer <= 0) {
        this.pedState = 'walking';
        this.pedCrossPos = curbSign * 9.5;
        this.pedX = targetX;
        this.pedY = 0;
        this.pedZ = targetZ;
        this.pedDir = -curbSign;
        this.pedWait = 1.2;
        this.pedGroup.visible = this.trafficEnabled;
        this.pedGroup.rotation.set(0, 0, 0);
        this.pedCaneArm.rotation.set(0, 0, 0);
        this.pedHeldCaneGroup.visible = true;
        this.flyingCaneGroup.visible = false;
        this.caneSettled = true;
      }
      return;
    }

    if (this.pedWait > 0) this.pedWait -= dt;
    else {
      this.pedCrossPos += this.pedDir * 2.4 * dt;
      this.pedPhase += dt * 7.5;
      if (this.pedCrossPos >= 9.5) {
        this.pedCrossPos = 9.5;
        this.pedDir = -1;
        this.pedWait = 2.4;
      } else if (this.pedCrossPos <= -9.5) {
        this.pedCrossPos = -9.5;
        this.pedDir = 1;
        this.pedWait = 2.4;
      }
    }

    this.pedX = this.cwX + this.cwNormX * this.pedCrossPos;
    this.pedZ = this.cwZ + this.cwNormZ * this.pedCrossPos;
    this.pedGroup.visible = this.trafficEnabled;
    this.pedGroup.position.set(this.pedX, 0, this.pedZ);
    this.pedGroup.rotation.set(0, Math.atan2(this.cwNormX * this.pedDir, this.cwNormZ * this.pedDir), 0);

    const swing = this.pedWait > 0 ? 0 : Math.sin(this.pedPhase) * 0.45;
    this.pedLeftLeg.rotation.x = swing;
    this.pedRightLeg.rotation.x = -swing;
    this.pedCaneArm.rotation.y = this.pedWait > 0 ? 0 : Math.sin(this.pedPhase * 0.7) * 0.25;

    if (!activePlayer) return;
    const dist = Math.hypot(player.x - this.pedX, player.z - this.pedZ);
    if (dist < 2.35 && this.pedBumpCooldown <= 0) {
      this.pedBumpCooldown = 4.2;
      this.pedState = 'airborne';
      this.pedLandedOnce = false;

      const nx = (this.pedX - player.x) / Math.max(0.01, dist);
      const nz = (this.pedZ - player.z) / Math.max(0.01, dist);
      const curbSign = this.pedCrossPos >= 0 ? 1 : -1;

      this.pedVx = nx * 4.5 + this.cwNormX * curbSign * 4.5;
      this.pedVz = nz * 4.5 + this.cwNormZ * curbSign * 4.5;
      this.pedVy = 6.2;
      this.pedSpinX = 8.2;
      this.pedSpinY = (Math.random() - 0.5) * 6.0;
      this.pedSpinZ = 6.8;

      this.pedHeldCaneGroup.visible = false;
      this.flyingCaneGroup.visible = true;
      this.caneX = this.pedX;
      this.caneY = 1.0;
      this.caneZ = this.pedZ;
      this.caneVx = -this.pedVx * 0.55 + (Math.random() - 0.5) * 4.5;
      this.caneVz = this.pedVz * 0.85 + (Math.random() - 0.5) * 3.5;
      this.caneVy = 8.0;
      this.caneSpinX = 12;
      this.caneSpinY = 9;
      this.caneSpinZ = 14;
      this.caneBounces = 0;
      this.caneSettled = false;

      player.hardStop();
      sound.playImpact(0.85);
      sound.playPedStopAlarm();
      callbacks.onHitStop(0.055);
      callbacks.onShake(0.5);
      callbacks.onDust(this.pedX, 0.35, this.pedZ, 12);
      callbacks.onSpark(this.pedX, 0.85, this.pedZ, 8);
      callbacks.onBump('pedestrian');
      this.triggerPoliceChase(player.x, player.z, 75, 'CROSSWALK BUMP');
    }
  }

  private updatePolice(
    dt: number,
    player: ActivePlayerActor,
    world: CityWorld,
    callbacks: SandboxTrafficCallbacks,
  ): void {
    this.sirenFlashTimer += dt;
    if (this.sirenFlashTimer >= 0.16) {
      this.sirenFlashTimer = 0;
      this.sirenFlashState = !this.sirenFlashState;
    }

    const playerLimit = world.getSpeedLimit(player.x, player.z);
    const playerSpeedMph = player.getSpeedMph();
    const isSpeeding = playerSpeedMph > playerLimit + 5;

    let anyChasing = false;
    let closestChaseDist = Infinity;

    for (const cop of this.cops) {
      if (!cop.chasing && this.graceCooldown <= 0 && isSpeeding && this.speedViolationCooldown <= 0) {
        const dx = player.x - cop.x;
        const dz = player.z - cop.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 48 && dist > 1) {
          const dot = (dx * cop.radarDirX + dz * cop.radarDirZ) / dist;
          if (dot > 0.68) {
            cop.chasing = true;
            cop.returning = false;
            this.warrantActive = true;
            this.evadeTimer = 0;
            this.speedViolationCooldown = 5.5;
            this.pendingFine = Math.min(75, Math.max(this.pendingFine, 45));
            this.pendingReason = `SPEEDING (${Math.round(playerSpeedMph)} IN ${playerLimit})`;
          }
        }
      }

      if (cop.chasing) {
        anyChasing = true;
        const dx = player.x - cop.x;
        const dz = player.z - cop.z;
        const dist = Math.hypot(dx, dz);
        closestChaseDist = Math.min(closestChaseDist, dist);

        const desired = Math.atan2(dx, dz);
        let diff = desired - cop.heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        cop.heading += Math.max(-2.6 * dt, Math.min(2.6 * dt, diff * 3.0 * dt));

        const targetSpeed = dist > 7 ? 23.5 : 11.0;
        cop.speed += (targetSpeed - cop.speed) * Math.min(1, 3.0 * dt);
        cop.x += Math.sin(cop.heading) * cop.speed * dt;
        cop.z += Math.cos(cop.heading) * cop.speed * dt;

        const cCol = world.resolveCollisions(cop.x, cop.z, 1.8);
        cop.x = cCol.x;
        cop.z = cCol.z;

        cop.redMat.emissiveIntensity = this.sirenFlashState ? 3.2 : 0.1;
        cop.blueMat.emissiveIntensity = this.sirenFlashState ? 0.1 : 3.2;
      } else if (cop.returning) {
        const dx = cop.homeX - cop.x;
        const dz = cop.homeZ - cop.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 2.0) {
          cop.x = cop.homeX;
          cop.z = cop.homeZ;
          cop.heading = cop.homeHeading;
          cop.speed = 0;
          cop.returning = false;
        } else {
          cop.heading = Math.atan2(dx, dz);
          cop.speed = 12.0;
          cop.x += (dx / dist) * cop.speed * dt;
          cop.z += (dz / dist) * cop.speed * dt;
        }
        cop.redMat.emissiveIntensity = 0;
        cop.blueMat.emissiveIntensity = 0;
      } else {
        cop.redMat.emissiveIntensity = 0;
        cop.blueMat.emissiveIntensity = 0;
      }

      cop.group.position.set(cop.x, 0, cop.z);
      cop.group.rotation.y = cop.heading;
    }

    if (anyChasing) {
      const voluntaryStop = closestChaseDist < 24 && playerSpeedMph < 2.5;
      if (closestChaseDist < 6.4 || voluntaryStop) {
        this.catchProgress += dt / (voluntaryStop ? 0.9 : 1.1);
        this.evadeTimer = 0;
        if (this.catchProgress >= 1) {
          const fine = this.pendingFine > 0 ? this.pendingFine : 40;
          const reason = this.pendingReason || 'TRAFFIC STOP';
          this.catchProgress = 0;
          this.warrantActive = false;
          this.pendingFine = 0;
          this.pendingReason = '';
          this.graceCooldown = 5.0;
          for (const cop of this.cops) {
            if (cop.chasing) {
              cop.chasing = false;
              cop.returning = true;
            }
          }
          callbacks.onPoliceCitation(fine, reason);
        }
      } else {
        this.catchProgress = Math.max(0, this.catchProgress - dt * 0.65);
        if (closestChaseDist > 115) {
          this.evadeTimer += dt;
          if (this.evadeTimer >= 6.0) {
            this.warrantActive = false;
            this.pendingFine = 0;
            this.pendingReason = '';
            this.evadeTimer = 0;
            for (const cop of this.cops) {
              if (cop.chasing) {
                cop.chasing = false;
                cop.returning = true;
              }
            }
            callbacks.onEvaded();
          }
        } else {
          this.evadeTimer = 0;
        }
      }
    } else {
      this.warrantActive = false;
      this.catchProgress = 0;
      this.pendingFine = 0;
      this.pendingReason = '';
      this.evadeTimer = 0;
    }
  }
}
