import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export type BoyAnimState = 'walk' | 'idle' | 'sitting_idle';

const BOY_MODEL_URL = '/assets/models/characters/boy_hoodie_rigged.glb';

interface FallbackRig {
  group: THREE.Group;
  body: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
}

function buildFallbackBoy(): FallbackRig {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = 0.78;
  group.add(body);

  const hoodieMat = new THREE.MeshStandardMaterial({ color: 0x3b6e8c, roughness: 0.75 });
  const jeansMat = new THREE.MeshStandardMaterial({ color: 0x2c3748, roughness: 0.85 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xf1c29b, roughness: 0.72 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.75 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x3f2d22, roughness: 0.85 });

  // Torso hoodie
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 0.24), hoodieMat);
  torso.position.y = 0.26;
  torso.castShadow = true;
  body.add(torso);

  // Hood collar
  const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.14, 10), hoodieMat);
  hood.position.set(0, 0.52, -0.02);
  body.add(hood);

  // Head + hair cap
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), skinMat);
  head.position.set(0, 0.72, 0);
  head.castShadow = true;
  body.add(head);

  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.175, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat);
  hair.position.set(0, 0.74, -0.01);
  body.add(hair);

  const makeArm = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.27, 0.46, 0);
    const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.42, 0.12), hoodieMat);
    sleeve.position.y = -0.2;
    sleeve.castShadow = true;
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), skinMat);
    hand.position.y = -0.43;
    pivot.add(sleeve, hand);
    body.add(pivot);
    return pivot;
  };

  const makeLeg = (sideX: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX * 0.11, 0.78, 0);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.66, 0.16), jeansMat);
    leg.position.y = -0.33;
    leg.castShadow = true;
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.24), shoeMat);
    shoe.position.set(0, -0.71, 0.04);
    shoe.castShadow = true;
    pivot.add(leg, shoe);
    group.add(pivot);
    return pivot;
  };

  return {
    group,
    body,
    leftArm: makeArm(1),
    rightArm: makeArm(-1),
    leftLeg: makeLeg(1),
    rightLeg: makeLeg(-1),
  };
}

/**
 * Loads the rigged hoodie boy GLB from /assets/models/characters/boy_hoodie_rigged.glb
 * with AnimationMixer blending (`walk`, `idle` -> `fishing_idle`, `sitting_idle`).
 * Falls back gracefully to a procedural hoodie-boy rig while loading or on error.
 * Strict local convention: forward = +Z, feet = y:0, height ≈ 1.75m.
 */
export class BoyCharacter {
  public readonly root = new THREE.Group();

  private readonly fallback: FallbackRig;
  private glbLoaded = false;
  private mixer: THREE.AnimationMixer | null = null;
  private readonly actions = new Map<BoyAnimState, THREE.AnimationAction>();
  private currentAnim: BoyAnimState | null = null;
  private desiredAnim: BoyAnimState = 'idle';
  private desiredTimeScale = 1;
  private animPhase = 0;

  constructor() {
    this.fallback = buildFallbackBoy();
    this.root.add(this.fallback.group);
    void this.loadGlb();
  }

  private async loadGlb(): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(BOY_MODEL_URL);
      const model = gltf.scene;
      model.updateMatrixWorld(true);

      const box = new THREE.Box3().setFromObject(model);
      if (box.isEmpty()) return;
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const scale = 1.75 / Math.max(0.01, size.y);

      const wrapper = new THREE.Group();
      model.position.set(-center.x, -box.min.y, -center.z);
      // Native boy_hoodie_rigged.glb already faces +Z (matches Open M-Town forward = +Z)
      model.rotation.y = 0;
      model.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
          if (obj instanceof THREE.SkinnedMesh) {
            obj.frustumCulled = false;
          }
        }
      });

      wrapper.add(model);
      wrapper.scale.setScalar(scale);

      this.root.add(wrapper);
      this.fallback.group.visible = false;
      this.glbLoaded = true;

      if (gltf.animations && gltf.animations.length > 0) {
        const mixer = new THREE.AnimationMixer(model);
        const byName = new Map<string, THREE.AnimationClip>();
        for (const clip of gltf.animations) {
          byName.set(clip.name.toLowerCase(), clip);
        }

        const pickClip = (candidates: string[]): THREE.AnimationClip | undefined => {
          for (const c of candidates) {
            const found = byName.get(c);
            if (found) return found;
          }
          return undefined;
        };

        const walkClip = pickClip(['walk']) ?? gltf.animations[0];
        const idleClip = pickClip(['fishing_idle', 'idle']) ?? gltf.animations[0];
        const sitClip = pickClip(['sitting_idle', 'sitting']) ?? idleClip;

        const register = (state: BoyAnimState, clip: THREE.AnimationClip) => {
          const action = mixer.clipAction(clip);
          action.setLoop(THREE.LoopRepeat, Infinity);
          this.actions.set(state, action);
        };

        register('walk', walkClip);
        register('idle', idleClip);
        register('sitting_idle', sitClip);

        this.mixer = mixer;
        this.currentAnim = null;
        this.applyGlbAnim(this.desiredAnim, 0, this.desiredTimeScale);
        mixer.update(0);
      }
    } catch {
      // Keep procedural fallback rig visible
      this.fallback.group.visible = true;
    }
  }

  private applyGlbAnim(state: BoyAnimState, fadeSec: number, timeScale: number): void {
    const next = this.actions.get(state);
    if (!next) return;
    next.timeScale = timeScale;
    if (this.currentAnim === state) return;

    const prev = this.currentAnim ? this.actions.get(this.currentAnim) : null;
    next.reset();
    next.setEffectiveWeight(1);
    if (prev && fadeSec > 0) {
      prev.fadeOut(fadeSec);
      next.fadeIn(fadeSec);
    } else if (prev) {
      prev.stop();
    }
    next.play();
    this.currentAnim = state;
  }

  public setAnimation(state: BoyAnimState, timeScale = 1): void {
    this.desiredAnim = state;
    this.desiredTimeScale = timeScale;
    if (this.mixer) {
      this.applyGlbAnim(state, 0.18, timeScale);
    }
  }

  public update(dt: number, strideSpeed = 0): void {
    if (this.glbLoaded && this.mixer) {
      this.mixer.update(dt);
      return;
    }

    // Procedural fallback animation
    this.animPhase += dt * (this.desiredAnim === 'walk' ? Math.max(4, strideSpeed * 3.1) : 2.2);
    if (this.desiredAnim === 'sitting_idle') {
      this.fallback.body.position.y = 0.78;
      this.fallback.body.rotation.x = 0.14;
      this.fallback.leftLeg.rotation.x = -1.15;
      this.fallback.rightLeg.rotation.x = -1.15;
      this.fallback.leftArm.rotation.x = -0.82;
      this.fallback.rightArm.rotation.x = -0.82;
    } else if (this.desiredAnim === 'walk') {
      const s = Math.sin(this.animPhase);
      this.fallback.body.position.y = 0.78 + Math.abs(Math.cos(this.animPhase)) * 0.04;
      this.fallback.body.rotation.x = 0.06;
      this.fallback.leftLeg.rotation.x = s * 0.55;
      this.fallback.rightLeg.rotation.x = -s * 0.55;
      this.fallback.leftArm.rotation.x = -s * 0.45;
      this.fallback.rightArm.rotation.x = s * 0.45;
    } else {
      const breath = Math.sin(this.animPhase) * 0.015;
      this.fallback.body.position.y = 0.78 + breath;
      this.fallback.body.rotation.x = 0;
      this.fallback.leftLeg.rotation.x = 0;
      this.fallback.rightLeg.rotation.x = 0;
      this.fallback.leftArm.rotation.x = 0.05;
      this.fallback.rightArm.rotation.x = 0.05;
    }
  }

  public mountTo(
    parent: THREE.Object3D,
    pos: { x: number; y: number; z: number },
    rotX = 0,
    rotY = 0,
  ): void {
    if (this.root.parent !== parent) {
      parent.add(this.root);
    }
    this.root.position.set(pos.x, pos.y, pos.z);
    this.root.rotation.set(rotX, rotY, 0);
    this.root.visible = true;
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }
}
