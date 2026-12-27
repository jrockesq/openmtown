import * as THREE from 'three';

export interface BuiltBike {
  root: THREE.Group;
  leanGroup: THREE.Group;
  steerPivot: THREE.Group;
  frontWheel: THREE.Group;
  rearWheel: THREE.Group;
  crankPivot: THREE.Group;
  riderMount: THREE.Group;
  shadowMesh: THREE.Mesh;
  wheelRadius: number;
  setColor(hex: number): void;
}

const TIRE_MAT = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.92 });
const RIM_MAT = new THREE.MeshStandardMaterial({ color: 0xd9e0e6, metalness: 0.82, roughness: 0.24 });
const SPOKE_MAT = new THREE.MeshStandardMaterial({ color: 0xb0b8c2, metalness: 0.85, roughness: 0.28 });
const DARK_METAL_MAT = new THREE.MeshStandardMaterial({ color: 0x22272e, metalness: 0.55, roughness: 0.45 });
const SADDLE_MAT = new THREE.MeshStandardMaterial({ color: 0x2c221d, roughness: 0.78 });
const GRIP_MAT = new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.86 });
const LIGHT_MAT = new THREE.MeshStandardMaterial({
  color: 0xfff8dc,
  emissive: 0xffeaa8,
  emissiveIntensity: 1.6,
});
const REFLECTOR_MAT = new THREE.MeshStandardMaterial({
  color: 0xd92626,
  emissive: 0xff2222,
  emissiveIntensity: 0.9,
});

function makeTube(
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  mat: THREE.Material,
  radialSegments = 8,
): THREE.Mesh {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, len, radialSegments),
    mat,
  );
  mesh.position.addVectors(a, b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function makeSpokedWheel(radius: number): THREE.Group {
  const wg = new THREE.Group();

  // Tire torus lies in XY plane by default -> rotate Y by PI/2 to lie in YZ plane (spins around local X)
  const tire = new THREE.Mesh(new THREE.TorusGeometry(radius - 0.03, 0.036, 10, 28), TIRE_MAT);
  tire.rotation.y = Math.PI / 2;
  tire.castShadow = true;
  wg.add(tire);

  // Inner alloy rim
  const rim = new THREE.Mesh(new THREE.TorusGeometry(radius - 0.068, 0.015, 8, 24), RIM_MAT);
  rim.rotation.y = Math.PI / 2;
  wg.add(rim);

  // Hub cylinder along X
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.11, 10), DARK_METAL_MAT);
  hub.rotation.z = Math.PI / 2;
  wg.add(hub);

  // 6 crossed spoke rods (12 visible radial spokes)
  const spokeLen = (radius - 0.072) * 2;
  for (let i = 0; i < 6; i++) {
    const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, spokeLen, 5), SPOKE_MAT);
    spoke.rotation.x = (i * Math.PI) / 6;
    wg.add(spoke);
  }

  return wg;
}

/**
 * Builds a lightweight sculpted multi-part 3D bicycle.
 * Strict local axes: front = +Z, rear = -Z, LEFT = +X, RIGHT = -X, up = +Y.
 */
export function buildSculptedBike(colorHex: number): BuiltBike {
  const wheelRadius = 0.36;
  const root = new THREE.Group();

  // Soft ground contact shadow directly under bike
  const shadowGeo = new THREE.CircleGeometry(0.75, 18);
  shadowGeo.rotateX(-Math.PI / 2);
  shadowGeo.scale(0.62, 1, 1.38);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x0b1016,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.y = 0.04;
  root.add(shadowMesh);

  // Lean group rolls into turns around the tire contact patch
  const leanGroup = new THREE.Group();
  root.add(leanGroup);

  const frameMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: 0.32,
    metalness: 0.36,
  });

  // --- Diamond Frame Key Points ---
  const bb = new THREE.Vector3(0, 0.34, -0.06); // bottom bracket
  const seatCluster = new THREE.Vector3(0, 0.80, -0.22);
  const headTop = new THREE.Vector3(0, 0.88, 0.42);
  const headBot = new THREE.Vector3(0, 0.64, 0.47);
  const rearAxleL = new THREE.Vector3(0.065, wheelRadius, -0.56);
  const rearAxleR = new THREE.Vector3(-0.065, wheelRadius, -0.56);

  // Main triangle + head tube
  leanGroup.add(
    makeTube(bb, seatCluster, 0.024, frameMat), // seat tube
    makeTube(seatCluster, headTop, 0.023, frameMat), // top tube
    makeTube(bb, headBot, 0.027, frameMat), // down tube
    makeTube(headBot, headTop, 0.028, frameMat), // head tube
  );

  // Rear stays
  leanGroup.add(
    makeTube(new THREE.Vector3(0.03, bb.y, bb.z), rearAxleL, 0.015, frameMat),
    makeTube(new THREE.Vector3(-0.03, bb.y, bb.z), rearAxleR, 0.015, frameMat),
    makeTube(new THREE.Vector3(0.028, seatCluster.y - 0.03, seatCluster.z), rearAxleL, 0.014, frameMat),
    makeTube(new THREE.Vector3(-0.028, seatCluster.y - 0.03, seatCluster.z), rearAxleR, 0.014, frameMat),
  );

  // Seatpost & sculpted saddle
  const saddleBase = new THREE.Vector3(0, 0.96, -0.26);
  leanGroup.add(makeTube(seatCluster, saddleBase, 0.018, DARK_METAL_MAT));
  const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.28), SADDLE_MAT);
  saddle.position.set(0, 0.98, -0.24);
  saddle.castShadow = true;
  leanGroup.add(saddle);

  // Rear red reflector
  const reflector = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.03), REFLECTOR_MAT);
  reflector.position.set(0, 0.90, -0.35);
  leanGroup.add(reflector);

  // --- Crankset & Spinning Pedals ---
  const crankPivot = new THREE.Group();
  crankPivot.position.copy(bb);

  const chainring = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.018, 16), DARK_METAL_MAT);
  chainring.rotation.z = Math.PI / 2;
  chainring.position.x = -0.055;
  crankPivot.add(chainring);

  for (const [sideX, angle] of [
    [1, 0],
    [-1, Math.PI],
  ] as const) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.16, 0.028), RIM_MAT);
    const armY = Math.cos(angle) * 0.075;
    arm.position.set(sideX * 0.075, armY, 0);
    const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.024, 0.095), DARK_METAL_MAT);
    pedal.position.set(sideX * 0.125, Math.cos(angle) * 0.15, 0);
    crankPivot.add(arm, pedal);
  }
  leanGroup.add(crankPivot);

  // --- Rear Spoked Wheel ---
  const rearWheel = makeSpokedWheel(wheelRadius);
  rearWheel.position.set(0, wheelRadius, -0.56);
  leanGroup.add(rearWheel);

  // --- Pivoting Front Steering Assembly (Fork + Handlebars + Front Wheel) ---
  const steerPivot = new THREE.Group();
  steerPivot.position.set(0, 0, 0.50);
  leanGroup.add(steerPivot);

  const forkCrown = new THREE.Vector3(0, 0.64, -0.03);
  const frontAxleL = new THREE.Vector3(0.065, wheelRadius, 0.08);
  const frontAxleR = new THREE.Vector3(-0.065, wheelRadius, 0.08);

  steerPivot.add(
    makeTube(forkCrown, frontAxleL, 0.018, frameMat),
    makeTube(forkCrown, frontAxleR, 0.018, frameMat),
  );

  // Stem + riser
  const stemBase = new THREE.Vector3(0, 0.88, -0.08);
  const stemTop = new THREE.Vector3(0, 1.03, -0.06);
  const barCenter = new THREE.Vector3(0, 1.04, 0.0);
  steerPivot.add(
    makeTube(stemBase, stemTop, 0.019, DARK_METAL_MAT),
    makeTube(stemTop, barCenter, 0.018, DARK_METAL_MAT),
  );

  // Wide cruiser handlebars + rubber grips
  for (const sx of [-1, 1]) {
    const mid = new THREE.Vector3(sx * 0.22, 1.06, -0.02);
    const tip = new THREE.Vector3(sx * 0.34, 1.05, -0.08);
    steerPivot.add(
      makeTube(barCenter, mid, 0.015, RIM_MAT),
      makeTube(mid, tip, 0.021, GRIP_MAT),
    );
  }

  // Front LED bike headlight
  const lampBody = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.048, 0.08, 10), DARK_METAL_MAT);
  lampBody.rotation.x = Math.PI / 2;
  lampBody.position.set(0, 0.99, 0.05);
  const lampLens = new THREE.Mesh(new THREE.CircleGeometry(0.036, 10), LIGHT_MAT);
  lampLens.position.set(0, 0.99, 0.092);
  steerPivot.add(lampBody, lampLens);

  // Front Spoked Wheel
  const frontWheel = makeSpokedWheel(wheelRadius);
  frontWheel.position.set(0, wheelRadius, 0.08);
  steerPivot.add(frontWheel);

  // --- Rider Mount (positioned so boy's sitting_idle hips rest squarely on saddle) ---
  const riderMount = new THREE.Group();
  riderMount.position.set(0, 0.45, -0.23);
  riderMount.rotation.x = 0.14;
  leanGroup.add(riderMount);

  return {
    root,
    leanGroup,
    steerPivot,
    frontWheel,
    rearWheel,
    crankPivot,
    riderMount,
    shadowMesh,
    wheelRadius,
    setColor(hex: number) {
      frameMat.color.setHex(hex);
    },
  };
}
