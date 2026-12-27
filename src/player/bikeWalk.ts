import * as THREE from 'three';
import { ActivePlayerActor, InputState, MPS_TO_MPH, SurfaceType } from '../types';
import { buildSculptedBike, BuiltBike } from '../vehicles/bikeBuilder';
import type { CityWorld } from '../world/montpelierMap';

export interface BikeUpdateResult {
  impactIntensity: number;
  impactX: number;
  impactZ: number;
  hitSolid: boolean;
  surface: SurfaceType;
  didHop: boolean;
  didLand: boolean;
}

export interface WalkUpdateResult {
  moving: boolean;
  sprinting: boolean;
  surface: SurfaceType;
  didHop: boolean;
  didLand: boolean;
  moveSpeed: number;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Playable bicycle with tight bicycle-model steering, turn lean, pedal/coast physics,
 * sprint boost, and Space bunny-hop. Strict forward = +Z, LEFT = +X, RIGHT = -X.
 */
export class PlayerBike implements ActivePlayerActor {
  public readonly bike: BuiltBike;

  public x = 0;
  public z = 115;
  public heading = Math.PI;
  public speed = 0; // m/s
  public steerAngle = 0; // rad (+ = LEFT, - = RIGHT)
  public hopY = 0;

  private hopVy = 0;
  private leanRoll = 0;
  private hopPitch = 0;
  private readonly wheelbase = 1.18;
  private readonly bikeRadius = 0.72;

  constructor(scene: THREE.Scene, colorHex = 0xdc2f3f) {
    this.bike = buildSculptedBike(colorHex);
    this.syncTransform();
    scene.add(this.bike.root);
  }

  public getRiderMount(): THREE.Group {
    return this.bike.riderMount;
  }

  public setColor(hex: number): void {
    this.bike.setColor(hex);
  }

  public setVisible(visible: boolean): void {
    this.bike.root.visible = visible;
  }

  public reset(spawn = { x: 0, z: 115, heading: Math.PI }): void {
    this.x = spawn.x;
    this.z = spawn.z;
    this.heading = spawn.heading;
    this.speed = 0;
    this.steerAngle = 0;
    this.leanRoll = 0;
    this.hopY = 0;
    this.hopVy = 0;
    this.hopPitch = 0;
    this.bike.steerPivot.rotation.y = 0;
    this.bike.leanGroup.rotation.set(0, 0, 0);
    this.syncTransform();
  }

  public getSpeedMph(): number {
    return Math.abs(this.speed) * MPS_TO_MPH;
  }

  public scrubSpeed(factor: number): void {
    this.speed *= factor;
  }

  public hardStop(): void {
    this.speed = 0;
    this.hopPitch = 0.1;
    this.syncTransform();
  }

  public applyImpulseBounce(nx: number, nz: number, pushDist: number, speedScale = 0.3): void {
    this.x += nx * pushDist;
    this.z += nz * pushDist;
    this.speed = -Math.sign(this.speed || 1) * Math.min(3.8, Math.abs(this.speed) * speedScale + 0.6);
    this.hopPitch = 0.08;
    this.syncTransform();
  }

  public update(dt: number, input: InputState, world: CityWorld): BikeUpdateResult {
    const surface = world.getSurface(this.x, this.z);
    const isGrass = surface === 'grass';
    const isShoulder = surface === 'shoulder';

    // Cruise ~17 MPH (7.6 m/s) / Sprint ~23 MPH (10.3 m/s) on asphalt
    const maxForward = isGrass
      ? (input.sprint ? 6.5 : 5.0)
      : isShoulder
        ? (input.sprint ? 9.0 : 6.8)
        : (input.sprint ? 10.3 : 7.6);
    const maxReverse = -2.8;
    const accelBase = isGrass ? 5.6 : input.sprint ? 9.8 : 7.2;

    // Tight steering angle (+ = LEFT, - = RIGHT)
    const speedRatio = Math.min(1, Math.abs(this.speed) / 10.5);
    const maxSteer = 0.68 - speedRatio * 0.3;
    const targetSteer = Math.max(-1, Math.min(1, input.steerAxis)) * maxSteer;
    const steerRate = Math.abs(targetSteer) < 0.01 ? 9.5 : 7.5;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, steerRate * dt);
    this.bike.steerPivot.rotation.y = this.steerAngle;

    // Pedal & coast mechanics
    const throttle = Math.max(0, Math.min(1, input.throttleAmount));
    const brake = Math.max(0, Math.min(1, input.brakeAmount));

    if (throttle > 0.04 && throttle >= brake) {
      if (this.speed < 0) {
        this.speed = Math.min(0, this.speed + 16.0 * throttle * dt);
      } else if (this.speed > maxForward) {
        this.speed = Math.max(maxForward, this.speed - 5.2 * dt);
      } else {
        const accel = accelBase * throttle * (1 - 0.25 * (this.speed / Math.max(1, maxForward)));
        this.speed = Math.min(maxForward, this.speed + accel * dt);
      }
    } else if (brake > 0.04) {
      if (this.speed > 0.12) {
        this.speed = Math.max(0, this.speed - 14.5 * brake * dt);
      } else {
        this.speed = Math.max(maxReverse, this.speed - 4.4 * brake * dt);
      }
    } else {
      // Gentle rolling coast drag on asphalt, heavier drag on grass
      const drag = (isGrass ? 3.6 : 1.35 + Math.abs(this.speed) * 0.06) * dt;
      if (Math.abs(this.speed) <= drag) this.speed = 0;
      else this.speed -= Math.sign(this.speed) * drag;
    }

    // Tight bicycle-model yaw
    if (Math.abs(this.speed) > 0.04) {
      const dHeading = (this.speed / this.wheelbase) * Math.tan(this.steerAngle) * dt;
      this.heading += dHeading;
    }

    this.x += Math.sin(this.heading) * this.speed * dt;
    this.z += Math.cos(this.heading) * this.speed * dt;

    // Solid OBB building & perimeter collisions
    let impactIntensity = 0;
    let impactX = this.x;
    let impactZ = this.z;
    let hitSolid = false;

    const col = world.resolveCollisions(this.x, this.z, this.bikeRadius);
    this.x = col.x;
    this.z = col.z;
    if (col.hit) {
      const spd = Math.abs(this.speed);
      if (spd > 1.2) {
        impactIntensity = Math.min(1, spd / 11);
        impactX = col.contactX;
        impactZ = col.contactZ;
        hitSolid = true;
      }
      this.speed = -Math.sign(this.speed || 1) * Math.min(2.6, spd * 0.3);
    }

    // Bunny hop physics
    let didHop = false;
    let didLand = false;
    if (input.hopPressed && this.hopY <= 0.001) {
      this.hopVy = 4.6;
      didHop = true;
    }

    if (this.hopY > 0 || this.hopVy > 0) {
      this.hopVy -= 16.5 * dt;
      this.hopY += this.hopVy * dt;
      if (this.hopY <= 0) {
        this.hopY = 0;
        if (this.hopVy < -1.5) didLand = true;
        this.hopVy = 0;
      }
    }

    // Smooth lean/roll into turns (negative Z leans LEFT/+X when steerAngle > 0)
    const targetLean = THREE.MathUtils.clamp(-this.speed * this.steerAngle * 0.075, -0.36, 0.36);
    this.leanRoll += (targetLean - this.leanRoll) * Math.min(1, 10 * dt);

    const targetHopPitch = this.hopY > 0.01 ? THREE.MathUtils.clamp(-this.hopVy * 0.045, -0.22, 0.18) : 0;
    this.hopPitch += (targetHopPitch - this.hopPitch) * Math.min(1, 10 * dt);

    this.bike.leanGroup.rotation.z = this.leanRoll;
    this.bike.leanGroup.rotation.x = this.hopPitch;

    // Wheel & crank spin proportional to speed
    const wheelSpin = (this.speed * dt) / this.bike.wheelRadius;
    this.bike.frontWheel.rotation.x += wheelSpin;
    this.bike.rearWheel.rotation.x += wheelSpin;
    if (throttle > 0.04 && this.speed > 0.1) {
      this.bike.crankPivot.rotation.x += this.speed * dt * 1.9;
    }

    this.syncTransform();

    return {
      impactIntensity,
      impactX,
      impactZ,
      hitSolid,
      surface,
      didHop,
      didLand,
    };
  }

  private syncTransform(): void {
    this.bike.root.position.set(this.x, this.hopY, this.z);
    this.bike.root.rotation.y = this.heading;
    this.bike.shadowMesh.position.y = 0.04 - this.hopY;
    const shadowScale = Math.max(0.58, 1 - this.hopY * 0.32);
    this.bike.shadowMesh.scale.set(0.62 * shadowScale, 1, 1.38 * shadowScale);
  }
}

/**
 * Playable on-foot walker with camera-relative WASD/Arrow movement, sprint jog,
 * light jump, and solid building collisions.
 */
export class PlayerWalker implements ActivePlayerActor {
  public x = 0;
  public z = 115;
  public heading = Math.PI;
  public speed = 0;
  public hopY = 0;

  private hopVy = 0;
  private readonly walkRadius = 0.48;

  public reset(spawn = { x: 0, z: 115, heading: Math.PI }): void {
    this.x = spawn.x;
    this.z = spawn.z;
    this.heading = spawn.heading;
    this.speed = 0;
    this.hopY = 0;
    this.hopVy = 0;
  }

  public getSpeedMph(): number {
    return Math.abs(this.speed) * MPS_TO_MPH;
  }

  public scrubSpeed(factor: number): void {
    this.speed *= factor;
  }

  public hardStop(): void {
    this.speed = 0;
  }

  public applyImpulseBounce(nx: number, nz: number, pushDist: number): void {
    this.x += nx * pushDist;
    this.z += nz * pushDist;
    this.speed = 0;
  }

  public update(
    dt: number,
    input: InputState,
    world: CityWorld,
    camFwdX: number,
    camFwdZ: number,
  ): WalkUpdateResult {
    const surface = world.getSurface(this.x, this.z);
    const inFwd = input.throttleAmount - input.brakeAmount;
    const inRight = -input.steerAxis; // steerAxis +1 = LEFT -> right = -1

    const camRightX = -camFwdZ;
    const camRightZ = camFwdX;
    let mx = camFwdX * inFwd + camRightX * inRight;
    let mz = camFwdZ * inFwd + camRightZ * inRight;
    const len = Math.hypot(mx, mz);
    const moving = len > 0.08;
    const sprinting = moving && input.sprint;

    if (moving) {
      const mag = Math.min(1, len);
      mx /= len;
      mz /= len;
      const targetSpeed = (sprinting ? 4.1 : 2.4) * mag;
      this.speed += (targetSpeed - this.speed) * Math.min(1, 14 * dt);

      const nx = this.x + mx * this.speed * dt;
      const nz = this.z + mz * this.speed * dt;
      const col = world.resolveCollisions(nx, nz, this.walkRadius);
      this.x = col.x;
      this.z = col.z;

      const targetHeading = Math.atan2(mx, mz);
      this.heading = lerpAngle(this.heading, targetHeading, Math.min(1, 12 * dt));
    } else {
      this.speed *= Math.max(0, 1 - 14 * dt);
      if (this.speed < 0.05) this.speed = 0;
    }

    let didHop = false;
    let didLand = false;
    if (input.hopPressed && this.hopY <= 0.001) {
      this.hopVy = 3.6;
      didHop = true;
    }
    if (this.hopY > 0 || this.hopVy > 0) {
      this.hopVy -= 15.5 * dt;
      this.hopY += this.hopVy * dt;
      if (this.hopY <= 0) {
        this.hopY = 0;
        if (this.hopVy < -1.2) didLand = true;
        this.hopVy = 0;
      }
    }

    return {
      moving,
      sprinting,
      surface,
      didHop,
      didLand,
      moveSpeed: this.speed,
    };
  }
}
