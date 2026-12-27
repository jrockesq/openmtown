import { DeliveryStop } from '../../types';
import {
  JobCompletionResult,
  JobHandler,
  JobMetricHud,
  JobOffer,
  JobUpdateContext,
} from './jobTypes';

let sprintSeq = 1;

const WEST_SIDE_TURNOUT: DeliveryStop = {
  id: 'west_side_turnout',
  name: 'West Side Turnout (Past Tracks)',
  x: -1365,
  z: 5.3,
  padRadius: 12,
};

export class DepotSprintJobHandler implements JobHandler {
  public readonly kind = 'depot_sprint' as const;
  private offer: JobOffer | null = null;
  private beatMissed = false;
  private crossedTracks = false;
  private lastCountdown = 32;

  public createOffer(
    stops: DeliveryStop[],
    excludePickupIds: Set<string>,
    railCrossing: { x: number; z: number },
  ): JobOffer {
    let pickup = stops.find((s) => s.id === 'west_truck');
    if (!pickup || excludePickupIds.has(pickup.id)) {
      const eastOfTracks = stops
        .filter((s) => s.x > railCrossing.x + 250 && s.x < railCrossing.x + 900 && !excludePickupIds.has(s.id))
        .sort((a, b) => Math.abs(a.x - (railCrossing.x + 630)) - Math.abs(b.x - (railCrossing.x + 630)));
      pickup = eastOfTracks[0] ?? stops.find((s) => s.id === 'west_truck') ?? stops[0];
    }

    return {
      id: `depot_sprint_${sprintSeq++}`,
      kind: 'depot_sprint',
      title: 'Depot Sprint',
      subtitle: 'Beat the train across US-89',
      pickup,
      dropoff: WEST_SIDE_TURNOUT,
      basePay: 160,
      maxBonus: 140,
      bonusTimeSec: 32,
      beaconHex: 0x38bdf8,
      beaconCss: '#38bdf8',
    };
  }

  public onStart(offer: JobOffer): void {
    this.offer = offer;
    this.beatMissed = false;
    this.crossedTracks = false;
    this.lastCountdown = offer.bonusTimeSec ?? 32;
  }

  public update(ctx: JobUpdateContext): void {
    this.lastCountdown = ctx.railSprintCountdown;
    if (!this.crossedTracks && ctx.playerX < ctx.railCrossingX - 8) {
      this.crossedTracks = true;
    }
    if (!this.crossedTracks && ctx.railGateDown) {
      this.beatMissed = true;
    }
  }

  public onBump(): void {
    // Depot Sprint only cares about beating the crossing gate
  }

  public getMetricHud(): JobMetricHud {
    if (this.crossedTracks && !this.beatMissed) {
      return {
        label: 'BEAT THE TRAIN!',
        value: 'TRACKS CLEARED • +$140',
        progress: 1,
        tone: 'good',
        projectedBonus: 140,
      };
    }
    if (this.beatMissed) {
      return {
        label: 'GATE DROPPED',
        value: 'WAIT FOR TRAIN • BASE PAY',
        progress: 0,
        tone: 'bad',
        projectedBonus: 0,
      };
    }
    const cd = Math.max(0, this.lastCountdown);
    return {
      label: 'GATE DROPS IN',
      value: `${cd.toFixed(1)}s`,
      progress: Math.min(1, cd / 32),
      tone: cd > 8 ? 'good' : 'warn',
      projectedBonus: 140,
    };
  }

  public complete(): JobCompletionResult {
    const basePay = this.offer?.basePay ?? 160;
    const bonusPay = this.beatMissed ? 0 : 140;
    return {
      kind: 'depot_sprint',
      title: this.offer?.title ?? 'Depot Sprint',
      basePay,
      bonusPay,
      totalPay: basePay + bonusPay,
      bonusLabel: bonusPay > 0 ? `+$${bonusPay} Beat the Train!` : 'Gate Beat You',
    };
  }
}
