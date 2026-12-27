#!/usr/bin/env node
/**
 * Reusable OpenStreetMap Overpass extractor for Montpelier, Idaho.
 * Zero external dependencies (uses built-in fetch, fs, path, zlib).
 *
 * Usage:
 *   node tools/fetch_montpelier.mjs            # fetch live Overpass, fallback on error
 *   node tools/fetch_montpelier.mjs --fallback # generate clean offline Montpelier grid
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ORIGIN_LAT = 42.31766;
const ORIGIN_LON = -111.29783;
const BBOX = { south: 42.306, west: -111.318, north: 42.332, east: -111.278 };

const CLIP_BOX = { minX: -1420, maxX: 1420, minZ: -1200, maxZ: 1020 };

const M_PER_LAT = 110540;
const M_PER_LON = 111320 * Math.cos((ORIGIN_LAT * Math.PI) / 180);

const OUT_PATH = path.resolve(process.cwd(), 'public', 'maps', 'montpelier.json');

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

function r1(n) {
  return Math.round(n * 10) / 10;
}

function r2(n) {
  return Math.round(n * 100) / 100;
}

function project(lat, lon) {
  return [
    (lon - ORIGIN_LON) * M_PER_LON,
    -(lat - ORIGIN_LAT) * M_PER_LAT,
  ];
}

function pointSegDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function rdpSimplify(pts, epsilon) {
  if (pts.length <= 2) return pts;
  let maxDist = 0;
  let idx = 0;
  const a = pts[0];
  const b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointSegDist(pts[i][0], pts[i][1], a[0], a[1], b[0], b[1]);
    if (d > maxDist) {
      maxDist = d;
      idx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(pts.slice(0, idx + 1), epsilon);
    const right = rdpSimplify(pts.slice(idx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [a, b];
}

function segIntersect(ax, az, bx, bz, cx, cz, dx, dz) {
  const rX = bx - ax;
  const rZ = bz - az;
  const sX = dx - cx;
  const sZ = dz - cz;
  const denom = rX * sZ - rZ * sX;
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((cx - ax) * sZ - (cz - az) * sX) / denom;
  const u = ((cx - ax) * rZ - (cz - az) * rX) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return { x: ax + t * rX, z: az + t * rZ, t, u };
  }
  return null;
}

function clipPolylineOutsideCircle(pts, cx, cz, radius) {
  const chunks = [];
  let cur = [];

  const pushPt = (p) => {
    if (cur.length === 0 || Math.hypot(cur[cur.length - 1][0] - p[0], cur[cur.length - 1][1] - p[1]) > 0.25) {
      cur.push(p);
    }
  };

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const fx = a[0] - cx;
    const fz = a[1] - cz;
    const A = dx * dx + dz * dz;
    if (A < 1e-6) continue;
    const B = 2 * (fx * dx + fz * dz);
    const C = fx * fx + fz * fz - radius * radius;
    const disc = B * B - 4 * A * C;

    const aIn = Math.hypot(a[0] - cx, a[1] - cz) < radius;
    const bIn = Math.hypot(b[0] - cx, b[1] - cz) < radius;

    if (disc <= 0) {
      if (!aIn && !bIn) {
        pushPt(a);
        pushPt(b);
      } else if (cur.length >= 2) {
        chunks.push(cur);
        cur = [];
      } else {
        cur = [];
      }
      continue;
    }

    const sqrtD = Math.sqrt(disc);
    const t1 = (-B - sqrtD) / (2 * A);
    const t2 = (-B + sqrtD) / (2 * A);
    const hits = [t1, t2].filter((t) => t > 0 && t < 1).sort((x, y) => x - y);

    if (!aIn && !bIn && hits.length === 2) {
      const p1 = [a[0] + dx * hits[0], a[1] + dz * hits[0]];
      const p2 = [a[0] + dx * hits[1], a[1] + dz * hits[1]];
      pushPt(a);
      pushPt(p1);
      if (cur.length >= 2) chunks.push(cur);
      cur = [p2, b];
    } else if (!aIn && !bIn && hits.length === 0) {
      pushPt(a);
      pushPt(b);
    } else if (!aIn && bIn) {
      const t = hits[0] ?? 1;
      const p1 = [a[0] + dx * t, a[1] + dz * t];
      pushPt(a);
      pushPt(p1);
      if (cur.length >= 2) chunks.push(cur);
      cur = [];
    } else if (aIn && !bIn) {
      const t = hits[hits.length - 1] ?? 0;
      const p1 = [a[0] + dx * t, a[1] + dz * t];
      cur = [p1, b];
    }
  }
  if (cur.length >= 2) chunks.push(cur);
  return chunks;
}

function clipSegmentToBox(ax, az, bx, bz, box) {
  // Liang-Barsky parametric segment clipping against axis-aligned box
  const dx = bx - ax;
  const dz = bz - az;
  let t0 = 0;
  let t1 = 1;
  const tests = [
    [-dx, ax - box.minX],
    [dx, box.maxX - ax],
    [-dz, az - box.minZ],
    [dz, box.maxZ - az],
  ];
  for (const [p, q] of tests) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return [
    [ax + t0 * dx, az + t0 * dz],
    [ax + t1 * dx, az + t1 * dz],
  ];
}

function clipPolylineToBox(pts, box) {
  const chunks = [];
  let cur = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const seg = clipSegmentToBox(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], box);
    if (!seg) {
      if (cur.length >= 2) chunks.push(cur);
      cur = [];
      continue;
    }
    const [p0, p1] = seg;
    if (cur.length === 0) {
      cur.push(p0, p1);
    } else {
      const last = cur[cur.length - 1];
      if (Math.hypot(last[0] - p0[0], last[1] - p0[1]) < 0.5) {
        if (Math.hypot(last[0] - p1[0], last[1] - p1[1]) > 0.25) cur.push(p1);
      } else {
        if (cur.length >= 2) chunks.push(cur);
        cur = [p0, p1];
      }
    }
  }
  if (cur.length >= 2) chunks.push(cur);
  return chunks;
}

function classifyRoadSpec(highway, name, midX, midZ) {
  const lower = (name || '').toLowerCase();
  const isTown = Math.abs(midX) < 760 && Math.abs(midZ) < 720;
  const isHighway =
    highway === 'trunk' ||
    highway === 'primary' ||
    highway === 'secondary' ||
    lower.includes('us 30') ||
    lower.includes('us-30') ||
    lower.includes('us 89') ||
    lower.includes('us-89') ||
    lower.includes('washington') ||
    lower.includes('canyon');

  if (highway === 'trunk' || highway === 'primary') {
    return {
      width: 14,
      lanes: 2,
      speedLimit: isTown ? 25 : 45,
      surface: 'asphalt',
    };
  }
  if (highway === 'secondary' || lower.includes('canyon')) {
    return {
      width: 12.5,
      lanes: 2,
      speedLimit: isTown ? 25 : 35,
      surface: 'asphalt',
    };
  }
  if (highway === 'tertiary') {
    return {
      width: 11.5,
      lanes: 2,
      speedLimit: isTown ? 25 : 35,
      surface: 'asphalt',
    };
  }
  if (highway === 'unclassified') {
    return {
      width: 9,
      lanes: 2,
      speedLimit: isTown ? 25 : 35,
      surface: isHighway || isTown ? 'asphalt' : 'gravel',
    };
  }
  return {
    width: 10,
    lanes: 2,
    speedLimit: 25,
    surface: 'asphalt',
  };
}

function hash01(seed) {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function parseOsmHeight(tags) {
  if (!tags) return null;
  if (tags.height) {
    const m = String(tags.height).match(/([\d.]+)/);
    if (m) {
      const val = parseFloat(m[1]);
      if (Number.isFinite(val) && val > 2 && val < 40) return val;
    }
  }
  if (tags['building:levels']) {
    const lv = parseFloat(String(tags['building:levels']));
    if (Number.isFinite(lv) && lv > 0 && lv < 12) return lv * 3.5;
  }
  return null;
}

function getObbCorners(b, pad = 0) {
  // Three.js rotation.y = b.rot -> local (u, v) maps to world (u*cos + v*sin, -u*sin + v*cos)
  const cos = Math.cos(b.rot);
  const sin = Math.sin(b.rot);
  const hw = b.w * 0.5 + pad;
  const hd = b.d * 0.5 + pad;
  return [
    [b.x + (-hw * cos - hd * sin), b.z + (hw * sin - hd * cos)],
    [b.x + (hw * cos - hd * sin), b.z + (-hw * sin - hd * cos)],
    [b.x + (hw * cos + hd * sin), b.z + (-hw * sin + hd * cos)],
    [b.x + (-hw * cos + hd * sin), b.z + (hw * sin + hd * cos)],
  ];
}

function obbOverlapSAT(a, b, gap = 0.45) {
  // Fast bounding-circle reject
  const rA = Math.hypot(a.w * 0.5 + gap, a.d * 0.5 + gap);
  const rB = Math.hypot(b.w * 0.5, b.d * 0.5);
  if (Math.hypot(a.x - b.x, a.z - b.z) > rA + rB) return false;

  const cA = getObbCorners(a, gap);
  const cB = getObbCorners(b, 0);
  const axes = [
    [Math.cos(a.rot), -Math.sin(a.rot)],
    [Math.sin(a.rot), Math.cos(a.rot)],
    [Math.cos(b.rot), -Math.sin(b.rot)],
    [Math.sin(b.rot), Math.cos(b.rot)],
  ];

  for (const [ax, az] of axes) {
    let minA = Infinity, maxA = -Infinity;
    for (const [px, pz] of cA) {
      const p = px * ax + pz * az;
      if (p < minA) minA = p;
      if (p > maxA) maxA = p;
    }
    let minB = Infinity, maxB = -Infinity;
    for (const [px, pz] of cB) {
      const p = px * ax + pz * az;
      if (p < minB) minB = p;
      if (p > maxB) maxB = p;
    }
    if (maxA <= minB || maxB <= minA) return false;
  }
  return true;
}

function minDistToPolylines(px, pz, list) {
  let best = Infinity;
  let bestHalfW = 0;
  for (const item of list) {
    const pts = item.points;
    const hw = (item.width || 0) * 0.5;
    for (let i = 0; i < pts.length - 1; i++) {
      const d = pointSegDist(px, pz, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
      if (d - hw < best - bestHalfW) {
        best = d;
        bestHalfW = hw;
      }
    }
  }
  return { dist: best, clearance: best - bestHalfW };
}

function footprintToOBB(pts, tags) {
  if (pts.length < 3) return null;
  // Remove closing duplicate
  const poly =
    Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.2
      ? pts.slice(0, -1)
      : pts;
  if (poly.length < 3) return null;

  // Centroid
  let cx = 0;
  let cz = 0;
  for (const [px, pz] of poly) {
    cx += px;
    cz += pz;
  }
  cx /= poly.length;
  cz /= poly.length;

  // Longest edge defines dominant orientation
  let bestLen = 0;
  let bestAngle = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > bestLen) {
      bestLen = len;
      bestAngle = Math.atan2(b[1] - a[1], b[0] - a[0]);
    }
  }

  const cos = Math.cos(-bestAngle);
  const sin = Math.sin(-bestAngle);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [px, pz] of poly) {
    const dx = px - cx;
    const dz = pz - cz;
    const u = dx * cos - dz * sin;
    const v = dx * sin + dz * cos;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  const w = maxU - minU;
  const d = maxV - minV;
  if (w < 3.2 || d < 3.2 || w > 115 || d > 115) return null;

  // Shift center to OBB center in world space
  const uMid = (minU + maxU) * 0.5;
  const vMid = (minV + maxV) * 0.5;
  const cosW = Math.cos(bestAngle);
  const sinW = Math.sin(bestAngle);
  const ox = cx + uMid * cosW - vMid * sinW;
  const oz = cz + uMid * sinW + vMid * cosW;

  const bTag = (tags.building || '').toLowerCase();
  const amen = (tags.amenity || '').toLowerCase();
  const shop = (tags.shop || '').toLowerCase();
  const name = tags.name || undefined;
  const nameL = (name || '').toLowerCase();
  const area = w * d;
  const osmH = parseOsmHeight(tags);
  const jitter = hash01(ox * 0.37 + oz * 0.71);

  let type = 'residential';
  let h = 4.8;
  if (amen.includes('school') || bTag === 'school' || nameL.includes('school')) {
    type = 'school';
    h = osmH ? Math.max(8.0, Math.min(14.0, osmH)) : 9.0 + jitter * 4.0;
  } else if (
    nameL.includes('courthouse') ||
    nameL.includes('city hall') ||
    nameL.includes('library') ||
    nameL.includes('church') ||
    amen === 'courthouse' ||
    amen === 'townhall' ||
    amen === 'library' ||
    amen === 'place_of_worship' ||
    bTag === 'civic' ||
    bTag === 'public' ||
    bTag === 'government' ||
    bTag === 'church'
  ) {
    type = 'civic';
    h = osmH ? Math.max(8.0, Math.min(14.0, osmH)) : 8.5 + jitter * 5.0;
  } else if (nameL.includes('depot') || bTag === 'train_station') {
    type = 'depot';
    h = osmH ? Math.max(7.5, Math.min(12.0, osmH)) : 8.2 + jitter * 2.2;
  } else if (
    bTag === 'barn' ||
    bTag === 'farm_auxiliary' ||
    bTag === 'stable' ||
    bTag === 'cowshed' ||
    nameL.includes('barn')
  ) {
    type = 'barn';
    h = osmH ? Math.max(3.5, Math.min(10.0, osmH)) : 4.2 + jitter * 1.4;
  } else if (
    bTag === 'garage' ||
    bTag === 'garages' ||
    bTag === 'shed' ||
    bTag === 'carport' ||
    bTag === 'hut' ||
    bTag === 'roof' ||
    (Math.max(w, d) <= 7.5 && area < 48 && !name)
  ) {
    type = 'garage';
    h = osmH ? Math.max(3.0, Math.min(5.0, osmH)) : 3.1 + jitter * 1.5;
  } else if (
    bTag === 'commercial' ||
    bTag === 'retail' ||
    bTag === 'office' ||
    bTag === 'hotel' ||
    bTag === 'industrial' ||
    bTag === 'warehouse' ||
    bTag === 'supermarket' ||
    shop.length > 0 ||
    Math.max(w, d) > 22
  ) {
    type = 'commercial';
    h = osmH ? Math.max(5.5, Math.min(11.0, osmH)) : 5.8 + jitter * 4.2;
  } else {
    type = 'residential';
    h = osmH ? Math.max(3.8, Math.min(6.8, osmH)) : 3.9 + jitter * 2.4;
  }

  return {
    x: r1(ox),
    z: r1(oz),
    w: r1(w),
    d: r1(d),
    rot: r2(-bestAngle), // Three.js rotation.y convention
    h: r1(h),
    type,
    ...(name ? { name } : {}),
  };
}

function nearestPointOnRoads(roads, tx, tz, nameFilter = null) {
  let best = { x: tx, z: tz, dist: Infinity, angle: 0, road: null };
  for (const r of roads) {
    if (nameFilter && !nameFilter(r)) continue;
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i];
      const b = r.points[i + 1];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1e-4) continue;
      const t = Math.max(0, Math.min(1, ((tx - a[0]) * dx + (tz - a[1]) * dz) / lenSq));
      const px = a[0] + t * dx;
      const pz = a[1] + t * dz;
      const d = Math.hypot(px - tx, pz - tz);
      if (d < best.dist) {
        best = {
          x: px,
          z: pz,
          dist: d,
          angle: Math.atan2(dx, dz),
          road: r,
        };
      }
    }
  }
  return best;
}

function findRoadPairIntersection(roads, predA, predB, targetX = 0, targetZ = 0) {
  let best = null;
  const listA = roads.filter(predA);
  const listB = roads.filter(predB);
  for (const ra of listA) {
    for (const rb of listB) {
      if (ra.id === rb.id) continue;
      for (let i = 0; i < ra.points.length - 1; i++) {
        const a1 = ra.points[i];
        const a2 = ra.points[i + 1];
        for (let j = 0; j < rb.points.length - 1; j++) {
          const b1 = rb.points[j];
          const b2 = rb.points[j + 1];
          const hit = segIntersect(a1[0], a1[1], a2[0], a2[1], b1[0], b1[1], b2[0], b2[1]);
          if (hit) {
            const dist = Math.hypot(hit.x - targetX, hit.z - targetZ);
            if (!best || dist < best.dist) {
              best = {
                x: hit.x,
                z: hit.z,
                dist,
                angleA: Math.atan2(a2[0] - a1[0], a2[1] - a1[1]),
                angleB: Math.atan2(b2[0] - b1[0], b2[1] - b1[1]),
              };
            }
          }
        }
      }
    }
  }
  return best;
}

function postProcessMontpelier(raw) {
  let roads = raw.roads;
  let railroads = raw.railroads;
  let buildings = raw.buildings;
  const bounds = { minX: -1100, maxX: 1100, minZ: -1000, maxZ: 1000 };

  // Ensure main rail line exists & spans smoothly across town
  if (railroads.length === 0) {
    railroads = [
      {
        id: 'up_main',
        name: 'Union Pacific Railroad',
        points: [
          [-640, -900],
          [-430, -320],
          [-320, 0],
          [-180, 420],
          [80, 960],
        ],
      },
    ];
  }

  // Compute tight clamped bounds from roads (expanded so real rail crossing stays well inside bounds)
  let bMinX = -900, bMaxX = 900, bMinZ = -850, bMaxZ = 850;
  for (const r of roads) {
    for (const [x, z] of r.points) {
      if (x < bMinX) bMinX = Math.max(-1450, x);
      if (x > bMaxX) bMaxX = Math.min(1450, x);
      if (z < bMinZ) bMinZ = Math.max(-1240, z);
      if (z > bMaxZ) bMaxZ = Math.min(1040, z);
    }
  }
  bounds.minX = r1(bMinX - 40);
  bounds.maxX = r1(bMaxX + 40);
  bounds.minZ = r1(bMinZ - 40);
  bounds.maxZ = r1(bMaxZ + 40);

  const is4th = (r) => {
    const n = (r.name || '').toLowerCase();
    return n.includes('4th') || n.includes('fourth') || n.includes('89');
  };
  const isWashingtonRaw = (r) => {
    const n = (r.name || '').toLowerCase();
    if (n.includes('washington')) return true;
    if (n.includes('30')) {
      const mid = r.points[Math.floor(r.points.length / 2)];
      return mid && Math.abs(mid[1]) < 120;
    }
    return false;
  };
  const isCanyon = (r) => {
    const n = (r.name || '').toLowerCase();
    return n.includes('canyon') || n.includes('clay');
  };

  // --- EDIT 1: Keep Signalized Intersection at 4th St & Washington St ---
  const sigHit =
    findRoadPairIntersection(roads, is4th, isWashingtonRaw, 0, 0) ||
    nearestPointOnRoads(roads, 0, 0, isWashingtonRaw);
  const signal = {
    x: r1(sigHit.x),
    z: r1(sigHit.z),
    angle: r2(sigHit.angleB ?? sigHit.angle ?? Math.PI / 2),
  };

  const isWashington = (r) => {
    const n = (r.name || '').toLowerCase();
    if (n.includes('washington')) return true;
    if (n.includes('30')) {
      const mid = r.points[Math.floor(r.points.length / 2)];
      return mid && Math.abs(mid[1] - signal.z) < 120;
    }
    return false;
  };

  // --- EDIT 2: Inject Counter-Clockwise Roundabout at Canyon Rd & 4th St ---
  let rbHit = findRoadPairIntersection(roads, isCanyon, is4th, signal.x, signal.z - 240);
  if (!rbHit) {
    // Try northern junction on 4th St / US-89
    const north4th = nearestPointOnRoads(roads, signal.x, signal.z - 220, is4th);
    rbHit = { x: north4th.x, z: north4th.z, angleA: 0, angleB: 0 };
  }
  const roundabout = {
    x: r1(rbHit.x),
    z: r1(rbHit.z),
    innerR: 13,
    outerR: 26,
  };

  // Clip roads cleanly out of the roundabout outer ring so they join smoothly
  const clippedRoads = [];
  for (const r of roads) {
    const pieces = clipPolylineOutsideCircle(r.points, roundabout.x, roundabout.z, roundabout.outerR - 1.5);
    if (pieces.length === 1 && pieces[0].length === r.points.length) {
      clippedRoads.push(r);
    } else {
      pieces.forEach((p, idx) => {
        clippedRoads.push({
          ...r,
          id: `${r.id}_${idx}`,
          points: p.map(([px, pz]) => [r1(px), r1(pz)]),
        });
      });
    }
  }
  roads = clippedRoads;

  // Clear buildings inside roundabout footprint + generous skirt
  buildings = buildings.filter(
    (b) => Math.hypot(b.x - roundabout.x, b.z - roundabout.z) > roundabout.outerR + 12,
  );

  // --- EDIT 3: Flatten Railroad Overpass to Flat At-Grade Crossing ---
  let bestRail = null;
  for (const rr of railroads) {
    for (const r of roads) {
      const washPref = isWashington(r) ? 0 : 300;
      for (let i = 0; i < rr.points.length - 1; i++) {
        const p1 = rr.points[i];
        const p2 = rr.points[i + 1];
        for (let j = 0; j < r.points.length - 1; j++) {
          const q1 = r.points[j];
          const q2 = r.points[j + 1];
          const hit = segIntersect(p1[0], p1[1], p2[0], p2[1], q1[0], q1[1], q2[0], q2[1]);
          if (hit) {
            const score = Math.hypot(hit.x - signal.x, hit.z - signal.z) + washPref;
            if (!bestRail || score < bestRail.score) {
              bestRail = {
                x: hit.x,
                z: hit.z,
                railAngle: Math.atan2(p2[0] - p1[0], p2[1] - p1[1]),
                roadAngle: Math.atan2(q2[0] - q1[0], q2[1] - q1[1]),
                score,
              };
            }
          }
        }
      }
    }
  }
  if (!bestRail) {
    const wash = nearestPointOnRoads(roads, -280, signal.z, isWashington);
    bestRail = {
      x: wash.x,
      z: wash.z,
      railAngle: 0.34,
      roadAngle: wash.angle || Math.PI / 2,
    };
  }
  const railCrossing = {
    x: r1(bestRail.x),
    z: r1(bestRail.z),
    railAngle: r2(bestRail.railAngle),
    roadAngle: r2(bestRail.roadAngle),
  };

  // Clear buildings right on top of the at-grade railroad crossing
  buildings = buildings.filter(
    (b) => Math.hypot(b.x - railCrossing.x, b.z - railCrossing.z) > 26,
  );

  // Ensure bounds always include the real railroad crossing & roundabout with generous margin
  bounds.minX = r1(Math.min(bounds.minX, railCrossing.x - 80, roundabout.x - 80));
  bounds.maxX = r1(Math.max(bounds.maxX, railCrossing.x + 80, roundabout.x + 80));
  bounds.minZ = r1(Math.min(bounds.minZ, railCrossing.z - 80, roundabout.z - 80));
  bounds.maxZ = r1(Math.max(bounds.maxZ, railCrossing.z + 80, roundabout.z + 80));

  // Hidden speed-trap alcoves anchored dynamically to map features (mirrors src/modes/dmvHazards.ts)
  const speedTrapAlcoves = [
    { x: signal.x + 14, z: signal.z + 185, r: 16 },
    { x: roundabout.x + 115, z: roundabout.z - 6, r: 16 },
    { x: signal.x + 620, z: signal.z + 14, r: 16 },
    { x: railCrossing.x + 120, z: railCrossing.z - 14, r: 16 },
    { x: signal.x - 14, z: signal.z + 500, r: 16 },
  ];

  // Pick spawn on 4th St south of Washington & 4th Signal facing North (-Z -> heading = PI)
  const spawnSnap = nearestPointOnRoads(roads, signal.x, signal.z + 115, is4th);
  const spawn = {
    x: r1(spawnSnap.x),
    z: r1(spawnSnap.z),
    heading: Math.PI,
  };

  // Pick downtown crosswalk on Washington St east of 4th & Washington
  const cwSnap = nearestPointOnRoads(roads, signal.x + 115, signal.z, isWashington);
  const crosswalk = {
    x: r1(cwSnap.x),
    z: r1(cwSnap.z),
    roadAngle: r2(cwSnap.angle),
  };

  // Named Montpelier landmarks snapped cleanly onto road edges
  const landmarkTargets = [
    { id: 'wash_4th', name: '4th & Washington', x: signal.x + 10, z: signal.z + 8, district: 'town', filter: isWashington },
    { id: 'courthouse', name: 'Bear Lake Courthouse', x: signal.x + 95, z: signal.z - 140, district: 'town', filter: null },
    { id: 'city_park', name: 'Montpelier City Park', x: signal.x + 220, z: signal.z + 130, district: 'town', filter: null },
    { id: 'depot', name: 'Rail Depot', x: railCrossing.x - 45, z: railCrossing.z + 130, district: 'rail', filter: null },
    { id: 'high_school', name: 'Bear Lake High', x: signal.x + 360, z: signal.z - 260, district: 'town', filter: null },
    { id: 'diner', name: 'Idaho Diner', x: signal.x - 125, z: signal.z + 10, district: 'town', filter: isWashington },
    { id: 'canyon_overlook', name: 'Canyon Rd Overlook', x: roundabout.x + 340, z: roundabout.z - 190, district: 'canyon', filter: isCanyon },
    { id: 'ranch_store', name: 'Ranch Store', x: Math.min(bounds.maxX - 180, 580), z: signal.z + 15, district: 'highway', filter: isWashington },
    { id: 'south_feed', name: 'South US-89 Feed', x: signal.x, z: Math.min(bounds.maxZ - 160, 540), district: 'highway', filter: is4th },
    { id: 'west_truck', name: 'West Hwy Truck Stop', x: Math.max(bounds.minX + 180, -640), z: railCrossing.z, district: 'highway', filter: isWashington },
  ];

  const landmarks = landmarkTargets.map((t) => {
    const snap = nearestPointOnRoads(roads, t.x, t.z, t.filter) || nearestPointOnRoads(roads, t.x, t.z, null);
    const useX = snap.dist < 180 ? snap.x : t.x;
    const useZ = snap.dist < 180 ? snap.z : t.z;
    return {
      id: t.id,
      name: t.name,
      x: r1(useX),
      z: r1(useZ),
      padRadius: 10,
      roadAngle: r2(snap.angle),
      district: t.district,
    };
  });

  // Build protected exclusion circles for gameplay-critical zones
  const exclusions = [
    { x: signal.x, z: signal.z, r: 26 },
    { x: roundabout.x, z: roundabout.z, r: roundabout.outerR + 12 },
    { x: railCrossing.x, z: railCrossing.z, r: 28 },
    { x: crosswalk.x, z: crosswalk.z, r: 14 },
    { x: spawn.x, z: spawn.z, r: 14 },
    ...landmarks.map((lm) => ({ x: lm.x, z: lm.z, r: lm.padRadius + 6 })),
    ...speedTrapAlcoves,
  ];

  // Filter any imported OSM buildings intruding on critical gameplay pads/alcoves
  buildings = buildings.filter((b) => {
    const pad = Math.min(b.w, b.d) * 0.25;
    for (const ex of exclusions) {
      // Keep landmark pads/alcoves clear while allowing downtown corners outside exclusion radius
      if (Math.hypot(b.x - ex.x, b.z - ex.z) < ex.r + pad * 0.4) return false;
    }
    return true;
  });

  // Collect street-to-street intersection corners along Washington St & 4th St for clean setbacks
  const cornerExclusions = [...exclusions];
  for (let i = 0; i < roads.length; i++) {
    const ra = roads[i];
    if (!isWashington(ra) && !is4th(ra)) continue;
    for (let j = 0; j < roads.length; j++) {
      if (i === j) continue;
      const rb = roads[j];
      if (isWashington(ra) && isWashington(rb)) continue;
      if (is4th(ra) && is4th(rb)) continue;
      for (let a = 0; a < ra.points.length - 1; a++) {
        for (let b = 0; b < rb.points.length - 1; b++) {
          const hit = segIntersect(
            ra.points[a][0], ra.points[a][1], ra.points[a + 1][0], ra.points[a + 1][1],
            rb.points[b][0], rb.points[b][1], rb.points[b + 1][0], rb.points[b + 1][1],
          );
          if (hit) cornerExclusions.push({ x: hit.x, z: hit.z, r: 14 });
        }
      }
    }
  }

  // Re-tag downtown core buildings near Washington St & 4th St and step roofline naturally
  for (const b of buildings) {
    if (b.type === 'civic' || b.type === 'school' || b.type === 'depot' || b.type === 'barn' || b.type === 'garage') {
      continue;
    }
    const nearWash =
      b.x >= signal.x - 420 &&
      b.x <= signal.x + 520 &&
      Math.abs(b.z - signal.z) <= 38;
    const near4th =
      b.z >= signal.z - 220 &&
      b.z <= signal.z + 240 &&
      Math.abs(b.x - signal.x) <= 38;
    if (nearWash || near4th) {
      b.type = 'downtown';
      const step = hash01(b.x * 0.43 + b.z * 0.89);
      b.h = r1(5.5 + step * 5.2); // 5.5m - 10.7m stepped western main-street roofline
    }
  }

  // --- Deterministic Downtown Frontage Filler (wall-to-wall Washington St & 4th St blocks) ---
  let seed = 1884;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Spatial bucket index so SAT overlap checks stay fast even with 1,500+ buildings
  const bCellSize = 48;
  const bGrid = new Map();
  const addToBGrid = (b) => {
    const r = Math.hypot(b.w * 0.5, b.d * 0.5) + 2;
    const minCX = Math.floor((b.x - r) / bCellSize);
    const maxCX = Math.floor((b.x + r) / bCellSize);
    const minCZ = Math.floor((b.z - r) / bCellSize);
    const maxCZ = Math.floor((b.z + r) / bCellSize);
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const k = `${cx},${cz}`;
        let arr = bGrid.get(k);
        if (!arr) { arr = []; bGrid.set(k, arr); }
        arr.push(b);
      }
    }
  };
  for (const b of buildings) addToBGrid(b);

  const overlapsExisting = (cand, gap = 0.45) => {
    const r = Math.hypot(cand.w * 0.5, cand.d * 0.5) + gap + 2;
    const minCX = Math.floor((cand.x - r) / bCellSize);
    const maxCX = Math.floor((cand.x + r) / bCellSize);
    const minCZ = Math.floor((cand.z - r) / bCellSize);
    const maxCZ = Math.floor((cand.z + r) / bCellSize);
    const seen = new Set();
    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cz = minCZ; cz <= maxCZ; cz++) {
        const arr = bGrid.get(`${cx},${cz}`);
        if (!arr) continue;
        for (const other of arr) {
          if (seen.has(other)) continue;
          seen.add(other);
          if (obbOverlapSAT(cand, other, gap)) return true;
        }
      }
    }
    return false;
  };

  const isCandidateValid = (cand) => {
    const pts = [[cand.x, cand.z], ...getObbCorners(cand, 0)];
    for (const [px, pz] of pts) {
      // Clear all roads with sidewalk buffer
      const rCheck = minDistToPolylines(px, pz, roads);
      if (rCheck.clearance < 2.2) return false;
      // Clear railroad corridor
      const rrCheck = minDistToPolylines(px, pz, railroads);
      if (rrCheck.dist < 14) return false;
      // Clear critical gameplay zones & intersection corners
      for (const ex of cornerExclusions) {
        if (Math.hypot(px - ex.x, pz - ex.z) < ex.r) return false;
      }
    }
    return !overlapsExisting(cand, 0.45);
  };

  let filledCount = 0;
  for (const r of roads) {
    const washRoad = isWashington(r);
    const fourthRoad = is4th(r);
    if (!washRoad && !fourthRoad) continue;

    for (let i = 0; i < r.points.length - 1; i++) {
      const [ax, az] = r.points[i];
      const [bx, bz] = r.points[i + 1];
      const segDx = bx - ax;
      const segDz = bz - az;
      const segLen = Math.hypot(segDx, segDz);
      if (segLen < 12) continue;

      const ux = segDx / segLen;
      const uz = segDz / segLen;
      const nx = -uz;
      const nz = ux;
      const segAngle = Math.atan2(segDz, segDx);
      const rot = r2(-segAngle);

      for (const side of [-1, 1]) {
        let s = 4;
        while (s < segLen - 8) {
          const midCheckX = ax + ux * (s + 4);
          const midCheckZ = az + uz * (s + 4);
          const inWashCore =
            washRoad &&
            midCheckX >= signal.x - 420 &&
            midCheckX <= signal.x + 520 &&
            Math.abs(midCheckZ - signal.z) <= 85;
          const in4thCore =
            fourthRoad &&
            midCheckZ >= signal.z - 200 &&
            midCheckZ <= signal.z + 220 &&
            Math.abs(midCheckX - signal.x) <= 85;
          if (!inWashCore && !in4thCore) {
            s += 10;
            continue;
          }

          // Pick tight storefront width (8-16m) & depth (14-20m), try narrower fallback for >=10m gaps
          const wPref = 8 + rand() * 8;
          const dPref = 14 + rand() * 6;
          let placed = false;

          for (const tryW of [wPref, Math.max(8, wPref * 0.72), 8.2]) {
            if (s + tryW > segLen - 4) continue;
            const dTry = tryW === 8.2 ? 14.5 : dPref;
            const centerS = s + tryW * 0.5;
            const setback = r.width * 0.5 + 3.0 + dTry * 0.5;
            const cand = {
              x: r1(ax + ux * centerS + nx * side * setback),
              z: r1(az + uz * centerS + nz * side * setback),
              w: r1(tryW),
              d: r1(dTry),
              rot,
              h: r1(5.5 + rand() * 4.5), // 5.5m - 10.0m downtown facade height
              type: 'downtown',
            };
            if (isCandidateValid(cand)) {
              buildings.push(cand);
              addToBGrid(cand);
              filledCount++;
              const alley = 0.5 + rand() * 1.0; // 0.5m - 1.5m tight alley
              s += tryW + alley;
              placed = true;
              break;
            }
          }
          if (!placed) {
            s += 3.5;
          }
        }
      }
    }
  }
  console.log(`Downtown frontage filler added ${filledCount} storefronts along Washington St & 4th St.`);

  // Collect key intersections for rendering & signage
  const intersections = [
    { id: 'int_signal_4th_wash', x: signal.x, z: signal.z, type: 'light', name: '4th & Washington', angle: signal.angle },
    { id: 'int_roundabout_canyon', x: roundabout.x, z: roundabout.z, type: 'roundabout', name: 'Canyon Rd Roundabout', radius: roundabout.outerR },
    { id: 'int_rail_wash', x: railCrossing.x, z: railCrossing.z, type: 'rail', name: 'Union Pacific Crossing', angle: railCrossing.roadAngle },
  ];

  // Add stop intersections near downtown grid
  const stopSeen = new Set();
  for (let i = 0; i < roads.length; i += 2) {
    const ra = roads[i];
    if (Math.hypot(ra.points[0][0], ra.points[0][1]) > 750) continue;
    for (let j = i + 1; j < roads.length; j += 3) {
      const rb = roads[j];
      if (ra.name === rb.name) continue;
      if (intersections.length >= 28) break;
      const a0 = ra.points[0], a1 = ra.points[ra.points.length - 1];
      const b0 = rb.points[0], b1 = rb.points[rb.points.length - 1];
      const hit = segIntersect(a0[0], a0[1], a1[0], a1[1], b0[0], b0[1], b1[0], b1[1]);
      if (!hit) continue;
      if (Math.hypot(hit.x - signal.x, hit.z - signal.z) < 40) continue;
      if (Math.hypot(hit.x - roundabout.x, hit.z - roundabout.z) < 55) continue;
      if (Math.hypot(hit.x - railCrossing.x, hit.z - railCrossing.z) < 40) continue;
      const key = `${Math.round(hit.x / 40)}_${Math.round(hit.z / 40)}`;
      if (stopSeen.has(key)) continue;
      stopSeen.add(key);
      intersections.push({
        id: `int_stop_${intersections.length}`,
        x: r1(hit.x),
        z: r1(hit.z),
        type: 'stop',
        angle: r2(Math.atan2(a1[0] - a0[0], a1[1] - a0[1])),
      });
    }
  }

  return {
    meta: {
      name: 'Montpelier, Idaho',
      originLat: ORIGIN_LAT,
      originLon: ORIGIN_LON,
      source: raw.source,
      bounds,
      spawn,
      roundabout,
      signal,
      railCrossing,
      crosswalk,
    },
    roads,
    intersections,
    railroads,
    buildings,
    landmarks,
  };
}

function generateFallbackMontpelier() {
  const roads = [];
  let rid = 1;
  const pushRoad = (name, highway, pts, width, speedLimit, surface = 'asphalt') => {
    roads.push({
      id: `fb_${rid++}`,
      name,
      highway,
      points: pts.map(([x, z]) => [r1(x), r1(z)]),
      width,
      lanes: 2,
      speedLimit,
      surface,
    });
  };

  // Main US-30 / Washington St (non-overlapping segments: 45 MPH outer hwys, 25 MPH town)
  pushRoad('US-30 West Hwy', 'trunk', [[-960, 0], [-540, 0]], 14, 45);
  pushRoad('Washington St (US-30)', 'trunk', [[-540, 0], [-330, 0], [0, 0], [560, 0]], 14, 25);
  pushRoad('US-30 East Hwy', 'trunk', [[560, 0], [980, 0]], 14, 45);

  // Main US-89 / 4th St (non-overlapping segments: 35/45 MPH outer, 25 MPH town)
  pushRoad('US-89 North Hwy', 'primary', [[0, -860], [0, -480]], 14, 35);
  pushRoad('4th St (US-89)', 'primary', [[0, -480], [0, -240], [0, 0], [0, 480]], 14, 25);
  pushRoad('US-89 South Hwy', 'primary', [[0, 480], [0, 880]], 14, 45);

  // Canyon Rd branching NE from 4th St roundabout at (0, -240)
  pushRoad('Canyon Rd', 'secondary', [[0, -240], [180, -270], [420, -340], [720, -450], [960, -560]], 12.5, 35);

  // North-South numbered streets (1st–10th St)
  const nsStreets = [
    [-420, '1st St'],
    [-280, '2nd St'],
    [-140, '3rd St'],
    [140, '5th St'],
    [280, '6th St'],
    [420, '7th St'],
    [560, '8th St'],
    [700, '9th St'],
  ];
  for (const [x, name] of nsStreets) {
    pushRoad(name, 'residential', [[x, -520], [x, 480]], 10, 25);
  }

  // East-West avenues
  const ewStreets = [
    [-480, 'Adams Ave'],
    [-360, 'Clay Ave'],
    [-240, 'Grant Ave'],
    [-120, 'Lincoln Ave'],
    [120, 'Monroe Ave'],
    [240, 'Jefferson Ave'],
    [360, 'Fremont Ave'],
    [480, 'Bear Lake Blvd'],
  ];
  for (const [z, name] of ewStreets) {
    pushRoad(name, z === -480 || z === 480 ? 'tertiary' : 'residential', [[-540, z], [760, z]], 10, z === 480 || z === -480 ? 35 : 25);
  }

  // Rural highway loop & farm lanes
  pushRoad('East Ranch Rd', 'unclassified', [[820, -500], [840, 0], [820, 480]], 9.5, 45, 'gravel');
  pushRoad('West Industrial Rd', 'unclassified', [[-740, -420], [-740, 420]], 10, 35, 'gravel');

  // Union Pacific Railroad cutting NW-SE through town west of 4th St
  const railroads = [
    {
      id: 'up_main',
      name: 'Union Pacific Railroad',
      points: [
        [-640, -880],
        [-470, -420],
        [-330, 0],
        [-190, 420],
        [-20, 920],
      ],
    },
  ];

  // Authentic dense town-wide building footprints (used only if Overpass is unreachable)
  const buildings = [];
  const blockXs = [-350, -210, -70, 70, 210, 350, 490, 630];
  const blockZs = [-420, -300, -180, -60, 60, 180, 300, 420];
  let seed = 1864;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Town block residential + garage fill (~600-800 footprints before downtown frontage filler)
  for (const bx of blockXs) {
    for (const bz of blockZs) {
      if (Math.hypot(bx, bz + 240) < 52) continue; // clear Canyon roundabout
      if (Math.abs(bx + 330 - bz * 0.33) < 38) continue; // clear railroad corridor
      if (bx === 210 && bz === 180) continue; // City Park open lawn

      const nearMain = Math.abs(bz) < 90 || Math.abs(bx) < 90;
      const cols = nearMain ? 4 : 3;
      const rows = nearMain ? 3 : 3;
      for (let ci = 0; ci < cols; ci++) {
        for (let ri = 0; ri < rows; ri++) {
          if (!nearMain && rand() < 0.12) continue;
          const ox = bx - 46 + (ci + 0.5) * (92 / cols) + (rand() - 0.5) * 6;
          const oz = bz - 38 + (ri + 0.5) * (76 / rows) + (rand() - 0.5) * 6;
          if (Math.hypot(ox, oz) < 32) continue;
          if (Math.hypot(ox, oz + 240) < 46) continue;
          if (Math.abs(ox + 330 - oz * 0.33) < 26) continue;

          // Keep clean road setback from grid streets
          const distEW = Math.abs(((oz + 540) % 120) - 60);
          const distNS = Math.abs(((ox + 560) % 140) - 70);
          if (distEW > 44 || distNS > 54) continue;

          const isComm = nearMain && rand() > 0.45;
          const w = isComm ? 11 + rand() * 8 : 8.5 + rand() * 4.5;
          const d = isComm ? 11 + rand() * 6 : 8 + rand() * 4.5;
          buildings.push({
            x: r1(ox),
            z: r1(oz),
            w: r1(w),
            d: r1(d),
            rot: 0,
            h: r1(isComm ? 5.8 + rand() * 4.2 : 3.9 + rand() * 2.4),
            type: isComm ? 'commercial' : 'residential',
          });

          // Occasional backyard detached garage/shed
          if (!isComm && rand() < 0.42) {
            const gx = ox + (rand() < 0.5 ? -8.5 : 8.5);
            const gz = oz + (rand() < 0.5 ? -7.5 : 7.5);
            if (Math.abs(gx + 330 - gz * 0.33) > 26 && Math.hypot(gx, gz + 240) > 48) {
              buildings.push({
                x: r1(gx),
                z: r1(gz),
                w: r1(5 + rand() * 2.2),
                d: r1(4.5 + rand() * 2),
                rot: 0,
                h: r1(3.1 + rand() * 1.4),
                type: 'garage',
              });
            }
          }
        }
      }
    }
  }

  // Named civic, school, depot, and rural ranch barns
  buildings.push(
    { x: 95, z: -165, w: 28, d: 20, rot: 0, h: 12.2, type: 'civic', name: 'Bear Lake Courthouse' },
    { x: 355, z: -290, w: 38, d: 22, rot: 0, h: 10.5, type: 'school', name: 'Bear Lake High' },
    { x: -375, z: 135, w: 24, d: 12, rot: -0.32, h: 8.6, type: 'depot', name: 'Rail Depot' },
    { x: 785, z: -120, w: 20, d: 14, rot: 0, h: 4.8, type: 'barn', name: 'East Ranch Barn' },
    { x: 775, z: 210, w: 18, d: 13, rot: 0, h: 4.5, type: 'barn', name: 'Hay Barn' },
    { x: -790, z: -180, w: 22, d: 14, rot: 0, h: 4.7, type: 'barn', name: 'West Barn' },
  );

  return { source: 'fallback', roads, railroads, buildings };
}

async function fetchFromOverpass() {
  const query = `
[out:json][timeout:30];
(
  way["highway"~"^(trunk|primary|secondary|tertiary|residential|unclassified)$"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["railway"="rail"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["building"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  relation["building"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
);
out body;
>;
out skel qt;
`.trim();

  for (const url of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Fetching Montpelier, ID from ${url} ...`);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': 'ChaosTheoryDMV-MapExtractor/1.0 (educational browser game)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) {
        console.warn(`Overpass HTTP ${res.status} from ${url}`);
        continue;
      }
      const json = await res.json();
      if (!json.elements || json.elements.length < 50) {
        console.warn(`Overpass returned too few elements (${json.elements?.length ?? 0})`);
        continue;
      }

      const nodes = new Map();
      const waysById = new Map();
      for (const el of json.elements) {
        if (el.type === 'node') nodes.set(el.id, project(el.lat, el.lon));
        else if (el.type === 'way') waysById.set(el.id, el);
      }

      const roads = [];
      const railroads = [];
      let buildings = [];

      for (const el of json.elements) {
        if (el.type === 'way' && el.nodes && el.tags) {
          const rawPts = el.nodes.map((nid) => nodes.get(nid)).filter(Boolean);
          if (rawPts.length < 2) continue;

          if (el.tags.highway) {
            const chunks = clipPolylineToBox(rawPts, CLIP_BOX);
            chunks.forEach((chunk, ci) => {
              const simp = rdpSimplify(chunk, 1.8).map(([x, z]) => [r1(x), r1(z)]);
              if (simp.length < 2) return;
              const mid = simp[Math.floor(simp.length / 2)];
              const spec = classifyRoadSpec(el.tags.highway, el.tags.name, mid[0], mid[1]);
              roads.push({
                id: chunks.length === 1 ? `osm_${el.id}` : `osm_${el.id}_c${ci}`,
                name: el.tags.name || el.tags.ref || 'Local Street',
                highway: el.tags.highway,
                points: simp,
                width: spec.width,
                lanes: spec.lanes,
                speedLimit: spec.speedLimit,
                surface: spec.surface,
              });
            });
          } else if (el.tags.railway === 'rail') {
            const chunks = clipPolylineToBox(rawPts, CLIP_BOX);
            chunks.forEach((chunk, ci) => {
              const simp = rdpSimplify(chunk, 2.5).map(([x, z]) => [r1(x), r1(z)]);
              if (simp.length >= 2) {
                railroads.push({
                  id: chunks.length === 1 ? `rail_${el.id}` : `rail_${el.id}_c${ci}`,
                  name: el.tags.name || 'Union Pacific Railroad',
                  points: simp,
                });
              }
            });
          } else if (el.tags.building) {
            const obb = footprintToOBB(rawPts, el.tags);
            if (obb) buildings.push(obb);
          }
        } else if (el.type === 'relation' && el.tags?.building && Array.isArray(el.members)) {
          // Stitch outer ring ways for multipolygon building relations
          const outerWays = el.members
            .filter((m) => m.type === 'way' && (m.role === 'outer' || !m.role))
            .map((m) => waysById.get(m.ref))
            .filter((w) => w && Array.isArray(w.nodes) && w.nodes.length >= 2);
          if (outerWays.length === 0) continue;

          const ringIds = [...outerWays[0].nodes];
          const remaining = outerWays.slice(1);
          while (remaining.length > 0) {
            const tail = ringIds[ringIds.length - 1];
            const idx = remaining.findIndex(
              (w) => w.nodes[0] === tail || w.nodes[w.nodes.length - 1] === tail,
            );
            if (idx === -1) {
              // Disjoint outer piece; stop stitching main ring
              break;
            }
            const nextW = remaining.splice(idx, 1)[0];
            const seq = nextW.nodes[0] === tail ? nextW.nodes.slice(1) : [...nextW.nodes].reverse().slice(1);
            ringIds.push(...seq);
          }
          const polyPts = ringIds.map((nid) => nodes.get(nid)).filter(Boolean);
          const obb = footprintToOBB(polyPts, el.tags);
          if (obb) buildings.push(obb);
        }
      }

      // Prioritize named/downtown/central footprints and cap at 1,600 for lean payload
      buildings.sort((a, b) => {
        const scoreA = (a.name ? -500 : 0) + Math.hypot(a.x, a.z) * 0.45 - Math.max(a.w, a.d) * 2.5;
        const scoreB = (b.name ? -500 : 0) + Math.hypot(b.x, b.z) * 0.45 - Math.max(b.w, b.d) * 2.5;
        return scoreA - scoreB;
      });
      if (buildings.length > 1600) buildings = buildings.slice(0, 1600);

      console.log(`Parsed Overpass: ${roads.length} roads, ${railroads.length} rail ways, ${buildings.length} buildings.`);
      return { source: 'overpass', roads, railroads, buildings };
    } catch (err) {
      console.warn(`Overpass error on ${url}: ${err.message}`);
    }
  }
  return null;
}

async function main() {
  const forceFallback = process.argv.includes('--fallback');
  let raw = forceFallback ? null : await fetchFromOverpass();
  if (!raw) {
    console.log('Using authentic offline Montpelier grid fallback generator.');
    raw = generateFallbackMontpelier();
  }

  const mapData = postProcessMontpelier(raw);
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  const jsonStr = JSON.stringify(mapData);
  fs.writeFileSync(OUT_PATH, jsonStr, 'utf8');
  const rawKb = (Buffer.byteLength(jsonStr, 'utf8') / 1024).toFixed(1);
  const gzKb = (zlib.gzipSync(jsonStr).length / 1024).toFixed(1);

  console.log(`Wrote ${OUT_PATH}`);
  console.log(`Source: ${mapData.meta.source} | Raw: ${rawKb} KB | Gzip: ${gzKb} KB`);
  console.log(
    `Roads: ${mapData.roads.length} | Railroads: ${mapData.railroads.length} | Buildings: ${mapData.buildings.length} | Landmarks: ${mapData.landmarks.length}`,
  );
  console.log(`Signal: (${mapData.meta.signal.x}, ${mapData.meta.signal.z})`);
  console.log(`Roundabout: (${mapData.meta.roundabout.x}, ${mapData.meta.roundabout.z})`);
  console.log(`Rail Crossing: (${mapData.meta.railCrossing.x}, ${mapData.meta.railCrossing.z})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
