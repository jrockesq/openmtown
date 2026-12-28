import * as THREE from 'three';
import { NearbyPrompt } from '../types';
import { StoryMissionDef } from '../modes/story/storyMissions';
import { JobOffer } from '../modes/jobs/jobTypes';

export interface ValleyTokenDef {
  id: string;
  name: string;
  x: number;
  z: number;
}

export const VALLEY_TOKENS: readonly ValleyTokenDef[] = [
  { id: 'vt_roundabout', name: 'Roundabout North Rim', x: 2, z: -516 },
  { id: 'vt_canyon', name: 'Canyon Rd Overlook', x: 341.3, z: -674.4 },
  { id: 'vt_courthouse', name: 'Bear Lake Courthouse', x: 1, z: -140 },
  { id: 'vt_highschool', name: 'Bear Lake High', x: 247.4, z: -261.8 },
  { id: 'vt_park', name: 'Montpelier City Park', x: 243.7, z: 131.1 },
  { id: 'vt_alley_nw', name: 'NW Block Alley', x: -240, z: -180 },
  { id: 'vt_alley_se', name: 'SE Residential Corner', x: 320, z: 220 },
  { id: 'vt_res_sw', name: 'SW Block Corner', x: -360, z: 260 },
  { id: 'vt_res_ne', name: 'NE Foothill Edge', x: 410, z: -190 },
  { id: 'vt_range_east', name: 'East Open Range', x: 660, z: -18 },
  { id: 'vt_range_north', name: 'North Open Range', x: 540, z: -355 },
  { id: 'vt_rail_siding', name: 'UP Rail Siding', x: -1208, z: 91 },
];

interface TokenVisual {
  def: ValleyTokenDef;
  group: THREE.Group;
  collected: boolean;
}

/**
 * Manages diegetic world beacons for the next Story Mission (gold pillar + diamond crest),
 * 12 spinning collectible "Valley Tokens", and contextual [E] interaction prompts.
 */
export class OpenWorldEventsManager {
  private readonly tokens: TokenVisual[] = [];
  private readonly storyBeacon = new THREE.Group();
  private readonly storyRing: THREE.Mesh;
  private readonly storyDiamond: THREE.Mesh;
  private readonly storyPillarMat: THREE.MeshBasicMaterial;
  private pulseTime = 0;

  constructor(scene: THREE.Scene, collectedIds: string[]) {
    const collectedSet = new Set(collectedIds);

    // 1. Gold Story Start Beacon
    this.storyPillarMat = new THREE.MeshBasicMaterial({
      color: 0xffd836,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(3.8, 4.6, 120, 18, 1, true),
      this.storyPillarMat,
    );
    pillar.position.y = 60;
    this.storyBeacon.add(pillar);

    this.storyRing = new THREE.Mesh(
      new THREE.RingGeometry(4.8, 7.2, 32),
      new THREE.MeshBasicMaterial({
        color: 0xffd836,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
      }),
    );
    this.storyRing.rotation.x = -Math.PI / 2;
    this.storyRing.position.y = 0.17;
    this.storyBeacon.add(this.storyRing);

    this.storyDiamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.1, 0),
      new THREE.MeshStandardMaterial({
        color: 0xffe066,
        emissive: 0xffb703,
        emissiveIntensity: 0.95,
        metalness: 0.45,
        roughness: 0.2,
      }),
    );
    this.storyDiamond.position.y = 3.2;
    this.storyBeacon.add(this.storyDiamond);

    this.storyBeacon.visible = false;
    scene.add(this.storyBeacon);

    // 2. 12 Spinning Collectible Valley Tokens
    const coinGeo = new THREE.CylinderGeometry(0.65, 0.65, 0.16, 16);
    coinGeo.rotateZ(Math.PI / 2);
    const coinMat = new THREE.MeshStandardMaterial({
      color: 0xffd836,
      emissive: 0xffae00,
      emissiveIntensity: 0.65,
      metalness: 0.72,
      roughness: 0.22,
    });
    const haloGeo = new THREE.RingGeometry(0.95, 1.35, 20);
    haloGeo.rotateX(-Math.PI / 2);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffd836,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
    });

    for (const def of VALLEY_TOKENS) {
      const group = new THREE.Group();
      group.position.set(def.x, 0, def.z);
      const coin = new THREE.Mesh(coinGeo, coinMat);
      coin.position.y = 1.25;
      coin.name = 'coin';
      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.position.y = 0.12;
      group.add(coin, halo);

      const collected = collectedSet.has(def.id);
      group.visible = !collected;
      scene.add(group);
      this.tokens.push({ def, group, collected });
    }
  }

  public getTotalTokens(): number {
    return this.tokens.length;
  }

  public getUncollectedPositions(): { x: number; z: number }[] {
    return this.tokens
      .filter((t) => !t.collected)
      .map((t) => ({ x: t.def.x, z: t.def.z }));
  }

  public update(
    dt: number,
    px: number,
    pz: number,
    showStoryBeacon: boolean,
    nextMission: StoryMissionDef | null,
    sideOffers: JobOffer[],
    activityBusy: boolean,
  ): {
    collectedNow: ValleyTokenDef[];
    nearbyPrompt: NearbyPrompt | null;
  } {
    this.pulseTime += dt;
    const pulse = 0.88 + 0.22 * Math.sin(this.pulseTime * 4.2);

    // Update spinning gold Valley Tokens & pickup check
    const collectedNow: ValleyTokenDef[] = [];
    for (const tok of this.tokens) {
      if (tok.collected) continue;
      const coin = tok.group.getObjectByName('coin');
      if (coin) {
        coin.rotation.y += dt * 2.6;
        coin.position.y = 1.25 + Math.sin(this.pulseTime * 3.0 + tok.def.x * 0.05) * 0.2;
      }
      if (Math.hypot(px - tok.def.x, pz - tok.def.z) <= 3.5) {
        tok.collected = true;
        tok.group.visible = false;
        collectedNow.push(tok.def);
      }
    }

    // Update Gold Story Mission Start Beacon
    let nearbyPrompt: NearbyPrompt | null = null;
    if (showStoryBeacon && nextMission && !activityBusy) {
      this.storyBeacon.visible = true;
      this.storyBeacon.position.set(nextMission.start.x, 0, nextMission.start.z);
      this.storyRing.scale.set(pulse, pulse, 1);
      this.storyDiamond.rotation.y += dt * 1.9;
      this.storyDiamond.position.y = 3.2 + Math.sin(this.pulseTime * 3.2) * 0.35;
      this.storyPillarMat.opacity = 0.18 + 0.08 * Math.sin(this.pulseTime * 2.8);

      const dStory = Math.hypot(px - nextMission.start.x, pz - nextMission.start.z);
      if (dStory <= nextMission.start.radius + 3.5) {
        nearbyPrompt = {
          kind: 'story',
          id: nextMission.id,
          title: `ACT ${nextMission.actNumber}: ${nextMission.title}`,
          subtitle: nextMission.summary,
          badge: 'STORY',
        };
      }
    } else {
      this.storyBeacon.visible = false;
    }

    // Check cyan Side-Job Beacons if no Story prompt took priority
    if (!nearbyPrompt && !activityBusy) {
      for (const offer of sideOffers) {
        const dJob = Math.hypot(px - offer.pickup.x, pz - offer.pickup.z);
        if (dJob <= offer.pickup.padRadius + 3.5) {
          nearbyPrompt = {
            kind: 'job',
            id: offer.id,
            title: offer.title,
            subtitle: `${offer.subtitle} • $${offer.basePay}+$${offer.maxBonus}`,
            badge: 'SIDE JOB',
          };
          break;
        }
      }
    }

    return { collectedNow, nearbyPrompt };
  }
}
