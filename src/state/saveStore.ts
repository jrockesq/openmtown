import { PlayerVehicleStyle, TraversalMode } from '../types';

export const SAVE_STORAGE_KEY = 'open_mtown_save_v1';

export interface PaintSwatch {
  name: string;
  hex: string;
}

export const PAINT_SWATCHES: PaintSwatch[] = [
  { name: 'Crimson', hex: '#dc2f3f' },
  { name: 'Bear Lake Blue', hex: '#2b7de9' },
  { name: 'Pine Sage', hex: '#3b8c66' },
  { name: 'Sunburst Gold', hex: '#e6a817' },
  { name: 'Burnt Copper', hex: '#d96b27' },
  { name: 'Midnight Ink', hex: '#1e2430' },
  { name: 'Glacier White', hex: '#e8edf2' },
  { name: 'Plum Berry', hex: '#8b3a8f' },
];

export interface OpenMtownSave {
  cash: number;
  completedJobs: number;
  unlockedCars: PlayerVehicleStyle[];
  selectedCar: PlayerVehicleStyle;
  paintColor: string;
  trafficEnabled: boolean;
  policeEnabled: boolean;
  traversalMode: TraversalMode;
}

const VALID_STYLES: readonly PlayerVehicleStyle[] = [
  'coupe',
  'sedan',
  'pickup',
  'suv',
  'hearse',
];

const VALID_MODES: readonly TraversalMode[] = ['bike', 'walk', 'car'];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function createDefaultSave(): OpenMtownSave {
  return {
    cash: 0,
    completedJobs: 0,
    unlockedCars: ['coupe', 'sedan'],
    selectedCar: 'coupe',
    paintColor: '#dc2f3f',
    trafficEnabled: true,
    policeEnabled: false,
    traversalMode: 'bike',
  };
}

function isTraversalMode(value: unknown): value is TraversalMode {
  return typeof value === 'string' && (VALID_MODES as readonly string[]).includes(value);
}

function isPlayerStyle(value: unknown): value is PlayerVehicleStyle {
  return typeof value === 'string' && (VALID_STYLES as readonly string[]).includes(value);
}

export function cssHexToNumber(hex: string): number {
  const clean = HEX_COLOR_RE.test(hex) ? hex.slice(1) : 'dc2f3f';
  return parseInt(clean, 16);
}

export function loadSave(): OpenMtownSave {
  const defaults = createDefaultSave();
  try {
    const raw = window.localStorage.getItem(SAVE_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<OpenMtownSave> | null;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const unlockedSet = new Set<PlayerVehicleStyle>(['coupe', 'sedan']);
    if (Array.isArray(parsed.unlockedCars)) {
      for (const item of parsed.unlockedCars) {
        if (isPlayerStyle(item)) unlockedSet.add(item);
      }
    }
    const unlockedCars = Array.from(unlockedSet);

    const selectedCar: PlayerVehicleStyle =
      isPlayerStyle(parsed.selectedCar) && unlockedSet.has(parsed.selectedCar)
        ? parsed.selectedCar
        : 'coupe';

    const paintColor =
      typeof parsed.paintColor === 'string' && HEX_COLOR_RE.test(parsed.paintColor)
        ? parsed.paintColor.toLowerCase()
        : defaults.paintColor;

    const cash =
      typeof parsed.cash === 'number' && Number.isFinite(parsed.cash)
        ? Math.max(0, Math.round(parsed.cash))
        : defaults.cash;

    const completedJobs =
      typeof parsed.completedJobs === 'number' && Number.isFinite(parsed.completedJobs)
        ? Math.max(0, Math.round(parsed.completedJobs))
        : defaults.completedJobs;

    return {
      cash,
      completedJobs,
      unlockedCars,
      selectedCar,
      paintColor,
      trafficEnabled: typeof parsed.trafficEnabled === 'boolean' ? parsed.trafficEnabled : defaults.trafficEnabled,
      policeEnabled: typeof parsed.policeEnabled === 'boolean' ? parsed.policeEnabled : defaults.policeEnabled,
      traversalMode: isTraversalMode(parsed.traversalMode) ? parsed.traversalMode : defaults.traversalMode,
    };
  } catch {
    return defaults;
  }
}

export function writeSave(save: OpenMtownSave): void {
  try {
    window.localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(save));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
