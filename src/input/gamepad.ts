export interface GamepadPollResult {
  connected: boolean;
  steerAxis: number; // -1 = RIGHT, +1 = LEFT
  throttleAmount: number; // 0..1
  brakeAmount: number; // 0..1
  handbrake: boolean;
  horn: boolean;
  toggleLeftSignal: boolean;
  toggleRightSignal: boolean;
  toggleCamera: boolean;
  resetShift: boolean;
  dismissCitation: boolean;
}

interface HapticActuator {
  playEffect?(
    type: string,
    params: {
      startDelay?: number;
      duration: number;
      weakMagnitude: number;
      strongMagnitude: number;
    },
  ): Promise<unknown>;
}

const DEADZONE = 0.14;

function applyDeadzone(val: number): number {
  const abs = Math.abs(val);
  if (abs <= DEADZONE) return 0;
  const norm = (abs - DEADZONE) / (1 - DEADZONE);
  // Subtle quadratic curve for smooth highway corrections & responsive full lock
  return Math.sign(val) * (norm * 0.72 + norm * norm * 0.28);
}

/**
 * Zero-dependency HTML5 Gamepad API poller (Xbox, PlayStation, Switch Pro, generic USB/BT).
 */
export class GamepadManager {
  public connected = false;
  private activeIndex: number | null = null;
  private prevButtons: boolean[] = [];
  private lastRumbleAt = 0;

  constructor() {
    window.addEventListener('gamepadconnected', this.handleConnect);
    window.addEventListener('gamepaddisconnected', this.handleDisconnect);
  }

  private readonly handleConnect = (e: GamepadEvent): void => {
    this.activeIndex = e.gamepad.index;
    this.connected = true;
    this.prevButtons = [];
  };

  private readonly handleDisconnect = (e: GamepadEvent): void => {
    if (this.activeIndex === e.gamepad.index) {
      this.activeIndex = null;
      this.connected = false;
      this.prevButtons = [];
    }
  };

  private getGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    const pads = navigator.getGamepads();
    if (this.activeIndex !== null && pads[this.activeIndex]?.connected) {
      return pads[this.activeIndex];
    }
    for (let i = 0; i < pads.length; i++) {
      if (pads[i]?.connected) {
        this.activeIndex = i;
        this.connected = true;
        return pads[i];
      }
    }
    this.connected = false;
    this.activeIndex = null;
    return null;
  }

  public poll(): GamepadPollResult {
    const gp = this.getGamepad();
    if (!gp) {
      return {
        connected: false,
        steerAxis: 0,
        throttleAmount: 0,
        brakeAmount: 0,
        handbrake: false,
        horn: false,
        toggleLeftSignal: false,
        toggleRightSignal: false,
        toggleCamera: false,
        resetShift: false,
        dismissCitation: false,
      };
    }

    const pressed = (idx: number): boolean => Boolean(gp.buttons[idx]?.pressed);
    const justPressed = (idx: number): boolean => pressed(idx) && !this.prevButtons[idx];

    // Left stick X: raw -1 is left, +1 is right -> invert to match car steerAxis (+1 = LEFT, -1 = RIGHT)
    let steerAxis = -applyDeadzone(gp.axes[0] ?? 0);
    if (Math.abs(steerAxis) < 0.01) {
      if (pressed(14)) steerAxis = 1; // D-pad Left
      else if (pressed(15)) steerAxis = -1; // D-pad Right
    }

    const throttleAmount = Math.max(0, Math.min(1, gp.buttons[7]?.value ?? 0)); // RT / R2
    const brakeAmount = Math.max(0, Math.min(1, gp.buttons[6]?.value ?? 0)); // LT / L2

    const result: GamepadPollResult = {
      connected: true,
      steerAxis,
      throttleAmount,
      brakeAmount,
      handbrake: pressed(0), // A / Cross
      horn: pressed(2) || pressed(10), // X / Square or L3 click
      toggleLeftSignal: justPressed(4), // LB / L1
      toggleRightSignal: justPressed(5), // RB / R1
      toggleCamera: justPressed(3), // Y / Triangle
      resetShift: justPressed(9), // Start / Menu
      dismissCitation: justPressed(1), // B / Circle
    };

    this.prevButtons = gp.buttons.map((b) => Boolean(b?.pressed));
    return result;
  }

  public rumble(strong: number, weak: number, durationMs: number, minGapMs = 70): void {
    const now = performance.now();
    if (now - this.lastRumbleAt < minGapMs) return;
    const gp = this.getGamepad();
    if (!gp) return;
    const actuator = (gp as unknown as { vibrationActuator?: HapticActuator }).vibrationActuator;
    if (!actuator?.playEffect) return;
    this.lastRumbleAt = now;
    try {
      actuator
        .playEffect('dual-rumble', {
          startDelay: 0,
          duration: durationMs,
          strongMagnitude: Math.max(0, Math.min(1, strong)),
          weakMagnitude: Math.max(0, Math.min(1, weak)),
        })
        .catch(() => {});
    } catch {
      // Ignore browsers that block or omit haptics
    }
  }

  public dispose(): void {
    window.removeEventListener('gamepadconnected', this.handleConnect);
    window.removeEventListener('gamepaddisconnected', this.handleDisconnect);
  }
}
