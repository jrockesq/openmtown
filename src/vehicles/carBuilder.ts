import * as THREE from 'three';

export type VehicleStyle = 'coupe' | 'sedan' | 'pickup' | 'suv' | 'hearse' | 'cop';

export interface CarBuilderOptions {
  style: VehicleStyle;
  bodyColor: number;
  stripe?: boolean;
  headlightBeams?: boolean;
  hazards?: boolean;
  wheelRadius?: number;
}

export interface BuiltVehicle {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  frontLeftPivot: THREE.Group;
  frontRightPivot: THREE.Group;
  wheelMeshes: THREE.Object3D[];
  brakeLightMat: THREE.MeshStandardMaterial;
  reverseLightMat: THREE.MeshStandardMaterial;
  leftSignalMat: THREE.MeshStandardMaterial;
  rightSignalMat: THREE.MeshStandardMaterial;
  hazardMats: THREE.MeshStandardMaterial[];
  redBarMat?: THREE.MeshStandardMaterial;
  blueBarMat?: THREE.MeshStandardMaterial;
  beaconGroup?: THREE.Group;
}

const WHEEL_WELL_MAT = new THREE.MeshStandardMaterial({ color: 0x0c0e11, roughness: 0.98 });
const TIRE_MAT = new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.92 });
const RIM_MAT = new THREE.MeshStandardMaterial({ color: 0xd8dee4, metalness: 0.8, roughness: 0.22 });
const SPOKE_MAT = new THREE.MeshStandardMaterial({ color: 0x9aa4ae, metalness: 0.72, roughness: 0.3 });
const CHROME_MAT = new THREE.MeshStandardMaterial({ color: 0xdce2e8, metalness: 0.82, roughness: 0.22 });
const TRIM_MAT = new THREE.MeshStandardMaterial({ color: 0x1f242a, roughness: 0.65, metalness: 0.2 });
const GLASS_MAT = new THREE.MeshStandardMaterial({
  color: 0x132638,
  roughness: 0.08,
  metalness: 0.78,
});
const PLATE_MAT = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.5 });
const PLATE_STRIPE_MAT = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.5 });

function makeWheel(radius: number, width: number): THREE.Group {
  const wg = new THREE.Group();
  const tire = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, width, 16),
    TIRE_MAT,
  );
  tire.rotation.z = Math.PI / 2;
  tire.castShadow = true;
  wg.add(tire);

  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.6, radius * 0.6, width + 0.02, 12),
    RIM_MAT,
  );
  rim.rotation.z = Math.PI / 2;
  wg.add(rim);

  // Inner dark recess behind spokes for crisp alloy look
  const inner = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.44, radius * 0.44, width + 0.03, 12),
    TRIM_MAT,
  );
  inner.rotation.z = Math.PI / 2;
  wg.add(inner);

  // Crossed alloy spokes
  for (let i = 0; i < 3; i++) {
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.05, radius * 0.96, 0.07),
      SPOKE_MAT,
    );
    spoke.rotation.x = (i * Math.PI) / 3;
    wg.add(spoke);
  }

  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.17, radius * 0.17, width + 0.06, 10),
    CHROME_MAT,
  );
  hub.rotation.z = Math.PI / 2;
  wg.add(hub);

  return wg;
}

/**
 * Builds a sculpted multi-part low-poly 3D vehicle.
 * Strict local axes: front = +Z, rear = -Z, LEFT = +X, RIGHT = -X.
 */
export function buildSculptedVehicle(opts: CarBuilderOptions): BuiltVehicle {
  const { style, bodyColor } = opts;
  const isHearse = style === 'hearse';
  const isPickup = style === 'pickup';
  const isSuv = style === 'suv';
  const isCop = style === 'cop';
  const isCoupe = style === 'coupe';

  const wheelRadius = opts.wheelRadius ?? (isPickup || isSuv ? 0.46 : 0.41);
  const wheelWidth = isPickup || isSuv ? 0.36 : 0.32;
  const length = isHearse ? 5.65 : isPickup ? 5.05 : isSuv ? 4.65 : isCoupe ? 4.4 : 4.45;
  const width = isPickup || isSuv ? 2.12 : 2.02;
  const halfL = length * 0.5;
  const halfW = width * 0.5;
  const frontAxleZ = isHearse ? 1.82 : isPickup ? 1.62 : 1.4;
  const rearAxleZ = isHearse ? -1.82 : isPickup ? -1.58 : -1.36;
  const baseBodyY = isPickup || isSuv ? 0.54 : 0.42;

  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  group.add(bodyGroup);

  const paintMat = new THREE.MeshStandardMaterial({
    color: bodyColor,
    roughness: isHearse ? 0.22 : 0.3,
    metalness: isHearse ? 0.4 : 0.28,
  });
  const doorAccentMat = new THREE.MeshStandardMaterial({
    color: isCop ? 0xf2f4f7 : bodyColor,
    roughness: 0.32,
    metalness: 0.2,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffe8a3,
    emissiveIntensity: opts.headlightBeams ? 1.8 : 0.9,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0x701010,
    emissive: 0xff1f1f,
    emissiveIntensity: 0.28,
  });
  const reverseLightMat = new THREE.MeshStandardMaterial({
    color: 0xbec5cc,
    emissive: 0xffffff,
    emissiveIntensity: 0,
  });
  const leftSignalMat = new THREE.MeshStandardMaterial({
    color: 0x5c3a06,
    emissive: 0xffaa00,
    emissiveIntensity: 0,
  });
  const rightSignalMat = new THREE.MeshStandardMaterial({
    color: 0x5c3a06,
    emissive: 0xffaa00,
    emissiveIntensity: 0,
  });

  // --- Lower Core Chassis & Rocker Skirts ---
  const beltH = isPickup || isSuv ? 0.72 : 0.62;
  const beltY = baseBodyY + beltH * 0.5;
  const core = new THREE.Mesh(
    new THREE.BoxGeometry(width - 0.08, beltH, length - 0.28),
    paintMat,
  );
  core.position.set(0, beltY, 0);
  core.castShadow = true;
  core.receiveShadow = true;
  bodyGroup.add(core);

  // Subtle side rocker skirts + door seam trim
  for (const sx of [-1, 1]) {
    const skirt = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.16, Math.abs(frontAxleZ - rearAxleZ) - wheelRadius * 1.9),
      TRIM_MAT,
    );
    skirt.position.set(sx * (halfW - 0.04), baseBodyY + 0.04, (frontAxleZ + rearAxleZ) * 0.5);
    bodyGroup.add(skirt);

    // Sculpted side panel bulge (white patrol door for cops)
    const doorLen = isHearse ? 2.1 : 1.78;
    const doorZ = isHearse ? 0.65 : isPickup ? 0.45 : -0.04;
    const door = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, beltH - 0.14, doorLen),
      doorAccentMat,
    );
    door.position.set(sx * (halfW - 0.02), beltY + 0.02, doorZ);
    bodyGroup.add(door);

    // Door seam vertical accents
    for (const seamOff of [-doorLen * 0.48, doorLen * 0.05, doorLen * 0.48]) {
      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.06, beltH - 0.12, 0.03), TRIM_MAT);
      seam.position.set(sx * (halfW - 0.015), beltY + 0.02, doorZ + seamOff);
      bodyGroup.add(seam);
    }

    // Subtle door handles
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.06, 0.22), CHROME_MAT);
    handle.position.set(sx * (halfW + 0.01), beltY + 0.16, doorZ - 0.35);
    bodyGroup.add(handle);
  }

  // Dark recessed wheel wells at all 4 corners
  for (const [wx, wz] of [
    [-halfW + 0.18, frontAxleZ],
    [halfW - 0.18, frontAxleZ],
    [-halfW + 0.18, rearAxleZ],
    [halfW - 0.18, rearAxleZ],
  ]) {
    const well = new THREE.Mesh(
      new THREE.CylinderGeometry(wheelRadius + 0.09, wheelRadius + 0.09, 0.38, 12),
      WHEEL_WELL_MAT,
    );
    well.rotation.z = Math.PI / 2;
    well.position.set(wx, wheelRadius + 0.03, wz);
    bodyGroup.add(well);
  }

  // --- Sloped Hood & Front Fascia ---
  const hoodZ = halfL - 0.78;
  const hoodLen = isHearse ? 1.55 : isPickup ? 1.38 : 1.36;
  const hood = new THREE.Mesh(
    new THREE.BoxGeometry(width - 0.16, 0.16, hoodLen),
    paintMat,
  );
  hood.position.set(0, baseBodyY + beltH + 0.01, hoodZ - 0.08);
  hood.rotation.x = 0.085; // downward slope toward front nose!
  hood.castShadow = true;
  bodyGroup.add(hood);

  // Subtle sculpted hood bulge / power dome on coupe
  if (isCoupe) {
    const bulge = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.08, 0.92), paintMat);
    bulge.position.set(0, baseBodyY + beltH + 0.09, hoodZ - 0.15);
    bulge.rotation.x = 0.085;
    bodyGroup.add(bulge);
  }

  // Front fascia / radiator grille
  const nose = new THREE.Mesh(
    new THREE.BoxGeometry(width - 0.1, beltH - 0.12, 0.22),
    paintMat,
  );
  nose.position.set(0, beltY - 0.04, halfL - 0.12);
  nose.castShadow = true;
  bodyGroup.add(nose);

  const grille = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.5, 0.28, 0.1),
    TRIM_MAT,
  );
  grille.position.set(0, beltY - 0.02, halfL - 0.01);
  bodyGroup.add(grille);

  for (const gy of [-0.07, 0.0, 0.07]) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(width * 0.46, 0.025, 0.12), CHROME_MAT);
    slat.position.set(0, beltY - 0.02 + gy, halfL);
    bodyGroup.add(slat);
  }

  // --- Molded Front & Rear Bumpers ---
  const fBumper = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, 0.22, 0.26), isCop ? TRIM_MAT : CHROME_MAT);
  fBumper.position.set(0, baseBodyY + 0.06, halfL + 0.04);
  fBumper.castShadow = true;
  bodyGroup.add(fBumper);

  const rBumper = new THREE.Mesh(new THREE.BoxGeometry(width + 0.08, 0.22, 0.26), isCop ? TRIM_MAT : CHROME_MAT);
  rBumper.position.set(0, baseBodyY + 0.06, -halfL - 0.04);
  rBumper.castShadow = true;
  bodyGroup.add(rBumper);

  // Rear Idaho License Plate
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.06), PLATE_MAT);
  plate.position.set(0, beltY - 0.12, -halfL + 0.01);
  bodyGroup.add(plate);
  const plateBand = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.045, 0.07), PLATE_STRIPE_MAT);
  plateBand.position.set(0, beltY - 0.04, -halfL + 0.01);
  bodyGroup.add(plateBand);

  // --- Tapered Trunk / Cargo Bed / Cabin ---
  const roofH = isPickup || isSuv ? 0.68 : 0.56;
  const roofY = baseBodyY + beltH + roofH;

  if (isPickup) {
    // Pickup cab + open bed with walls & tailgate
    const cab = new THREE.Mesh(new THREE.BoxGeometry(width - 0.28, roofH, 1.55), paintMat);
    cab.position.set(0, baseBodyY + beltH + roofH * 0.5 - 0.02, 0.22);
    cab.castShadow = true;
    bodyGroup.add(cab);

    const fGlass = new THREE.Mesh(new THREE.BoxGeometry(width - 0.42, roofH * 0.78, 0.1), GLASS_MAT);
    fGlass.position.set(0, baseBodyY + beltH + roofH * 0.46, 0.99);
    fGlass.rotation.x = -0.34;
    bodyGroup.add(fGlass);

    const rGlass = new THREE.Mesh(new THREE.BoxGeometry(width - 0.46, roofH * 0.72, 0.08), GLASS_MAT);
    rGlass.position.set(0, baseBodyY + beltH + roofH * 0.48, -0.56);
    bodyGroup.add(rGlass);

    const sGlass = new THREE.Mesh(new THREE.BoxGeometry(width - 0.24, roofH * 0.62, 1.18), GLASS_MAT);
    sGlass.position.set(0, baseBodyY + beltH + roofH * 0.48, 0.22);
    bodyGroup.add(sGlass);

    // Open bed liner floor + tailgate
    const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(width - 0.36, 0.08, 1.75), TRIM_MAT);
    bedFloor.position.set(0, baseBodyY + beltH - 0.08, -1.52);
    bodyGroup.add(bedFloor);
    const tailgate = new THREE.Mesh(new THREE.BoxGeometry(width - 0.12, beltH * 0.88, 0.14), paintMat);
    tailgate.position.set(0, beltY + 0.04, -halfL + 0.12);
    bodyGroup.add(tailgate);
  } else {
    // Sedan / Coupe / SUV / Hearse / Cop greenhouse
    const cabLen = isHearse ? 3.85 : isSuv ? 3.0 : isCoupe ? 1.88 : 2.18;
    const cabZ = isHearse ? -0.55 : isSuv ? -0.45 : isCoupe ? -0.28 : -0.18;
    const cabW = width - 0.28;

    const cab = new THREE.Mesh(new THREE.BoxGeometry(cabW, roofH, cabLen), paintMat);
    cab.position.set(0, baseBodyY + beltH + roofH * 0.5 - 0.02, cabZ);
    cab.castShadow = true;
    bodyGroup.add(cab);

    // Distinct roof cap
    const roofCap = new THREE.Mesh(
      new THREE.BoxGeometry(cabW - 0.08, 0.08, cabLen - 0.28),
      paintMat,
    );
    roofCap.position.set(0, roofY - 0.01, cabZ);
    bodyGroup.add(roofCap);

    // Glossy raked windshield
    const fGlass = new THREE.Mesh(new THREE.BoxGeometry(cabW - 0.14, roofH * 0.84, 0.1), GLASS_MAT);
    fGlass.position.set(0, baseBodyY + beltH + roofH * 0.45, cabZ + cabLen * 0.5 + 0.08);
    fGlass.rotation.x = -0.4;
    bodyGroup.add(fGlass);

    // Glossy raked rear window
    const rGlass = new THREE.Mesh(new THREE.BoxGeometry(cabW - 0.16, roofH * 0.8, 0.1), GLASS_MAT);
    rGlass.position.set(0, baseBodyY + beltH + roofH * 0.45, cabZ - cabLen * 0.5 - 0.06);
    rGlass.rotation.x = isSuv || isHearse ? 0.12 : 0.42;
    bodyGroup.add(rGlass);

    // Side greenhouse tinted glass with subtle B-pillar
    const sGlass = new THREE.Mesh(new THREE.BoxGeometry(cabW + 0.04, roofH * 0.64, cabLen - 0.36), GLASS_MAT);
    sGlass.position.set(0, baseBodyY + beltH + roofH * 0.46, cabZ);
    bodyGroup.add(sGlass);

    if (isHearse) {
      // Classic formal landau bars on rear flanks
      for (const sx of [-1, 1]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 1.3), CHROME_MAT);
        bar.position.set(sx * (cabW * 0.5 + 0.04), baseBodyY + beltH + roofH * 0.48, -1.55);
        bar.rotation.x = 0.18;
        bodyGroup.add(bar);
      }
    } else if (!isSuv) {
      // Tapered trunk lid on coupe / sedan / cop
      const trunk = new THREE.Mesh(
        new THREE.BoxGeometry(width - 0.18, 0.15, 0.92),
        paintMat,
      );
      trunk.position.set(0, baseBodyY + beltH - 0.02, -halfL + 0.56);
      trunk.rotation.x = -0.07;
      trunk.castShadow = true;
      bodyGroup.add(trunk);

      // Sporty low-profile rear lip spoiler on player coupe
      if (isCoupe) {
        const lip = new THREE.Mesh(new THREE.BoxGeometry(width - 0.34, 0.08, 0.2), TRIM_MAT);
        lip.position.set(0, baseBodyY + beltH + 0.07, -halfL + 0.2);
        bodyGroup.add(lip);
      }
    }
  }

  // Optional classic racing stripe (player coupe)
  if (opts.stripe) {
    const stripeMat = new THREE.MeshStandardMaterial({ color: 0xfff8e7, roughness: 0.38 });
    const sHood = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.03, hoodLen - 0.06), stripeMat);
    sHood.position.set(0, baseBodyY + beltH + 0.1, hoodZ - 0.08);
    sHood.rotation.x = 0.085;
    const sRoof = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.03, 1.62), stripeMat);
    sRoof.position.set(0, roofY + 0.035, -0.28);
    const sTrunk = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.03, 0.86), stripeMat);
    sTrunk.position.set(0, baseBodyY + beltH + 0.06, -halfL + 0.56);
    sTrunk.rotation.x = -0.07;
    bodyGroup.add(sHood, sRoof, sTrunk);
  }

  // --- Side Mirrors (left = +X, right = -X) ---
  const mirrorZ = isHearse ? 1.15 : isPickup ? 0.85 : isSuv ? 0.85 : 0.62;
  for (const sx of [-1, 1]) {
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.09), TRIM_MAT);
    stalk.position.set(sx * (halfW - 0.04), baseBodyY + beltH + 0.08, mirrorZ);
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.22), paintMat);
    housing.position.set(sx * (halfW + 0.09), baseBodyY + beltH + 0.1, mirrorZ - 0.03);
    bodyGroup.add(stalk, housing);
  }

  // --- Headlights, Optional Soft Forward Beams, Brake, Reverse & Turn Signals ---
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff5c4,
    transparent: true,
    opacity: 0.032,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  for (const sx of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.18, 0.08), headlightMat);
    hl.position.set(sx * (halfW - 0.34), beltY + 0.02, halfL + 0.01);
    bodyGroup.add(hl);

    if (opts.headlightBeams) {
      const beam = new THREE.Mesh(new THREE.ConeGeometry(1.1, 8.6, 12, 1, true), beamMat);
      beam.rotation.x = -Math.PI / 2 + 0.04;
      beam.position.set(sx * (halfW - 0.34), beltY - 0.18, halfL + 4.3);
      bodyGroup.add(beam);
    }

    // Rear crimson brake light lenses
    const bl = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.18, 0.08), brakeLightMat);
    bl.position.set(sx * (halfW - 0.42), beltY + 0.02, -halfL - 0.01);
    bodyGroup.add(bl);

    // Inner white reverse light lenses
    const rev = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 0.085), reverseLightMat);
    rev.position.set(sx * (halfW - 0.68), beltY + 0.02, -halfL - 0.01);
    bodyGroup.add(rev);
  }

  // Amber turn signals (LEFT = +X, RIGHT = -X)
  const hazardMats: THREE.MeshStandardMaterial[] = [];
  if (opts.hazards) {
    for (const [hx, hz] of [
      [halfW - 0.1, halfL],
      [-halfW + 0.1, halfL],
      [halfW - 0.1, -halfL],
      [-halfW + 0.1, -halfL],
    ]) {
      const hm = new THREE.MeshStandardMaterial({
        color: 0x5c3a06,
        emissive: 0xffa000,
        emissiveIntensity: 0,
      });
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.1), hm);
      lamp.position.set(hx, beltY + 0.02, hz);
      bodyGroup.add(lamp);
      hazardMats.push(hm);
    }
  } else {
    for (const hz of [halfL, -halfL]) {
      const sl = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.1), leftSignalMat);
      sl.position.set(halfW - 0.1, beltY + 0.02, hz);
      const sr = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.1), rightSignalMat);
      sr.position.set(-halfW + 0.1, beltY + 0.02, hz);
      bodyGroup.add(sl, sr);
    }
  }

  // --- Special Hearse & Patrol Cruiser Details ---
  let beaconGroup: THREE.Group | undefined;
  let redBarMat: THREE.MeshStandardMaterial | undefined;
  let blueBarMat: THREE.MeshStandardMaterial | undefined;

  if (isHearse) {
    beaconGroup = new THREE.Group();
    beaconGroup.position.set(0, roofY + 0.14, 0.35);
    const dome = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.22, 0.24, 12),
      new THREE.MeshStandardMaterial({
        color: 0xdd2222,
        emissive: 0xff1e1e,
        emissiveIntensity: 2.0,
        transparent: true,
        opacity: 0.9,
      }),
    );
    const spinBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.6, 0.1, 0.1),
      new THREE.MeshBasicMaterial({ color: 0xff4444 }),
    );
    beaconGroup.add(dome, spinBar);
    bodyGroup.add(beaconGroup);
  }

  if (isCop) {
    // Heavy-duty front push-bar (bull bar)
    const pbMat = new THREE.MeshStandardMaterial({ color: 0x16191e, metalness: 0.65, roughness: 0.4 });
    for (const px of [-0.42, 0.42]) {
      const upright = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.56, 0.12), pbMat);
      upright.position.set(px, baseBodyY + 0.22, halfL + 0.22);
      bodyGroup.add(upright);
    }
    for (const py of [0.1, 0.36]) {
      const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.08, 0.09), pbMat);
      crossbar.position.set(0, baseBodyY + py, halfL + 0.23);
      bodyGroup.add(crossbar);
    }

    // Driver-side pillar spotlight
    const spot = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.08, 0.18, 10), CHROME_MAT);
    spot.rotation.x = Math.PI / 2;
    spot.position.set(halfW + 0.02, baseBodyY + beltH + 0.26, 0.68);
    bodyGroup.add(spot);

    // Low-profile dark roof lightbar (completely dark while parked!)
    redBarMat = new THREE.MeshStandardMaterial({ color: 0x241212, emissive: 0xff1a1a, emissiveIntensity: 0 });
    blueBarMat = new THREE.MeshStandardMaterial({ color: 0x121c2c, emissive: 0x1a7fff, emissiveIntensity: 0 });
    const barBase = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.08, 0.28), TRIM_MAT);
    barBase.position.set(0, roofY + 0.06, -0.05);
    const rLamp = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.13, 0.24), redBarMat);
    rLamp.position.set(0.36, roofY + 0.11, -0.05);
    const bLamp = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.13, 0.24), blueBarMat);
    bLamp.position.set(-0.36, roofY + 0.11, -0.05);
    bodyGroup.add(barBase, rLamp, bLamp);
  }

  // --- 4 Sculpted Wheel Assemblies ---
  const wheelMeshes: THREE.Object3D[] = [];
  const wheelX = halfW - 0.03;

  const frontLeftPivot = new THREE.Group();
  frontLeftPivot.position.set(wheelX, wheelRadius, frontAxleZ);
  const flW = makeWheel(wheelRadius, wheelWidth);
  frontLeftPivot.add(flW);
  group.add(frontLeftPivot);
  wheelMeshes.push(flW);

  const frontRightPivot = new THREE.Group();
  frontRightPivot.position.set(-wheelX, wheelRadius, frontAxleZ);
  const frW = makeWheel(wheelRadius, wheelWidth);
  frontRightPivot.add(frW);
  group.add(frontRightPivot);
  wheelMeshes.push(frW);

  const rlW = makeWheel(wheelRadius, wheelWidth);
  rlW.position.set(wheelX, wheelRadius, rearAxleZ);
  group.add(rlW);
  wheelMeshes.push(rlW);

  const rrW = makeWheel(wheelRadius, wheelWidth);
  rrW.position.set(-wheelX, wheelRadius, rearAxleZ);
  group.add(rrW);
  wheelMeshes.push(rrW);

  return {
    group,
    bodyGroup,
    frontLeftPivot,
    frontRightPivot,
    wheelMeshes,
    brakeLightMat,
    reverseLightMat,
    leftSignalMat,
    rightSignalMat,
    hazardMats,
    redBarMat,
    blueBarMat,
    beaconGroup,
  };
}
