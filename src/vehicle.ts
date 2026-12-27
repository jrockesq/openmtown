import * as THREE from 'three';
import { ActivePlayerActor, InputState, MPS_TO_MPH, PlayerVehicleStyle, SurfaceType } from './types';
import { buildSculptedVehicle } from './vehicles/carBuilder';
import type { CityWorld } from './world/montpelierMap';

export interface VehicleCatalogSpec {
  style: PlayerVehicleStyle;
  name: string;
  tagline: string;
  price: number;
  maxForward: number;
  accelBase: number;
  wheelbase: number;
  wheelRadius: number;
  carRadius: number;
  stripe: boolean;
  grassBonus?: number;
}

export const VEHICLE_CATALOG: readonly VehicleCatalogSpec[] = [
  {
    style: 'coupe',
    name: 'Montpelier Coupe',
    tagline: 'Balanced & snappy',
    price: 0,
    maxForward: 28.0,
    accelBase: 12.2,
    wheelbase: 2.75,
    wheelRadius: 0.41,
    carRadius: 1.65,
    stripe: true,
  },
  {
    style: 'sedan',
    name: 'Bear Lake Sedan',
    tagline: 'Smooth cruiser',
    price: 0,
    maxForward: 26.5,
    accelBase: 11.4,
    wheelbase: 2.82,
    wheelRadius: 0.41,
    carRadius: 1.68,
    stripe: false,
  },
  {
    style: 'pickup',
    name: 'Ranch Pickup',
    tagline: 'Gravel & grass grit',
    price: 200,
    maxForward: 26.8,
    accelBase: 11.6,
    wheelbase: 3.1,
    wheelRadius: 0.46,
    carRadius: 1.78,
    stripe: false,
    grassBonus: 1.35,
  },
  {
    style: 'suv',
    name: 'Canyon SUV',
    tagline: 'Heavy & planted',
    price: 350,
    maxForward: 26.2,
    accelBase: 11.2,
    wheelbase: 2.95,
    wheelRadius: 0.46,
    carRadius: 1.76,
    stripe: false,
    grassBonus: 1.3,
  },
  {
    style: 'hearse',
    name: 'Formal Hearse',
    tagline: 'Long wheelbase classic',
    price: 500,
    maxForward: 25.5,
    accelBase: 10.6,
    wheelbase: 3.45,
    wheelRadius: 0.41,
    carRadius: 1.82,
    stripe: false,
  },
];

export function getVehicleSpec(style: PlayerVehicleStyle): VehicleCatalogSpec {
  return VEHICLE_CATALOG.find((s) => s.style === style) ?? VEHICLE_CATALOG[0];
}

export interface VehicleUpdateResult {
  impactIntensity: number;
  impactX: number;
  impactZ: number;
  hitSolid: boolean;
  surface: SurfaceType;
  blinkerClick: 'on' | 'off' | null;
  skidIntensity: number;
  rearLeftX: number;
  rearLeftZ: number;
  rearRightX: number;
  rearRightZ: number;
}

/**
 * Player vehicle using strict Three.js right-handed conventions:
 * - Local front = +Z, rear = -Z, LEFT = +X, RIGHT = -X.
 * - Forward world vector = (sin(heading), 0, cos(heading)).
 * - Bicycle steering: heading ONLY changes while moving.
 * - steerAxis / steerAngle > 0 turns LEFT; < 0 turns RIGHT.
 */
export class PlayerVehicle implements ActivePlayerActor {
  private readonly scene: THREE.Scene;

  public group!: THREE.Group;
  private bodyGroup!: THREE.Group;
  private frontLeftPivot!: THREE.Group;
  private frontRightPivot!: THREE.Group;
  private wheelMeshes: THREE.Object3D[] = [];

  private brakeLightMat!: THREE.MeshStandardMaterial;
  private reverseLightMat!: THREE.MeshStandardMaterial;
  private leftSignalMat!: THREE.MeshStandardMaterial;
  private rightSignalMat!: THREE.MeshStandardMaterial;

  private currentStyle: PlayerVehicleStyle = 'coupe';
  private currentColorHex = 0xdc2f3f;

  public x = 0;
  public z = 115;
  public heading = Math.PI;
  public speed = 0; // m/s
  public steerAngle = 0; // rad

  public signalLeft = false;
  public signalRight = false;
  public signalBlinkOn = false;
  private signalTimer = 0;
  private turnAccum = 0;

  private wheelbase = 2.75;
  private wheelRadius = 0.41;
  private carRadius = 1.65;
  private maxForward = 28.0;
  private accelBase = 12.2;
  private grassBonus = 1.0;

  private bodyPitch = 0;
  private bodyRoll = 0;
  private bumpTime = 0;

  constructor(
    scene: THREE.Scene,
    style: PlayerVehicleStyle = 'coupe',
    colorHex = 0xdc2f3f,
  ) {
    this.scene = scene;
    this.setAppearance(style, colorHex);
  }

  public getStyle(): PlayerVehicleStyle {
    return this.currentStyle;
  }

  public getColorHex(): number {
    return this.currentColorHex;
  }

  public setVisible(visible: boolean): void {
    if (this.group) this.group.visible = visible;
  }

  public setAppearance(style: PlayerVehicleStyle, colorHex: number): void {
    const spec = getVehicleSpec(style);
    if (this.group) {
      this.scene.remove(this.group);
    }

    this.currentStyle = spec.style;
    this.currentColorHex = colorHex;
    this.wheelbase = spec.wheelbase;
    this.wheelRadius = spec.wheelRadius;
    this.carRadius = spec.carRadius;
    this.maxForward = spec.maxForward;
    this.accelBase = spec.accelBase;
    this.grassBonus = spec.grassBonus ?? 1.0;

    const built = buildSculptedVehicle({
      style: spec.style,
      bodyColor: colorHex,
      stripe: spec.stripe,
      headlightBeams: true,
      wheelRadius: spec.wheelRadius,
    });

    this.group = built.group;
    this.bodyGroup = built.bodyGroup;
    this.frontLeftPivot = built.frontLeftPivot;
    this.frontRightPivot = built.frontRightPivot;
    this.wheelMeshes = built.wheelMeshes;
    this.brakeLightMat = built.brakeLightMat;
    this.reverseLightMat = built.reverseLightMat;
    this.leftSignalMat = built.leftSignalMat;
    this.rightSignalMat = built.rightSignalMat;

    this.frontLeftPivot.rotation.y = this.steerAngle;
    this.frontRightPivot.rotation.y = this.steerAngle;
    this.bodyGroup.rotation.x = this.bodyPitch;
    this.bodyGroup.rotation.z = this.bodyRoll;
    this.leftSignalMat.emissiveIntensity = this.signalLeft && this.signalBlinkOn ? 2.8 : 0;
    this.rightSignalMat.emissiveIntensity = this.signalRight && this.signalBlinkOn ? 2.8 : 0;

    this.syncTransform();
    this.scene.add(this.group);
  }

  public reset(spawn = { x: 0, z: 115, heading: Math.PI }): void {
    this.x = spawn.x;
    this.z = spawn.z;
    this.heading = spawn.heading;
    this.speed = 0;
    this.steerAngle = 0;
    this.signalLeft = false;
    this.signalRight = false;
    this.signalBlinkOn = false;
    this.turnAccum = 0;
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.bodyGroup.position.y = 0;
    this.bodyGroup.rotation.x = 0;
    this.bodyGroup.rotation.z = 0;
    this.frontLeftPivot.rotation.y = 0;
    this.frontRightPivot.rotation.y = 0;
    this.brakeLightMat.emissiveIntensity = 0.25;
    this.reverseLightMat.emissiveIntensity = 0;
    this.leftSignalMat.emissiveIntensity = 0;
    this.rightSignalMat.emissiveIntensity = 0;
    this.syncTransform();
  }

  public toggleLeftSignal(): void {
    this.signalLeft = !this.signalLeft;
    if (this.signalLeft) this.signalRight = false;
    this.turnAccum = 0;
    this.signalTimer = 0;
    this.signalBlinkOn = this.signalLeft;
  }

  public toggleRightSignal(): void {
    this.signalRight = !this.signalRight;
    if (this.signalRight) this.signalLeft = false;
    this.turnAccum = 0;
    this.signalTimer = 0;
    this.signalBlinkOn = this.signalRight;
  }

  public getSpeedMph(): number {
    return Math.abs(this.speed) * MPS_TO_MPH;
  }

  public getForwardVector(): THREE.Vector3 {
    return new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  public scrubSpeed(factor: number): void {
    this.speed *= factor;
  }

  public hardStop(): void {
    this.speed = 0;
    this.bodyPitch = 0.095;
    this.bodyRoll = (Math.random() > 0.5 ? 1 : -1) * 0.04;
    this.syncTransform();
  }

  public applyImpulseBounce(nx: number, nz: number, pushDist: number, speedScale = 0.3): void {
    this.x += nx * pushDist;
    this.z += nz * pushDist;
    this.speed = -Math.sign(this.speed || 1) * Math.min(5.5, Math.abs(this.speed) * speedScale + 0.8);
    this.bodyPitch = 0.075;
    this.bodyRoll = (Math.random() > 0.5 ? 1 : -1) * 0.065;
    this.syncTransform();
  }

  public update(dt: number, input: InputState, world: CityWorld): VehicleUpdateResult {
    const prevSpeed = this.speed;
    const prevHeading = this.heading;
    const surface = world.getSurface(this.x, this.z);

    const isGrass = surface === 'grass';
    const isShoulder = surface === 'shoulder';
    const maxForward = isGrass ? 6.5 * this.grassBonus : isShoulder ? this.maxForward * 0.8 : this.maxForward;
    const maxReverse = isGrass ? -3.4 * this.grassBonus : -8.5;
    const accelBase = isGrass ? 6.4 * this.grassBonus : isShoulder ? this.accelBase * 0.86 : this.accelBase;
    const steerResponsiveness = isGrass ? (this.grassBonus > 1 ? 0.72 : 0.58) : 1.0;

    // --- Proportional Analog Steering (+1 = LEFT, -1 = RIGHT) ---
    const speedRatio = Math.min(1, Math.abs(this.speed) / 26);
    const maxSteer = 0.58 - speedRatio * 0.22;
    const steerAxis = Math.max(-1, Math.min(1, input.steerAxis));
    const targetSteer = steerAxis * maxSteer;

    const steerRate = (Math.abs(targetSteer) < 0.01 ? 7.8 : 5.8) * steerResponsiveness;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, steerRate * dt);

    // Visibly rotate front wheels EVEN when stationary
    this.frontLeftPivot.rotation.y = this.steerAngle;
    this.frontRightPivot.rotation.y = this.steerAngle;

    // --- Analog Throttle, Brake, Reverse, Handbrake ---
    const throttle = Math.max(0, Math.min(1, input.throttleAmount));
    const brake = Math.max(0, Math.min(1, input.brakeAmount));

    if (input.handbrake) {
      const decel = (isGrass ? 18.0 : 22.0) * dt;
      if (Math.abs(this.speed) <= decel) this.speed = 0;
      else this.speed -= Math.sign(this.speed) * decel;
    } else if (throttle > 0.04 && throttle >= brake) {
      if (this.speed < 0) {
        this.speed = Math.min(0, this.speed + 24.0 * throttle * dt);
      } else if (this.speed > maxForward) {
        this.speed = Math.max(maxForward, this.speed - 14.5 * dt);
      } else {
        const accel = accelBase * throttle * (1 - 0.35 * (this.speed / Math.max(1, maxForward)));
        this.speed = Math.min(maxForward, this.speed + accel * dt);
      }
    } else if (brake > 0.04) {
      if (this.speed > 0.2) {
        this.speed = Math.max(0, this.speed - 21.5 * brake * dt);
      } else {
        this.speed = Math.max(maxReverse, this.speed - 8.2 * brake * dt);
      }
    } else {
      const drag = (isGrass ? 7.4 : 3.4 + Math.abs(this.speed) * 0.08) * dt;
      if (Math.abs(this.speed) <= drag) this.speed = 0;
      else this.speed -= Math.sign(this.speed) * drag;
    }

    if (isGrass && this.speed > maxForward) {
      this.speed = Math.max(maxForward, this.speed - 12.0 * dt);
    }

    // --- Bicycle-Model Motion (NO STRAFING) ---
    if (Math.abs(this.speed) > 0.05) {
      const handbrakeMult = input.handbrake && Math.abs(this.speed) > 2 ? 1.28 : 1.0;
      const dHeading = (this.speed / this.wheelbase) * Math.tan(this.steerAngle) * handbrakeMult * dt;
      this.heading += dHeading;
    }

    this.x += Math.sin(this.heading) * this.speed * dt;
    this.z += Math.cos(this.heading) * this.speed * dt;

    const wheelSpin = (this.speed * dt) / this.wheelRadius;
    for (const w of this.wheelMeshes) {
      w.rotation.x += wheelSpin;
    }

    // --- Solid OBB Building, Curb & Perimeter Collisions ---
    let impactIntensity = 0;
    let impactX = this.x;
    let impactZ = this.z;
    let hitSolid = false;

    const col = world.resolveCollisions(this.x, this.z, this.carRadius);
    this.x = col.x;
    this.z = col.z;
    if (col.hit) {
      const spd = Math.abs(this.speed);
      const vx = Math.sin(this.heading) * this.speed;
      const vz = Math.cos(this.heading) * this.speed;
      const vn = vx * col.nx + vz * col.nz;
      if (spd > 1.2) {
        impactIntensity = Math.max(impactIntensity, Math.min(1, spd / 16));
        impactX = col.contactX;
        impactZ = col.contactZ;
        hitSolid = true;
      }
      if (vn < -1.0) {
        this.speed = -Math.sign(this.speed || 1) * Math.min(5.2, Math.abs(vn) * 0.36);
        this.bodyPitch = 0.08 * Math.min(1, Math.abs(vn) / 14);
        this.bodyRoll = (Math.random() > 0.5 ? 1 : -1) * 0.06;
      } else {
        this.speed *= 0.65;
      }
    }

    // --- Tire Screech / Skid Intensity (asphalt only) ---
    const speedMph = this.getSpeedMph();
    let skidIntensity = 0;
    if (surface === 'asphalt' && speedMph > 6) {
      if (input.handbrake) {
        skidIntensity = Math.min(1, speedMph / 24);
      } else if (speedMph > 20 && Math.abs(this.steerAngle) > 0.28) {
        skidIntensity = Math.min(0.75, ((speedMph - 20) / 28) * (Math.abs(this.steerAngle) / 0.45));
      }
    }

    // --- Chassis Pitch (dive/squat), Body Roll & Grass Rumble ---
    const accel = (this.speed - prevSpeed) / Math.max(0.001, dt);
    const targetPitch = THREE.MathUtils.clamp(-accel * 0.0042, -0.065, 0.075);
    const latTurn = this.steerAngle * Math.min(1, Math.abs(this.speed) / 14) * Math.sign(this.speed || 1);
    const targetRoll = THREE.MathUtils.clamp(latTurn * 0.16, -0.095, 0.095);

    this.bodyPitch += (targetPitch - this.bodyPitch) * Math.min(1, 9 * dt);
    this.bodyRoll += (targetRoll - this.bodyRoll) * Math.min(1, 9 * dt);
    this.bodyGroup.rotation.x = this.bodyPitch;
    this.bodyGroup.rotation.z = this.bodyRoll;

    if (isGrass && Math.abs(this.speed) > 1.0) {
      this.bumpTime += dt * (18 + Math.abs(this.speed) * 2.5);
      this.bodyGroup.position.y = Math.sin(this.bumpTime) * 0.065;
    } else {
      this.bodyGroup.position.y *= Math.max(0, 1 - 12 * dt);
    }

    // --- Working Brake, Reverse & Turn Signal Lights ---
    const braking = input.handbrake || (brake > 0.08 && this.speed > 0.15);
    const reversing = this.speed < -0.15 || (brake > 0.08 && this.speed <= 0.15);
    this.brakeLightMat.emissiveIntensity = braking ? 2.8 : 0.28;
    this.reverseLightMat.emissiveIntensity = reversing ? 2.4 : 0;

    let blinkerClick: 'on' | 'off' | null = null;
    if (this.signalLeft || this.signalRight) {
      this.signalTimer += dt;
      if (this.signalTimer >= 0.36) {
        this.signalTimer = 0;
        this.signalBlinkOn = !this.signalBlinkOn;
        blinkerClick = this.signalBlinkOn ? 'on' : 'off';
      }
      const dH = this.heading - prevHeading;
      if (this.signalLeft && dH > 0) this.turnAccum += dH;
      if (this.signalRight && dH < 0) this.turnAccum += -dH;
      if (this.turnAccum > 0.96) {
        this.signalLeft = false;
        this.signalRight = false;
        this.signalBlinkOn = false;
        this.turnAccum = 0;
      }
    } else {
      this.signalBlinkOn = false;
      this.signalTimer = 0;
    }

    this.leftSignalMat.emissiveIntensity = this.signalLeft && this.signalBlinkOn ? 2.8 : 0;
    this.rightSignalMat.emissiveIntensity = this.signalRight && this.signalBlinkOn ? 2.8 : 0;

    this.syncTransform();

    const sinH = Math.sin(this.heading);
    const cosH = Math.cos(this.heading);
    const rlx = this.x + 1.0 * cosH + -1.36 * sinH;
    const rlz = this.z - 1.0 * sinH + -1.36 * cosH;
    const rrx = this.x + -1.0 * cosH + -1.36 * sinH;
    const rrz = this.z - -1.0 * sinH + -1.36 * cosH;

    return {
      impactIntensity,
      impactX,
      impactZ,
      hitSolid,
      surface,
      blinkerClick,
      skidIntensity,
      rearLeftX: rlx,
      rearLeftZ: rlz,
      rearRightX: rrx,
      rearRightZ: rrz,
    };
  }

  private syncTransform(): void {
    this.group.position.set(this.x, 0, this.z);
    this.group.rotation.y = this.heading;
  }
}
