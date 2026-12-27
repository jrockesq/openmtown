import * as THREE from 'three';
import { KnockableProp, PropKind } from './types';

interface Particle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  gravity: number;
  age: number;
  life: number;
  kind: 'spark' | 'dirt' | 'dust';
  bounced: boolean;
}

export class EffectsManager {
  private readonly particles: Particle[] = [];
  private readonly maxParticles = 220;

  private readonly sparkGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
  private readonly dirtGeo = new THREE.BoxGeometry(0.22, 0.18, 0.22);
  private readonly dustGeo = new THREE.DodecahedronGeometry(0.45, 0);

  private readonly sparkMats = [
    new THREE.MeshBasicMaterial({ color: 0xfff2a6 }),
    new THREE.MeshBasicMaterial({ color: 0xffb703 }),
    new THREE.MeshBasicMaterial({ color: 0xff6b00 }),
  ];
  private readonly dirtMats = [
    new THREE.MeshStandardMaterial({ color: 0x624428, roughness: 0.96 }),
    new THREE.MeshStandardMaterial({ color: 0x4c7c34, roughness: 0.95 }),
    new THREE.MeshStandardMaterial({ color: 0x876a45, roughness: 0.96 }),
  ];

  constructor(private readonly scene: THREE.Scene) {}

  private pushParticle(p: Particle): void {
    while (this.particles.length >= this.maxParticles) {
      const oldest = this.particles.shift()!;
      this.scene.remove(oldest.mesh);
      if (oldest.kind === 'dust') {
        (oldest.mesh.material as THREE.Material).dispose();
      }
    }
    this.scene.add(p.mesh);
    this.particles.push(p);
  }

  public spawnSparks(
    x: number,
    y: number,
    z: number,
    count = 14,
    dirX = 0,
    dirZ = 0,
  ): void {
    for (let i = 0; i < count; i++) {
      const mat = this.sparkMats[i % this.sparkMats.length];
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.set(x, y, z);
      const angle = Math.random() * Math.PI * 2;
      const spd = 3.5 + Math.random() * 8.5;
      this.pushParticle({
        mesh,
        vx: Math.cos(angle) * spd + dirX * 3.0,
        vy: 3.0 + Math.random() * 6.5,
        vz: Math.sin(angle) * spd + dirZ * 3.0,
        rx: (Math.random() - 0.5) * 14,
        ry: (Math.random() - 0.5) * 14,
        gravity: -20,
        age: 0,
        life: 0.35 + Math.random() * 0.28,
        kind: 'spark',
        bounced: false,
      });
    }
  }

  public spawnDirtClods(x: number, z: number, vx: number, vz: number): void {
    for (let i = 0; i < 2; i++) {
      const mat = this.dirtMats[Math.floor(Math.random() * this.dirtMats.length)];
      const mesh = new THREE.Mesh(this.dirtGeo, mat);
      mesh.position.set(
        x + (Math.random() - 0.5) * 0.5,
        0.22,
        z + (Math.random() - 0.5) * 0.5,
      );
      const scale = 0.7 + Math.random() * 0.9;
      mesh.scale.setScalar(scale);
      this.pushParticle({
        mesh,
        vx: -vx * (0.28 + Math.random() * 0.25) + (Math.random() - 0.5) * 2.6,
        vy: 1.8 + Math.random() * 2.4,
        vz: -vz * (0.28 + Math.random() * 0.25) + (Math.random() - 0.5) * 2.6,
        rx: (Math.random() - 0.5) * 10,
        ry: (Math.random() - 0.5) * 10,
        gravity: -16,
        age: 0,
        life: 0.45 + Math.random() * 0.25,
        kind: 'dirt',
        bounced: false,
      });
    }
  }

  public spawnDustPuff(x: number, y: number, z: number, count = 10): void {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: i % 2 === 0 ? 0xd9ccb2 : 0xbcae91,
        transparent: true,
        opacity: 0.72,
        roughness: 1,
      });
      const mesh = new THREE.Mesh(this.dustGeo, mat);
      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const spd = 1.6 + Math.random() * 3.8;
      mesh.position.set(x + Math.cos(ang) * 0.4, y + 0.3, z + Math.sin(ang) * 0.4);
      const initS = 0.6 + Math.random() * 0.7;
      mesh.scale.setScalar(initS);
      this.pushParticle({
        mesh,
        vx: Math.cos(ang) * spd,
        vy: 1.1 + Math.random() * 2.4,
        vz: Math.sin(ang) * spd,
        rx: (Math.random() - 0.5) * 2,
        ry: (Math.random() - 0.5) * 2,
        gravity: -2.0,
        age: 0,
        life: 0.55 + Math.random() * 0.35,
        kind: 'dust',
        bounced: false,
      });
    }
  }

  public updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.scene.remove(p.mesh);
        if (p.kind === 'dust') {
          (p.mesh.material as THREE.Material).dispose();
        }
        this.particles.splice(i, 1);
        continue;
      }

      p.vy += p.gravity * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.rx * dt;
      p.mesh.rotation.y += p.ry * dt;

      const t = p.age / p.life;

      if (p.kind === 'spark') {
        if (p.mesh.position.y < 0.08 && !p.bounced) {
          p.mesh.position.y = 0.08;
          p.vy = Math.abs(p.vy) * 0.42;
          p.vx *= 0.72;
          p.vz *= 0.72;
          p.bounced = true;
        }
        p.mesh.scale.setScalar(Math.max(0.05, 1 - t * 0.85));
      } else if (p.kind === 'dirt') {
        if (p.mesh.position.y < 0.09) {
          p.mesh.position.y = 0.09;
          p.vy *= -0.25;
          p.vx *= 0.6;
          p.vz *= 0.6;
        }
        p.mesh.scale.setScalar(Math.max(0.05, 1 - t * 0.7));
      } else {
        // Dust expands and fades
        p.vx *= Math.pow(0.25, dt);
        p.vz *= Math.pow(0.25, dt);
        p.mesh.scale.setScalar(0.85 + t * 2.1);
        const m = p.mesh.material as THREE.MeshStandardMaterial;
        m.opacity = 0.72 * (1 - t);
      }
    }
  }

  /**
   * Checks player collisions against upright knockable props & animates launched props.
   * Returns array of newly knocked prop kinds.
   */
  public updateKnockableProps(
    dt: number,
    props: KnockableProp[],
    playerX: number,
    playerZ: number,
    playerVx: number,
    playerVz: number,
    playerSpeed: number,
  ): PropKind[] {
    const hitKinds: PropKind[] = [];
    const carRadius = 1.65;
    const moving = Math.abs(playerSpeed) > 1.1;

    for (const prop of props) {
      if (!prop.knocked) {
        if (!moving) continue;
        const dx = prop.baseX - playerX;
        const dz = prop.baseZ - playerZ;
        const dist = Math.hypot(dx, dz);
        if (dist < carRadius + prop.radius) {
          prop.knocked = true;
          prop.bounces = 0;
          prop.settled = false;

          const spd = Math.abs(playerSpeed);
          const scatter = (Math.random() - 0.5) * 4.5;
          const outX = dist > 0.01 ? dx / dist : 0;
          const outZ = dist > 0.01 ? dz / dist : 1;

          prop.vx = playerVx * 1.18 + outX * 4.0 + scatter;
          prop.vz = playerVz * 1.18 + outZ * 4.0 - scatter;
          prop.vy = 5.4 + Math.min(7.5, spd * 0.34);

          const tumbleScale = 5.5 + Math.min(7.0, spd * 0.25);
          prop.rx = (Math.random() > 0.5 ? 1 : -1) * (tumbleScale + Math.random() * 2.5);
          prop.ry = (Math.random() - 0.5) * 8.0;
          prop.rz = (Math.random() - 0.5) * tumbleScale;

          if (prop.kind === 'sign' || prop.kind === 'lamp') {
            this.spawnSparks(prop.baseX, 1.0, prop.baseZ, 12, outX, outZ);
          }
          this.spawnDustPuff(prop.baseX, 0.2, prop.baseZ, 6);
          hitKinds.push(prop.kind);
        }
      } else if (!prop.settled) {
        prop.vy -= 22 * dt;
        prop.mesh.position.x += prop.vx * dt;
        prop.mesh.position.y += prop.vy * dt;
        prop.mesh.position.z += prop.vz * dt;
        prop.mesh.rotation.x += prop.rx * dt;
        prop.mesh.rotation.y += prop.ry * dt;
        prop.mesh.rotation.z += prop.rz * dt;

        const floorY = prop.kind === 'fence' ? 0.5 : prop.kind === 'cone' ? 0.35 : 0.32;
        if (prop.mesh.position.y <= floorY) {
          prop.mesh.position.y = floorY;
          prop.bounces += 1;
          if (prop.bounces === 1) {
            this.spawnDustPuff(prop.mesh.position.x, 0.2, prop.mesh.position.z, 7);
          }
          if (prop.bounces <= 2 && Math.abs(prop.vy) > 1.8) {
            prop.vy = Math.abs(prop.vy) * 0.42;
            prop.vx *= 0.62;
            prop.vz *= 0.62;
            prop.rx *= 0.55;
            prop.ry *= 0.55;
            prop.rz *= 0.55;
          } else {
            prop.vx = 0;
            prop.vy = 0;
            prop.vz = 0;
            prop.rx = 0;
            prop.ry = 0;
            prop.rz = 0;
            prop.settled = true;
            // Rest visibly knocked over on the ground
            prop.mesh.rotation.x = prop.kind === 'cone' ? Math.PI * 0.48 : Math.PI * 0.49;
          }
        }
      }
    }

    return hitKinds;
  }

  public resetProps(props: KnockableProp[]): void {
    for (const p of props) {
      p.knocked = false;
      p.settled = false;
      p.bounces = 0;
      p.vx = 0;
      p.vy = 0;
      p.vz = 0;
      p.rx = 0;
      p.ry = 0;
      p.rz = 0;
      p.mesh.position.set(p.baseX, p.baseY, p.baseZ);
      p.mesh.rotation.set(0, p.baseRotY, 0);
    }
  }

  public clearParticles(): void {
    for (const p of this.particles) {
      this.scene.remove(p.mesh);
      if (p.kind === 'dust') {
        (p.mesh.material as THREE.Material).dispose();
      }
    }
    this.particles.length = 0;
  }
}
