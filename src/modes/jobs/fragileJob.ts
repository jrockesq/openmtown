import { DeliveryStop } from '../../types';
import {
  JobCompletionResult,
  JobHandler,
  JobMetricHud,
  JobOffer,
  JobUpdateContext,
} from './jobTypes';

let fragileSeq = 1;

export class FragileJobHandler implements JobHandler {
  public readonly kind = 'fragile' as const;
  private offer: JobOffer | null = null;
  private bumps = 0;
  private bumpCooldown = 0;

  public createOffer(stops: DeliveryStop[], excludePickupIds: Set<string>): JobOffer {
    const candidates = stops.filter((s) => !excludePickupIds.has(s.id));
    const pool = candidates.length > 0 ? candidates : stops;
    const pickup = pool[Math.floor(Math.random() * pool.length)];

    const ideals = stops.filter((s) => {
      if (s.id === pickup.id) return false;
      const d = Math.hypot(s.x - pickup.x, s.z - pickup.z);
      return d >= 300 && d <= 900;
    });
    const dropPool = ideals.length > 0 ? ideals : stops.filter((s) => s.id !== pickup.id);
    const dropoff = dropPool[Math.floor(Math.random() * dropPool.length)];

    return {
      id: `fragile_${fragileSeq++}`,
      kind: 'fragile',
      title: 'Fragile Cargo',
      subtitle: 'Fewer bumps = bigger tip',
      pickup,
      dropoff,
      basePay: 130,
      maxBonus: 160,
      beaconHex: 0xff9f1c,
      beaconCss: '#ff9f1c',
    };
  }

  public onStart(offer: JobOffer): void {
    this.offer = offer;
    this.bumps = 0;
    this.bumpCooldown = 0.5;
  }

  public update(ctx: JobUpdateContext): void {
    this.bumpCooldown = Math.max(0, this.bumpCooldown - ctx.dt);
  }

  public onBump(): void {
    if (this.bumpCooldown <= 0) {
      this.bumps += 1;
      this.bumpCooldown = 0.9;
    }
  }

  private computeBonus(): number {
    return Math.max(0, 160 - this.bumps * 50);
  }

  public getMetricHud(): JobMetricHud {
    const bonus = this.computeBonus();
    const bumpWord = this.bumps === 1 ? 'bump' : 'bumps';
    return {
      label: 'FRAGILE CARGO',
      value: `${this.bumps} ${bumpWord} • +$${bonus}`,
      progress: bonus / 160,
      tone: this.bumps === 0 ? 'good' : this.bumps <= 2 ? 'warn' : 'bad',
      projectedBonus: bonus,
    };
  }

  public complete(): JobCompletionResult {
    const basePay = this.offer?.basePay ?? 130;
    const bonusPay = this.computeBonus();
    const bonusLabel =
      this.bumps === 0
        ? `+$${bonusPay} Pristine Delivery!`
        : bonusPay > 0
          ? `+$${bonusPay} (${this.bumps} ${this.bumps === 1 ? 'bump' : 'bumps'})`
          : `Cargo Bumped (${this.bumps}×)`;
    return {
      kind: 'fragile',
      title: this.offer?.title ?? 'Fragile Cargo',
      basePay,
      bonusPay,
      totalPay: basePay + bonusPay,
      bonusLabel,
    };
  }
}
