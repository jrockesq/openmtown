import { DeliveryStop } from '../../types';
import {
  JobCompletionResult,
  JobHandler,
  JobMetricHud,
  JobOffer,
  JobUpdateContext,
} from './jobTypes';

let courierSeq = 1;

export class CourierJobHandler implements JobHandler {
  public readonly kind = 'courier' as const;
  private offer: JobOffer | null = null;
  private timeLeft = 0;
  private totalTime = 30;

  public createOffer(stops: DeliveryStop[], excludePickupIds: Set<string>): JobOffer {
    const candidates = stops.filter((s) => !excludePickupIds.has(s.id) && s.id !== 'depot');
    const pool = candidates.length > 0 ? candidates : stops;
    const pickup = pool[Math.floor(Math.random() * pool.length)];

    const ideals = stops.filter((s) => {
      if (s.id === pickup.id) return false;
      const d = Math.hypot(s.x - pickup.x, s.z - pickup.z);
      return d >= 260 && d <= 850;
    });
    const dropPool = ideals.length > 0 ? ideals : stops.filter((s) => s.id !== pickup.id);
    const dropoff = dropPool[Math.floor(Math.random() * dropPool.length)];
    const dist = Math.hypot(dropoff.x - pickup.x, dropoff.z - pickup.z);
    const bonusTimeSec = Math.round(22 + dist / 13.5);

    return {
      id: `courier_${courierSeq++}`,
      kind: 'courier',
      title: 'Courier Run',
      subtitle: 'Beat the bonus clock',
      pickup,
      dropoff,
      basePay: 120,
      maxBonus: 120,
      bonusTimeSec,
      beaconHex: 0xffd836,
      beaconCss: '#ffd836',
    };
  }

  public onStart(offer: JobOffer): void {
    this.offer = offer;
    this.totalTime = offer.bonusTimeSec ?? 30;
    this.timeLeft = this.totalTime;
  }

  public update(ctx: JobUpdateContext): void {
    if (this.timeLeft > 0) {
      this.timeLeft = Math.max(0, this.timeLeft - ctx.dt);
    }
  }

  public onBump(): void {
    // Courier Run only cares about time
  }

  private computeBonus(): number {
    if (!this.offer || this.timeLeft <= 0) return 0;
    return Math.min(this.offer.maxBonus, Math.round(45 + this.timeLeft * 3.5));
  }

  public getMetricHud(): JobMetricHud {
    const bonus = this.computeBonus();
    const progress = this.totalTime > 0 ? Math.min(1, Math.max(0, this.timeLeft / this.totalTime)) : 0;
    return {
      label: 'BONUS TIMER',
      value: this.timeLeft > 0 ? `${this.timeLeft.toFixed(1)}s • +$${bonus}` : 'BASE PAY',
      progress,
      tone: progress > 0.35 ? 'good' : this.timeLeft > 0 ? 'warn' : 'bad',
      projectedBonus: bonus,
    };
  }

  public complete(): JobCompletionResult {
    const basePay = this.offer?.basePay ?? 120;
    const bonusPay = this.computeBonus();
    return {
      kind: 'courier',
      title: this.offer?.title ?? 'Courier Run',
      basePay,
      bonusPay,
      totalPay: basePay + bonusPay,
      bonusLabel: bonusPay > 0 ? `+$${bonusPay} Speed Bonus` : 'No Time Bonus',
    };
  }
}
