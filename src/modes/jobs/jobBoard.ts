import * as THREE from 'three';
import { ActiveJobHud, DeliveryStop, JobOfferSummary } from '../../types';
import { CourierJobHandler } from './courierJob';
import { DepotSprintJobHandler } from './depotSprintJob';
import { FragileJobHandler } from './fragileJob';
import { JobCompletionResult, JobHandler, JobOffer, JobUpdateContext } from './jobTypes';

interface BeaconVisual {
  group: THREE.Group;
  pillarMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
}

export type JobBoardUpdateEvent =
  | { event: 'none' }
  | { event: 'started'; offer: JobOffer }
  | { event: 'completed'; result: JobCompletionResult };

function makeBeacon(hex: number, radius = 5.0): BeaconVisual {
  const group = new THREE.Group();
  const pillarMat = new THREE.MeshBasicMaterial({
    color: hex,
    transparent: true,
    opacity: 0.22,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pillar = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.78, radius * 0.94, 110, 18, 1, true),
    pillarMat,
  );
  pillar.position.y = 55;
  group.add(pillar);

  const ringMat = new THREE.MeshBasicMaterial({
    color: hex,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });
  const ringMesh = new THREE.Mesh(new THREE.RingGeometry(radius, radius + 2.6, 30), ringMat);
  ringMesh.rotation.x = -Math.PI / 2;
  ringMesh.position.y = 0.16;
  group.add(ringMesh);

  return { group, pillarMat, ringMesh, ringMat };
}

export class JobBoardManager {
  private readonly handlers: JobHandler[];
  private readonly offers: JobOffer[] = [];
  private readonly offerBeacons: BeaconVisual[] = [];
  private readonly dropoffBeacon: BeaconVisual;

  private readonly compassGroup = new THREE.Group();
  private readonly compassMat: THREE.MeshStandardMaterial;

  private activeHandler: JobHandler | null = null;
  private activeOffer: JobOffer | null = null;
  private trackedOfferId: string | null = null;
  private pulseTime = 0;

  constructor(
    scene: THREE.Scene,
    private readonly stops: DeliveryStop[],
    private readonly railCrossing: { x: number; z: number },
  ) {
    this.handlers = [
      new CourierJobHandler(),
      new FragileJobHandler(),
      new DepotSprintJobHandler(),
    ];

    this.dropoffBeacon = makeBeacon(0x2ef27d, 5.5);
    this.dropoffBeacon.group.visible = false;
    scene.add(this.dropoffBeacon.group);

    this.compassMat = new THREE.MeshStandardMaterial({
      color: 0xffd836,
      emissive: 0xffb800,
      emissiveIntensity: 0.85,
      roughness: 0.25,
    });
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.22, 1.35), this.compassMat);
    shaft.position.set(0, 0, -0.35);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.35, 4), this.compassMat);
    tip.rotation.x = Math.PI / 2;
    tip.rotation.y = Math.PI / 4;
    tip.scale.set(1, 1, 0.45);
    tip.position.set(0, 0, 0.85);
    this.compassGroup.add(shaft, tip);
    this.compassGroup.visible = false;
    scene.add(this.compassGroup);

    const used = new Set<string>();
    for (const h of this.handlers) {
      const offer = h.createOffer(this.stops, used, this.railCrossing);
      used.add(offer.pickup.id);
      this.offers.push(offer);

      // Cyan beacons distinguish optional Side Jobs from Gold Story Beacons
      const beacon = makeBeacon(0x38bdf8, 4.6);
      beacon.group.position.set(offer.pickup.x, 0, offer.pickup.z);
      scene.add(beacon.group);
      this.offerBeacons.push(beacon);
    }
  }

  public hasActiveJob(): boolean {
    return this.activeOffer !== null;
  }

  public getOffers(): JobOffer[] {
    return this.offers;
  }

  public startOfferById(id: string): JobOffer | null {
    const idx = this.offers.findIndex((o) => o.id === id);
    if (idx < 0) return null;
    const offer = this.offers[idx];
    this.activeOffer = offer;
    this.activeHandler = this.handlers[idx];
    this.activeHandler.onStart(offer);
    this.trackedOfferId = null;
    return offer;
  }

  public trackOffer(id: string | null): void {
    this.trackedOfferId = this.trackedOfferId === id ? null : id;
  }

  public abandonActiveJob(): boolean {
    if (!this.activeOffer) return false;
    this.activeOffer = null;
    this.activeHandler = null;
    this.dropoffBeacon.group.visible = false;
    return true;
  }

  public notifyBump(): void {
    if (this.activeHandler) {
      this.activeHandler.onBump();
    }
  }

  public getOfferSummaries(px: number, pz: number): JobOfferSummary[] {
    return this.offers.map((o) => ({
      id: o.id,
      kind: o.kind,
      title: o.title,
      subtitle: o.subtitle,
      pickupName: o.pickup.name,
      dropoffName: o.dropoff.name,
      pickupX: o.pickup.x,
      pickupZ: o.pickup.z,
      distanceMeters: Math.round(Math.hypot(o.pickup.x - px, o.pickup.z - pz)),
      basePay: o.basePay,
      maxBonus: o.maxBonus,
      beaconCssColor: '#38bdf8',
      tracked: this.trackedOfferId === o.id,
    }));
  }

  public getActiveHud(px: number, pz: number): ActiveJobHud | null {
    if (!this.activeOffer || !this.activeHandler) return null;
    const metric = this.activeHandler.getMetricHud();
    const d = this.activeOffer.dropoff;
    return {
      kind: this.activeOffer.kind,
      title: this.activeOffer.title,
      dropoffName: d.name,
      dropoffX: d.x,
      dropoffZ: d.z,
      distanceMeters: Math.round(Math.hypot(d.x - px, d.z - pz)),
      metricLabel: metric.label,
      metricValue: metric.value,
      metricProgress: metric.progress,
      metricTone: metric.tone,
      basePay: this.activeOffer.basePay,
      projectedBonus: metric.projectedBonus,
    };
  }

  private refreshOfferAt(index: number): void {
    const used = new Set<string>();
    this.offers.forEach((o, i) => {
      if (i !== index) used.add(o.pickup.id);
    });
    const next = this.handlers[index].createOffer(this.stops, used, this.railCrossing);
    this.offers[index] = next;
    const b = this.offerBeacons[index];
    b.group.position.set(next.pickup.x, 0, next.pickup.z);
    b.pillarMat.color.setHex(0x38bdf8);
    b.ringMat.color.setHex(0x38bdf8);
  }

  public update(
    ctx: JobUpdateContext,
    playerHeading: number,
    visible: boolean,
  ): JobBoardUpdateEvent {
    this.pulseTime += ctx.dt;
    const pulse = 0.88 + 0.22 * Math.sin(this.pulseTime * 4.2);
    const opacity = 0.16 + 0.08 * Math.sin(this.pulseTime * 3.0);

    if (!visible) {
      this.offerBeacons.forEach((b) => { b.group.visible = false; });
      this.dropoffBeacon.group.visible = false;
      this.compassGroup.visible = false;
      return { event: 'none' };
    }

    if (this.activeOffer && this.activeHandler) {
      this.offerBeacons.forEach((b) => { b.group.visible = false; });
      this.dropoffBeacon.group.visible = true;
      this.dropoffBeacon.group.position.set(this.activeOffer.dropoff.x, 0, this.activeOffer.dropoff.z);
      this.dropoffBeacon.ringMesh.scale.set(pulse, pulse, 1);
      this.dropoffBeacon.pillarMat.opacity = opacity + 0.03;

      this.activeHandler.update(ctx);

      const dx = this.activeOffer.dropoff.x - ctx.playerX;
      const dz = this.activeOffer.dropoff.z - ctx.playerZ;
      const dist = Math.hypot(dx, dz);

      this.updateCompass(ctx.playerX, ctx.playerZ, playerHeading, dx, dz, 0x2ef27d, 0x0ec95b);

      if (dist <= this.activeOffer.dropoff.padRadius + 3.2 && ctx.playerSpeedMph < 38) {
        const result = this.activeHandler.complete();
        const completedIndex = this.handlers.indexOf(this.activeHandler);
        this.activeOffer = null;
        this.activeHandler = null;
        this.dropoffBeacon.group.visible = false;
        if (completedIndex >= 0) this.refreshOfferAt(completedIndex);
        return { event: 'completed', result };
      }
      return { event: 'none' };
    }

    // Idle free-roam mode: show all 3 job offer beacons
    this.dropoffBeacon.group.visible = false;
    let trackedTarget: JobOffer | null = null;

    for (let i = 0; i < this.offers.length; i++) {
      const offer = this.offers[i];
      const beacon = this.offerBeacons[i];
      beacon.group.visible = true;
      beacon.ringMesh.scale.set(pulse, pulse, 1);
      beacon.pillarMat.opacity = this.trackedOfferId === offer.id ? opacity + 0.1 : opacity;

      if (this.trackedOfferId === offer.id) trackedTarget = offer;
    }

    if (trackedTarget) {
      this.updateCompass(
        ctx.playerX,
        ctx.playerZ,
        playerHeading,
        trackedTarget.pickup.x - ctx.playerX,
        trackedTarget.pickup.z - ctx.playerZ,
        0x38bdf8,
        0x38bdf8,
      );
    } else {
      this.compassGroup.visible = false;
    }

    return { event: 'none' };
  }

  private updateCompass(
    px: number,
    pz: number,
    heading: number,
    dx: number,
    dz: number,
    hex: number,
    emissiveHex: number,
  ): void {
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    this.compassGroup.visible = true;
    this.compassGroup.position.set(
      px + fx * 1.4,
      3.9 + Math.sin(this.pulseTime * 3.6) * 0.22,
      pz + fz * 1.4,
    );
    this.compassGroup.rotation.y = Math.atan2(dx, dz);
    this.compassMat.color.setHex(hex);
    this.compassMat.emissive.setHex(emissiveHex);
  }
}
