import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  DeliveryStop,
  KnockableProp,
  PropKind,
  SignKind,
  SurfaceType,
} from '../types';
import {
  createCrosswalkTexture,
  createFacadeTexture,
  createGrassTexture,
  createIntersectionTexture,
  createRoundaboutTexture,
  createSignTexture,
  createSimpleRoofTexture,
  createSkyGradientTexture,
  createStraightRoadTexture,
} from '../textures';
import { CityMapData, MapBuilding } from './mapTypes';

interface RoadSeg {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  dx: number;
  dz: number;
  lenSq: number;
  halfW: number;
  name: string;
  speedLimit: number;
  surface: 'asphalt' | 'gravel';
}

interface BuildingOBB {
  x: number;
  z: number;
  hw: number;
  hd: number;
  cos: number;
  sin: number;
  maxR: number;
}

interface CircleCol {
  x: number;
  z: number;
  radius: number;
}

export interface CityWorld {
  map: CityMapData;
  stops: DeliveryStop[];
  knockableProps: KnockableProp[];
  getSurface(x: number, z: number): SurfaceType;
  getSpeedLimit(x: number, z: number): number;
  getZoneLabel(x: number, z: number): string;
  resolveCollisions(
    x: number,
    z: number,
    radius: number,
  ): { x: number; z: number; hit: boolean; nx: number; nz: number; contactX: number; contactZ: number };
  updateShadowFollow(x: number, z: number): void;
}

export async function loadMontpelierMap(url = '/maps/montpelier.json'): Promise<CityMapData> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load map ${url}: HTTP ${res.status}`);
  }
  return (await res.json()) as CityMapData;
}

function makeRibbonSegmentGeo(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  width: number,
  y: number,
  uvMetersPerTile: number,
): THREE.BufferGeometry | null {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 0.2) return null;

  const nx = -dz / len;
  const nz = dx / len;
  const hw = width * 0.5;
  const vMax = len / uvMetersPerTile;

  // 4 corners in CCW order when viewed from +Y
  const positions = new Float32Array([
    ax - nx * hw, y, az - nz * hw,
    ax + nx * hw, y, az + nz * hw,
    bx + nx * hw, y, bz + nz * hw,
    bx - nx * hw, y, bz - nz * hw,
  ]);
  const normals = new Float32Array([
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    1, vMax,
    0, vMax,
  ]);
  const indices = [0, 1, 2, 0, 2, 3];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function safeMerge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(nonIndexed, false);
  for (const g of geos) g.dispose();
  for (const g of nonIndexed) g.dispose();
  return merged;
}

export function buildCityWorld(scene: THREE.Scene, map: CityMapData): CityWorld {
  const knockableProps: KnockableProp[] = [];
  const stops: DeliveryStop[] = map.landmarks.map((lm) => ({
    id: lm.id,
    name: lm.name,
    x: lm.x,
    z: lm.z,
    padRadius: lm.padRadius,
    headingHint: lm.roadAngle,
  }));

  const cellSize = 60;
  const roadGrid = new Map<string, RoadSeg[]>();
  const obbGrid = new Map<string, BuildingOBB[]>();
  const circleGrid = new Map<string, CircleCol[]>();

  const cellKey = (cx: number, cz: number) => `${cx},${cz}`;

  const addRoadToGrid = (seg: RoadSeg) => {
    const pad = seg.halfW + 10;
    const minCX = Math.floor((Math.min(seg.ax, seg.bx) - pad) / cellSize);
    const maxCX = Math.floor((Math.max(seg.ax, seg.bx) + pad) / cellSize);
    const minCZ = Math.floor((Math.min(seg.az, seg.bz) - pad) / cellSize);
    const maxCZ = Math.floor((Math.max(seg.az, seg.bz) + pad) / cellSize);
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const k = cellKey(cx, cz);
        let arr = roadGrid.get(k);
        if (!arr) {
          arr = [];
          roadGrid.set(k, arr);
        }
        arr.push(seg);
      }
    }
  };

  const addOBBToGrid = (obb: BuildingOBB) => {
    const pad = obb.maxR + 4;
    const minCX = Math.floor((obb.x - pad) / cellSize);
    const maxCX = Math.floor((obb.x + pad) / cellSize);
    const minCZ = Math.floor((obb.z - pad) / cellSize);
    const maxCZ = Math.floor((obb.z + pad) / cellSize);
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const k = cellKey(cx, cz);
        let arr = obbGrid.get(k);
        if (!arr) {
          arr = [];
          obbGrid.set(k, arr);
        }
        arr.push(obb);
      }
    }
  };

  const addCircleToGrid = (col: CircleCol) => {
    const pad = col.radius + 4;
    const minCX = Math.floor((col.x - pad) / cellSize);
    const maxCX = Math.floor((col.x + pad) / cellSize);
    const minCZ = Math.floor((col.z - pad) / cellSize);
    const maxCZ = Math.floor((col.z + pad) / cellSize);
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const k = cellKey(cx, cz);
        let arr = circleGrid.get(k);
        if (!arr) {
          arr = [];
          circleGrid.set(k, arr);
        }
        arr.push(col);
      }
    }
  };

  const registerKnockable = (
    mesh: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    rotY: number,
    radius: number,
    kind: PropKind,
  ) => {
    knockableProps.push({
      mesh,
      baseX: x,
      baseY: y,
      baseZ: z,
      baseRotY: rotY,
      radius,
      kind,
      knocked: false,
      vx: 0,
      vy: 0,
      vz: 0,
      rx: 0,
      ry: 0,
      rz: 0,
      bounces: 0,
      settled: false,
    });
  };

  // --- Atmosphere, Sky Dome & Dynamic Shadow-Following Sun ---
  scene.background = new THREE.Color(0xdce8f2);
  scene.fog = new THREE.Fog(0xdce8f2, 240, 1080);

  const skyGeo = new THREE.SphereGeometry(1650, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({
    map: createSkyGradientTexture(),
    side: THREE.BackSide,
    fog: false,
  });
  scene.add(new THREE.Mesh(skyGeo, skyMat));

  const hemi = new THREE.HemisphereLight(0x9fd2ff, 0x9b8963, 0.82);
  hemi.position.set(0, 220, 0);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff1d0, 1.85);
  const sunOffset = new THREE.Vector3(85, 135, 65);
  sun.position.copy(sunOffset);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 420;
  const sc = 120;
  sun.shadow.camera.left = -sc;
  sun.shadow.camera.right = sc;
  sun.shadow.camera.top = sc;
  sun.shadow.camera.bottom = -sc;
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  scene.add(sun.target);

  // --- Terrain Planes ---
  const ruralGrassTex = createGrassTexture(true);
  ruralGrassTex.repeat.set(90, 90);
  const outerGround = new THREE.Mesh(
    new THREE.PlaneGeometry(3800, 3800),
    new THREE.MeshStandardMaterial({ map: ruralGrassTex, roughness: 0.98 }),
  );
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.05;
  outerGround.receiveShadow = true;
  scene.add(outerGround);

  // Inner Montpelier town turf
  const townGrassTex = createGrassTexture(false);
  townGrassTex.repeat.set(42, 34);
  const townGround = new THREE.Mesh(
    new THREE.PlaneGeometry(1320, 1080),
    new THREE.MeshStandardMaterial({ map: townGrassTex, roughness: 0.96 }),
  );
  townGround.rotation.x = -Math.PI / 2;
  townGround.position.set(120, 0, 0);
  townGround.receiveShadow = true;
  scene.add(townGround);

  // --- Bear Lake Valley Foothills (STRICTLY outside outer highway bounds + generous buffer) ---
  const b = map.meta.bounds;
  const safeHalfW = Math.max(Math.abs(b.minX), Math.abs(b.maxX)) + 115;
  const safeHalfD = Math.max(Math.abs(b.minZ), Math.abs(b.maxZ)) + 115;
  const ridgeMat = new THREE.MeshStandardMaterial({ color: 0x7b8d82, roughness: 0.95 });
  const ridgeCount = 18;
  for (let i = 0; i < ridgeCount; i++) {
    const a = (i / ridgeCount) * Math.PI * 2;
    const sx = 120 + (i % 3) * 35;
    const sy = 95 + (i % 4) * 38;
    const sz = 115 + ((i + 1) % 3) * 30;
    const maxR = Math.max(sx, sz);
    const rx = Math.cos(a) * (safeHalfW + maxR + 40);
    const rz = Math.sin(a) * (safeHalfD + maxR + 40);
    const m = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 7), ridgeMat);
    m.position.set(rx, sy * 0.4, rz);
    m.scale.set(sx, sy, sz);
    scene.add(m);
  }

  // --- Merged Road Ribbons (Asphalt + Gravel) ---
  const asphaltGeos: THREE.BufferGeometry[] = [];
  const gravelGeos: THREE.BufferGeometry[] = [];
  const junctionDisks: THREE.BufferGeometry[] = [];

  for (const r of map.roads) {
    const halfW = r.width * 0.5;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [ax, az] = r.points[i];
      const [bx, bz] = r.points[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 0.25) continue;

      addRoadToGrid({
        ax,
        az,
        bx,
        bz,
        dx,
        dz,
        lenSq,
        halfW,
        name: r.name,
        speedLimit: r.speedLimit,
        surface: r.surface,
      });

      const ribbon = makeRibbonSegmentGeo(
        ax,
        az,
        bx,
        bz,
        r.width,
        r.surface === 'asphalt' ? 0.03 : 0.024,
        18,
      );
      if (ribbon) {
        if (r.surface === 'asphalt') asphaltGeos.push(ribbon);
        else gravelGeos.push(ribbon);
      }
    }

    // Small junction cap disks at vertices to eliminate cracks at bends
    for (const [px, pz] of r.points) {
      const disk = new THREE.CircleGeometry(halfW * 1.02, 12);
      disk.rotateX(-Math.PI / 2);
      disk.translate(px, r.surface === 'asphalt' ? 0.028 : 0.022, pz);
      junctionDisks.push(disk);
    }
  }

  const asphaltMat = new THREE.MeshStandardMaterial({
    map: createStraightRoadTexture(1),
    roughness: 0.9,
    metalness: 0.02,
  });
  const mergedAsphalt = safeMerge(asphaltGeos);
  if (mergedAsphalt) {
    const m = new THREE.Mesh(mergedAsphalt, asphaltMat);
    m.receiveShadow = true;
    scene.add(m);
  }

  const gravelMat = new THREE.MeshStandardMaterial({
    color: 0x8f8370,
    roughness: 0.96,
  });
  const mergedGravel = safeMerge(gravelGeos);
  if (mergedGravel) {
    const m = new THREE.Mesh(mergedGravel, gravelMat);
    m.receiveShadow = true;
    scene.add(m);
  }

  const mergedDisks = safeMerge(junctionDisks);
  if (mergedDisks) {
    const m = new THREE.Mesh(
      mergedDisks,
      new THREE.MeshStandardMaterial({ color: 0x36393f, roughness: 0.92 }),
    );
    m.receiveShadow = true;
    scene.add(m);
  }

  // Signalized intersection crisp white stop-bar pad at 4th & Washington
  const sigPad = new THREE.Mesh(
    new THREE.PlaneGeometry(15.2, 15.2),
    new THREE.MeshStandardMaterial({ map: createIntersectionTexture(), roughness: 0.9 }),
  );
  sigPad.rotation.x = -Math.PI / 2;
  sigPad.position.set(map.meta.signal.x, 0.042, map.meta.signal.z);
  sigPad.receiveShadow = true;
  scene.add(sigPad);

  // Downtown zebra crosswalk pad
  const cw = map.meta.crosswalk;
  const cwMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(14.5, 14.5),
    new THREE.MeshStandardMaterial({ map: createCrosswalkTexture(), roughness: 0.9 }),
  );
  cwMesh.rotation.x = -Math.PI / 2;
  cwMesh.rotation.z = cw.roadAngle - Math.PI / 2;
  cwMesh.position.set(cw.x, 0.045, cw.z);
  cwMesh.receiveShadow = true;
  scene.add(cwMesh);

  // --- Counter-Clockwise Roundabout at Canyon Rd & 4th St ---
  const rb = map.meta.roundabout;
  const rbMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(rb.outerR * 2, rb.outerR * 2),
    new THREE.MeshStandardMaterial({
      map: createRoundaboutTexture(),
      transparent: true,
      roughness: 0.88,
      alphaTest: 0.05,
    }),
  );
  rbMesh.rotation.x = -Math.PI / 2;
  rbMesh.position.set(rb.x, 0.05, rb.z);
  rbMesh.receiveShadow = true;
  scene.add(rbMesh);

  const rbCurb = new THREE.Mesh(
    new THREE.CylinderGeometry(rb.innerR, rb.innerR + 0.45, 0.48, 36),
    new THREE.MeshStandardMaterial({ color: 0xc2c5c8, roughness: 0.9 }),
  );
  rbCurb.position.set(rb.x, 0.24, rb.z);
  rbCurb.castShadow = true;
  rbCurb.receiveShadow = true;
  scene.add(rbCurb);

  const rbIsland = new THREE.Mesh(
    new THREE.CylinderGeometry(rb.innerR - 0.6, rb.innerR - 0.5, 0.65, 36),
    new THREE.MeshStandardMaterial({ color: 0x4e8c3d, roughness: 0.95 }),
  );
  rbIsland.position.set(rb.x, 0.34, rb.z);
  rbIsland.receiveShadow = true;
  scene.add(rbIsland);

  const rbStone = new THREE.Mesh(
    new THREE.CylinderGeometry(2.8, 3.5, 1.5, 8),
    new THREE.MeshStandardMaterial({ color: 0x9b968a, roughness: 0.9 }),
  );
  rbStone.position.set(rb.x, 1.15, rb.z);
  rbStone.castShadow = true;
  scene.add(rbStone);
  addCircleToGrid({ x: rb.x, z: rb.z, radius: rb.innerR - 0.1 });

  // --- Merged & Instanced Union Pacific Railroad ---
  const ballastGeos: THREE.BufferGeometry[] = [];
  const railGeos: THREE.BufferGeometry[] = [];
  const tieMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (const rr of map.railroads) {
    for (let i = 0; i < rr.points.length - 1; i++) {
      const [ax, az] = rr.points[i];
      const [bx, bz] = rr.points[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const bal = makeRibbonSegmentGeo(ax, az, bx, bz, 8.2, 0.052, 10);
      if (bal) ballastGeos.push(bal);

      const nx = -dz / len;
      const nz = dx / len;
      for (const ox of [-1.2, 1.2]) {
        const railGeo = makeRibbonSegmentGeo(
          ax + nx * ox,
          az + nz * ox,
          bx + nx * ox,
          bz + nz * ox,
          0.22,
          0.16,
          6,
        );
        if (railGeo) railGeos.push(railGeo);
      }

      const steps = Math.floor(len / 2.6);
      const ang = Math.atan2(dx, dz);
      for (let s = 0; s <= steps; s++) {
        const t = s / Math.max(1, steps);
        dummy.position.set(ax + dx * t, 0.08, az + dz * t);
        dummy.rotation.set(0, ang, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        tieMatrices.push(dummy.matrix.clone());
      }
    }
  }

  const mergedBallast = safeMerge(ballastGeos);
  if (mergedBallast) {
    const m = new THREE.Mesh(
      mergedBallast,
      new THREE.MeshStandardMaterial({ color: 0x7c756c, roughness: 0.98 }),
    );
    m.receiveShadow = true;
    scene.add(m);
  }
  const mergedRails = safeMerge(railGeos);
  if (mergedRails) {
    const m = new THREE.Mesh(
      mergedRails,
      new THREE.MeshStandardMaterial({ color: 0xc2cad1, metalness: 0.85, roughness: 0.28 }),
    );
    scene.add(m);
  }
  if (tieMatrices.length > 0) {
    const tieInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(3.8, 0.1, 0.36),
      new THREE.MeshStandardMaterial({ color: 0x4d3726, roughness: 0.95 }),
      tieMatrices.length,
    );
    tieMatrices.forEach((mat, i) => tieInst.setMatrixAt(i, mat));
    tieInst.instanceMatrix.needsUpdate = true;
    scene.add(tieInst);
  }

  // --- Instanced Buildings (1-2 draw calls + parapet caps across full 2 km map!) ---
  const heroBuildings: MapBuilding[] = [];
  const boxInstList: MapBuilding[] = [];
  const parapetList: MapBuilding[] = [];
  const pitchedRoofList: MapBuilding[] = [];

  for (const bld of map.buildings) {
    const cos = Math.cos(-bld.rot);
    const sin = Math.sin(-bld.rot);
    addOBBToGrid({
      x: bld.x,
      z: bld.z,
      hw: bld.w * 0.5,
      hd: bld.d * 0.5,
      cos,
      sin,
      maxR: Math.hypot(bld.w * 0.5, bld.d * 0.5),
    });

    const isNamedHero =
      (bld.type === 'school' ||
        bld.type === 'depot' ||
        (bld.type === 'civic' && Boolean(bld.name)) ||
        (bld.type === 'barn' && Boolean(bld.name))) &&
      heroBuildings.length < 18;

    if (isNamedHero) {
      heroBuildings.push(bld);
    } else {
      boxInstList.push(bld);
      if (bld.type === 'downtown' || bld.type === 'commercial' || bld.type === 'civic') {
        parapetList.push(bld);
      } else if (bld.type === 'residential' || bld.type === 'house') {
        pitchedRoofList.push(bld);
      }
    }
  }

  if (boxInstList.length > 0) {
    const bMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0.02 });
    const bInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), bMat, boxInstList.length);
    bInst.castShadow = true;
    bInst.receiveShadow = true;

    // Western main-street palette: warm brick, weathered sandstone, cream stucco, muted sage, slate gray
    const downtownPalette = [0xa65446, 0xb8644f, 0xc8ae86, 0xb99c74, 0xdfd5be, 0xe6decb, 0x8ea08c, 0x7f8a92];
    const housePalette = [0xeae2d2, 0xd9d2c5, 0xcbd5df, 0xead7c3, 0xd8e2d8, 0xe4cbb8];
    const outbuildingPalette = [0x9e483c, 0x8e867a, 0xa39887, 0x7c868c];
    const civicPalette = [0xd8d0be, 0xc6bba5, 0xbec4c8];
    const color = new THREE.Color();

    boxInstList.forEach((bld, i) => {
      dummy.position.set(bld.x, bld.h * 0.5, bld.z);
      dummy.rotation.set(0, bld.rot, 0);
      dummy.scale.set(bld.w, bld.h, bld.d);
      dummy.updateMatrix();
      bInst.setMatrixAt(i, dummy.matrix);

      const hIdx = Math.abs(Math.round(bld.x * 7 + bld.z * 13 + bld.h * 5));
      if (bld.type === 'downtown' || bld.type === 'commercial') {
        color.setHex(downtownPalette[hIdx % downtownPalette.length]);
      } else if (bld.type === 'civic') {
        color.setHex(civicPalette[hIdx % civicPalette.length]);
      } else if (bld.type === 'garage' || bld.type === 'barn') {
        color.setHex(outbuildingPalette[hIdx % outbuildingPalette.length]);
      } else {
        color.setHex(housePalette[hIdx % housePalette.length]);
      }
      bInst.setColorAt(i, color);
    });
    bInst.instanceMatrix.needsUpdate = true;
    if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
    scene.add(bInst);
  }

  // Downtown / commercial roof-trim parapet caps (1 draw call)
  if (parapetList.length > 0) {
    const pMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 });
    const pInst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pMat, parapetList.length);
    pInst.castShadow = true;
    pInst.receiveShadow = true;
    const capPalette = [0x59514a, 0x6e5b4b, 0x4b4e54, 0x877766, 0x7b4c3f];
    const pColor = new THREE.Color();

    parapetList.forEach((bld, i) => {
      dummy.position.set(bld.x, bld.h + 0.25, bld.z);
      dummy.rotation.set(0, bld.rot, 0);
      dummy.scale.set(bld.w + 0.45, 0.55, bld.d + 0.45);
      dummy.updateMatrix();
      pInst.setMatrixAt(i, dummy.matrix);

      const idx = Math.abs(Math.round(bld.x * 5 + bld.z * 11));
      pColor.setHex(capPalette[idx % capPalette.length]);
      pInst.setColorAt(i, pColor);
    });
    pInst.instanceMatrix.needsUpdate = true;
    if (pInst.instanceColor) pInst.instanceColor.needsUpdate = true;
    scene.add(pInst);
  }

  // Pitched residential roofs (1 draw call with subtle shingle variation)
  if (pitchedRoofList.length > 0) {
    const rMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 });
    const rInst = new THREE.InstancedMesh(new THREE.ConeGeometry(0.75, 1, 4), rMat, pitchedRoofList.length);
    rInst.castShadow = true;
    const roofPalette = [0x5c534b, 0x4f4c49, 0x685a4e, 0x52585e, 0x6d5248];
    const rColor = new THREE.Color();
    pitchedRoofList.forEach((bld, i) => {
      const roofH = 2.0 + (Math.abs(Math.round(bld.x + bld.z)) % 3) * 0.35;
      dummy.position.set(bld.x, bld.h + roofH * 0.5, bld.z);
      dummy.rotation.set(0, bld.rot + Math.PI / 4, 0);
      dummy.scale.set(bld.w * 1.05, roofH, bld.d * 1.05);
      dummy.updateMatrix();
      rInst.setMatrixAt(i, dummy.matrix);
      rColor.setHex(roofPalette[Math.abs(Math.round(bld.x * 3 + bld.z * 9)) % roofPalette.length]);
      rInst.setColorAt(i, rColor);
    });
    rInst.instanceMatrix.needsUpdate = true;
    if (rInst.instanceColor) rInst.instanceColor.needsUpdate = true;
    scene.add(rInst);
  }

  // Hero facade buildings for key Montpelier landmarks & barns
  const addHeroBuilding = (
    x: number,
    z: number,
    w: number,
    h: number,
    d: number,
    label: string,
    wall: string,
    trim: string,
    roof: string,
    signBg: string,
    signTxt: string,
    isBarn = false,
    yaw = 0,
  ) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    const sideMat = new THREE.MeshStandardMaterial({ color: wall, roughness: 0.85 });
    const faceMat = new THREE.MeshStandardMaterial({
      map: createFacadeTexture(label, wall, trim, signBg, signTxt, isBarn),
      roughness: 0.78,
    });
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      [sideMat, sideMat, sideMat, sideMat, faceMat, sideMat],
    );
    box.position.y = h * 0.5;
    box.castShadow = true;
    box.receiveShadow = true;
    g.add(box);

    const roofMesh = new THREE.Mesh(
      isBarn
        ? new THREE.ConeGeometry(Math.max(w, d) * 0.74, 5.2, 4)
        : new THREE.BoxGeometry(w + 0.8, 0.8, d + 0.8),
      new THREE.MeshStandardMaterial({ map: createSimpleRoofTexture(roof), roughness: 0.88 }),
    );
    roofMesh.position.y = isBarn ? h + 2.6 : h + 0.4;
    if (isBarn) {
      roofMesh.rotation.y = Math.PI / 4;
      roofMesh.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
    }
    roofMesh.castShadow = true;
    g.add(roofMesh);
    scene.add(g);
  };

  for (const hb of heroBuildings) {
    const isBarn = hb.type === 'barn';
    const label = hb.name
      ? hb.name.toUpperCase().slice(0, 14)
      : hb.type === 'school'
        ? 'HIGH SCHOOL'
        : hb.type === 'depot'
          ? 'RAIL DEPOT'
          : hb.type === 'civic'
            ? 'COURTHOUSE'
            : 'BARN';
    addHeroBuilding(
      hb.x,
      hb.z,
      hb.w,
      hb.h,
      hb.d,
      label,
      isBarn ? '#9f2a24' : '#dfd8c7',
      isBarn ? '#f2efe9' : '#6e6a61',
      '#4a4e54',
      isBarn ? '#701b16' : '#2b4263',
      '#f7e5a0',
      isBarn,
      hb.rot,
    );
  }

  // --- Instanced Pine Trees across Montpelier & Bear Lake Valley ---
  const treeMatrices: THREE.Matrix4[] = [];
  const addTreePos = (x: number, z: number, scale: number, withCollider = false) => {
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, (x + z) * 0.1, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    treeMatrices.push(dummy.matrix.clone());
    if (withCollider) addCircleToGrid({ x, z, radius: 0.9 * scale });
  };

  // Roundabout centerpiece pine
  addTreePos(rb.x, rb.z, 1.45, false);

  // Scatter scenic pines around Montpelier park, residential edges & highway corridors
  let tSeed = 9001;
  const tRand = () => {
    tSeed = (tSeed * 48271) % 2147483647;
    return (tSeed - 1) / 2147483646;
  };
  for (let i = 0; i < 190; i++) {
    const tx = -820 + tRand() * 1720;
    const tz = -720 + tRand() * 1440;
    if (Math.hypot(tx - rb.x, tz - rb.z) < rb.outerR + 14) continue;
    if (Math.hypot(tx - map.meta.signal.x, tz - map.meta.signal.z) < 28) continue;
    if (Math.hypot(tx - map.meta.railCrossing.x, tz - map.meta.railCrossing.z) < 28) continue;
    // Skip trees sitting directly on roads
    let onRoad = false;
    const ck = roadGrid.get(cellKey(Math.floor(tx / cellSize), Math.floor(tz / cellSize)));
    if (ck) {
      for (const s of ck) {
        const tt = Math.max(0, Math.min(1, ((tx - s.ax) * s.dx + (tz - s.az) * s.dz) / s.lenSq));
        if (Math.hypot(tx - (s.ax + tt * s.dx), tz - (s.az + tt * s.dz)) < s.halfW + 6) {
          onRoad = true;
          break;
        }
      }
    }
    if (onRoad) continue;
    // Skip trees inside any dense building footprint
    const bc = obbGrid.get(cellKey(Math.floor(tx / cellSize), Math.floor(tz / cellSize)));
    let inBuilding = false;
    if (bc) {
      for (const obb of bc) {
        const relX = tx - obb.x;
        const relZ = tz - obb.z;
        const lx = relX * obb.cos - relZ * obb.sin;
        const lz = relX * obb.sin + relZ * obb.cos;
        if (Math.abs(lx) <= obb.hw + 3.2 && Math.abs(lz) <= obb.hd + 3.2) {
          inBuilding = true;
          break;
        }
      }
    }
    if (inBuilding) continue;
    addTreePos(tx, tz, 0.85 + tRand() * 0.55, Math.hypot(tx, tz) < 750);
  }

  if (treeMatrices.length > 0) {
    const trunkInst = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.35, 0.52, 3.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.95 }),
      treeMatrices.length,
    );
    const coneInst1 = new THREE.InstancedMesh(
      new THREE.ConeGeometry(2.7, 5.4, 7),
      new THREE.MeshStandardMaterial({ color: 0x2f5e34, roughness: 0.9 }),
      treeMatrices.length,
    );
    const coneInst2 = new THREE.InstancedMesh(
      new THREE.ConeGeometry(1.9, 4.6, 7),
      new THREE.MeshStandardMaterial({ color: 0x3b723f, roughness: 0.9 }),
      treeMatrices.length,
    );
    const mShift = new THREE.Matrix4();
    treeMatrices.forEach((base, i) => {
      trunkInst.setMatrixAt(i, mShift.copy(base).multiply(new THREE.Matrix4().makeTranslation(0, 1.6, 0)));
      coneInst1.setMatrixAt(i, mShift.copy(base).multiply(new THREE.Matrix4().makeTranslation(0, 4.6, 0)));
      coneInst2.setMatrixAt(i, mShift.copy(base).multiply(new THREE.Matrix4().makeTranslation(0, 7.6, 0)));
    });
    trunkInst.instanceMatrix.needsUpdate = true;
    coneInst1.instanceMatrix.needsUpdate = true;
    coneInst2.instanceMatrix.needsUpdate = true;
    coneInst1.castShadow = true;
    scene.add(trunkInst, coneInst1, coneInst2);
  }

  // --- Knockable Road Signs & Traffic Cones ---
  const signTexCache = new Map<SignKind, THREE.CanvasTexture>();
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x5f666d, metalness: 0.55, roughness: 0.45 });

  const placeSign = (kind: SignKind, x: number, z: number, facingYaw: number) => {
    let tex = signTexCache.get(kind);
    if (!tex) {
      tex = createSignTexture(kind);
      signTexCache.set(kind, tex);
    }
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = facingYaw;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 3.8, 8), poleMat);
    pole.position.y = 1.9;
    pole.castShadow = true;
    g.add(pole);

    if (kind === 'RR_CROSSBUCK') {
      const bladeMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 });
      const b1 = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.42, 0.08), bladeMat);
      b1.position.set(0, 3.35, 0.12);
      b1.rotation.z = Math.PI / 5;
      const b2 = b1.clone();
      b2.rotation.z = -Math.PI / 5;
      g.add(b1, b2);
    } else {
      const plate = new THREE.Mesh(
        new THREE.PlaneGeometry(1.7, 1.7),
        new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          alphaTest: 0.1,
          side: THREE.DoubleSide,
          roughness: 0.4,
        }),
      );
      plate.position.set(0, 3.3, 0.12);
      g.add(plate);
    }

    scene.add(g);
    registerKnockable(g, x, 0, z, facingYaw, 0.58, 'sign');
  };

  // Roundabout YIELD signs
  placeSign('YIELD', rb.x + 9, rb.z + rb.outerR + 3, 0);
  placeSign('YIELD', rb.x - 9, rb.z - rb.outerR - 3, Math.PI);
  placeSign('YIELD', rb.x - rb.outerR - 3, rb.z + 9, -Math.PI / 2);
  placeSign('YIELD', rb.x + rb.outerR + 3, rb.z - 9, Math.PI / 2);

  // Railroad advance warning + crossbucks aligned to railCrossing
  const rc = map.meta.railCrossing;
  const rFwdX = Math.sin(rc.roadAngle);
  const rFwdZ = Math.cos(rc.roadAngle);
  const rSideX = -rFwdZ;
  const rSideZ = rFwdX;
  placeSign('RR_ADVANCE', rc.x - rFwdX * 26 + rSideX * 8.5, rc.z - rFwdZ * 26 + rSideZ * 8.5, rc.roadAngle + Math.PI);
  placeSign('RR_ADVANCE', rc.x + rFwdX * 26 - rSideX * 8.5, rc.z + rFwdZ * 26 - rSideZ * 8.5, rc.roadAngle);
  placeSign('RR_CROSSBUCK', rc.x - rFwdX * 8 + rSideX * 8.5, rc.z - rFwdZ * 8 + rSideZ * 8.5, rc.roadAngle + Math.PI);
  placeSign('RR_CROSSBUCK', rc.x + rFwdX * 8 - rSideX * 8.5, rc.z + rFwdZ * 8 - rSideZ * 8.5, rc.roadAngle);

  // Speed limit & Open Range signs along main Montpelier corridors
  placeSign('SPEED_25', map.meta.signal.x + 8.5, map.meta.signal.z + 75, 0);
  placeSign('SPEED_25', map.meta.signal.x - 8.5, map.meta.signal.z - 75, Math.PI);
  placeSign('SPEED_35', rb.x + 95, rb.z - 8.5, -Math.PI / 2);
  placeSign('SPEED_45', 565, 9.2, -Math.PI / 2);
  placeSign('OPEN_RANGE', 585, 9.2, -Math.PI / 2);
  placeSign('SPEED_45', -545, -9.2, Math.PI / 2);
  placeSign('OPEN_RANGE', -565, -9.2, Math.PI / 2);
  placeSign('SPEED_45', 9.2, 495, 0);

  // Stop signs at a sample of tagged stop intersections
  for (const ix of map.intersections) {
    if (ix.type !== 'stop') continue;
    placeSign('STOP', ix.x + 7.2, ix.z + 7.2, 0);
  }

  // Knockable orange traffic cones lining spawn approach, roundabout & rail crossing
  const coneOrange = new THREE.MeshStandardMaterial({ color: 0xff6b1a, roughness: 0.55 });
  const coneWhite = new THREE.MeshStandardMaterial({ color: 0xf8f9fa, roughness: 0.5 });
  const coneBase = new THREE.MeshStandardMaterial({ color: 0x222529, roughness: 0.9 });
  const placeCone = (x: number, z: number) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.09, 0.68), coneBase);
    base.position.y = 0.045;
    const body = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.85, 10), coneOrange);
    body.position.y = 0.48;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 0.16, 10), coneWhite);
    band.position.y = 0.58;
    g.add(base, body, band);
    scene.add(g);
    registerKnockable(g, x, 0, z, 0, 0.46, 'cone');
  };
  for (let oz = 34; oz <= 86; oz += 12) {
    placeCone(map.meta.spawn.x + 7.8, oz);
  }
  placeCone(rb.x + 19, rb.z + 20);
  placeCone(rb.x - 19, rb.z + 20);
  placeCone(rb.x + 19, rb.z - 20);
  placeCone(rb.x - 19, rb.z - 20);
  placeCone(rc.x - 14, rc.z + 7.6);
  placeCone(rc.x + 14, rc.z - 7.6);

  // --- Fast O(1) Spatial Queries ---
  const findNearestRoad = (x: number, z: number): { seg: RoadSeg | null; dist: number } => {
    const cx = Math.floor(x / cellSize);
    const cz = Math.floor(z / cellSize);
    let best: RoadSeg | null = null;
    let bestDist = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const arr = roadGrid.get(cellKey(cx + dx, cz + dz));
        if (!arr) continue;
        for (const s of arr) {
          const t = Math.max(0, Math.min(1, ((x - s.ax) * s.dx + (z - s.az) * s.dz) / s.lenSq));
          const px = s.ax + t * s.dx;
          const pz = s.az + t * s.dz;
          const d = Math.hypot(x - px, z - pz);
          if (d < bestDist) {
            bestDist = d;
            best = s;
          }
        }
      }
    }
    return { seg: best, dist: bestDist };
  };

  const getSurface = (x: number, z: number): SurfaceType => {
    for (const s of stops) {
      if (Math.hypot(x - s.x, z - s.z) <= s.padRadius + 2.5) return 'asphalt';
    }
    const dRb = Math.hypot(x - rb.x, z - rb.z);
    if (dRb >= rb.innerR - 0.1 && dRb <= rb.outerR + 0.6) return 'asphalt';
    if (dRb > rb.outerR + 0.6 && dRb <= rb.outerR + 2.8) return 'shoulder';

    const { seg, dist } = findNearestRoad(x, z);
    if (seg) {
      if (dist <= seg.halfW + 0.4) return 'asphalt';
      if (dist <= seg.halfW + 2.8) return 'shoulder';
    }
    return 'grass';
  };

  const getSpeedLimit = (x: number, z: number): number => {
    const { seg, dist } = findNearestRoad(x, z);
    if (seg && dist < 35) return seg.speedLimit;
    return Math.abs(x) > 580 || Math.abs(z) > 500 ? 45 : 25;
  };

  const getZoneLabel = (x: number, z: number): string => {
    if (Math.hypot(x - rb.x, z - rb.z) < rb.outerR + 6) return 'CANYON ROUNDABOUT';
    if (Math.hypot(x - rc.x, z - rc.z) < 22) return 'RAILROAD CROSSING';
    if (Math.hypot(x - map.meta.signal.x, z - map.meta.signal.z) < 24) return '4TH & WASHINGTON';
    if (Math.hypot(x - cw.x, z - cw.z) < 18) return 'CROSSWALK';
    const { seg, dist } = findNearestRoad(x, z);
    if (seg && dist < 24) return seg.name.toUpperCase();
    return Math.abs(x) > 580 ? 'OPEN RANGE' : 'MONTPELIER';
  };

  const resolveCollisions = (x: number, z: number, radius: number) => {
    let rx = x;
    let rz = z;
    let hit = false;
    let nx = 0;
    let nz = 1;
    let contactX = x;
    let contactZ = z;

    const minX = b.minX + 12;
    const maxX = b.maxX - 12;
    const minZ = b.minZ + 12;
    const maxZ = b.maxZ - 12;
    if (rx < minX) {
      rx = minX; hit = true; nx = 1; nz = 0; contactX = minX; contactZ = rz;
    } else if (rx > maxX) {
      rx = maxX; hit = true; nx = -1; nz = 0; contactX = maxX; contactZ = rz;
    }
    if (rz < minZ) {
      rz = minZ; hit = true; nx = 0; nz = 1; contactX = rx; contactZ = minZ;
    } else if (rz > maxZ) {
      rz = maxZ; hit = true; nx = 0; nz = -1; contactX = rx; contactZ = maxZ;
    }

    const cx = Math.floor(rx / cellSize);
    const cz = Math.floor(rz / cellSize);
    const seenC = new Set<CircleCol>();
    const seenB = new Set<BuildingOBB>();

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const k = cellKey(cx + dx, cz + dz);
        const circles = circleGrid.get(k);
        if (circles) {
          for (const c of circles) {
            if (seenC.has(c)) continue;
            seenC.add(c);
            const cdx = rx - c.x;
            const cdz = rz - c.z;
            const d = Math.hypot(cdx, cdz);
            const minD = radius + c.radius;
            if (d < minD && d > 0.0001) {
              nx = cdx / d;
              nz = cdz / d;
              rx = c.x + nx * minD;
              rz = c.z + nz * minD;
              contactX = c.x + nx * c.radius;
              contactZ = c.z + nz * c.radius;
              hit = true;
            }
          }
        }

        const obbs = obbGrid.get(k);
        if (obbs) {
          for (const obb of obbs) {
            if (seenB.has(obb)) continue;
            seenB.add(obb);
            const relX = rx - obb.x;
            const relZ = rz - obb.z;
            // Quick bounding reject
            if (Math.hypot(relX, relZ) > obb.maxR + radius) continue;
            // Transform into OBB local space (inverse rot.y = -rot)
            const lx = relX * obb.cos - relZ * obb.sin;
            const lz = relX * obb.sin + relZ * obb.cos;
            const clampedX = Math.max(-obb.hw, Math.min(lx, obb.hw));
            const clampedZ = Math.max(-obb.hd, Math.min(lz, obb.hd));
            const dlx = lx - clampedX;
            const dlz = lz - clampedZ;
            const d = Math.hypot(dlx, dlz);
            if (d < radius) {
              let lnx = 0;
              let lnz = 1;
              let push = radius - d;
              if (d > 0.0001) {
                lnx = dlx / d;
                lnz = dlz / d;
              } else {
                const px = obb.hw - Math.abs(lx);
                const pz = obb.hd - Math.abs(lz);
                if (px < pz) {
                  lnx = lx >= 0 ? 1 : -1;
                  lnz = 0;
                  push = px + radius;
                } else {
                  lnx = 0;
                  lnz = lz >= 0 ? 1 : -1;
                  push = pz + radius;
                }
              }
              // Transform normal back to world space (+rot)
              nx = lnx * obb.cos + lnz * obb.sin;
              nz = -lnx * obb.sin + lnz * obb.cos;
              rx += nx * push;
              rz += nz * push;
              contactX = obb.x + clampedX * obb.cos + clampedZ * obb.sin;
              contactZ = obb.z - clampedX * obb.sin + clampedZ * obb.cos;
              hit = true;
            }
          }
        }
      }
    }

    return { x: rx, z: rz, hit, nx, nz, contactX, contactZ };
  };

  const updateShadowFollow = (x: number, z: number) => {
    const snap = 2.0; // snap to reduce shadow edge shimmer
    const sx = Math.round(x / snap) * snap;
    const sz = Math.round(z / snap) * snap;
    sun.position.set(sx + sunOffset.x, sunOffset.y, sz + sunOffset.z);
    sun.target.position.set(sx, 0, sz);
    sun.target.updateMatrixWorld();
  };

  return {
    map,
    stops,
    knockableProps,
    getSurface,
    getSpeedLimit,
    getZoneLabel,
    resolveCollisions,
    updateShadowFollow,
  };
}
