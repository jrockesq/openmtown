import { DeliveryStop, JobKind } from '../../types';

export interface JobOffer {
  id: string;
  kind: JobKind;
  title: string;
  subtitle: string;
  pickup: DeliveryStop;
  dropoff: DeliveryStop;
  basePay: number;
  maxBonus: number;
  bonusTimeSec?: number;
  beaconHex: number;
  beaconCss: string;
}

export interface JobUpdateContext {
  dt: number;
  playerX: number;
  playerZ: number;
  playerSpeedMph: number;
  railGateDown: boolean;
  railSprintCountdown: number;
  railCrossingX: number;
}

export interface JobMetricHud {
  label: string;
  value: string;
  progress: number; // 0..1
  tone: 'good' | 'warn' | 'bad';
  projectedBonus: number;
}

export interface JobCompletionResult {
  kind: JobKind;
  title: string;
  basePay: number;
  bonusPay: number;
  totalPay: number;
  bonusLabel: string;
}

export interface JobHandler {
  readonly kind: JobKind;
  createOffer(
    stops: DeliveryStop[],
    excludePickupIds: Set<string>,
    railCrossing: { x: number; z: number },
  ): JobOffer;
  onStart(offer: JobOffer): void;
  update(ctx: JobUpdateContext): void;
  onBump(): void;
  getMetricHud(): JobMetricHud;
  complete(): JobCompletionResult;
}
