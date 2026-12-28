import type * as THREE from 'three';

export type CameraMode = 'chase' | 'overhead';

export type SurfaceType = 'asphalt' | 'shoulder' | 'grass';

export type PropKind = 'sign' | 'cone' | 'fence' | 'lamp';

export type SignKind =
  | 'STOP'
  | 'YIELD'
  | 'SPEED_25'
  | 'SPEED_35'
  | 'SPEED_45'
  | 'OPEN_RANGE'
  | 'RR_CROSSBUCK'
  | 'RR_ADVANCE';

export interface KnockableProp {
  mesh: THREE.Object3D;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseRotY: number;
  radius: number;
  kind: PropKind;
  knocked: boolean;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  bounces: number;
  settled: boolean;
}

export interface DeliveryStop {
  id: string;
  name: string;
  x: number;
  z: number;
  padRadius: number;
  headingHint?: number;
}

export interface InputState {
  throttleAmount: number; // 0..1
  brakeAmount: number; // 0..1
  steerAxis: number; // -1 = RIGHT, +1 = LEFT
  handbrake: boolean;
  sprint: boolean;
  hopPressed: boolean;
  horn: boolean;
  signalLeft: boolean;
  signalRight: boolean;
}

export const MPS_TO_MPH = 2.23694;

// --- Open M-Town Sandbox Domain Types ---

export type TraversalMode = 'bike' | 'walk' | 'car';

export interface ActivePlayerActor {
  x: number;
  z: number;
  heading: number;
  speed: number;
  getSpeedMph(): number;
  scrubSpeed(factor: number): void;
  hardStop(): void;
  applyImpulseBounce(nx: number, nz: number, pushDist: number, speedScale?: number): void;
}

export type PlayerVehicleStyle = 'coupe' | 'sedan' | 'pickup' | 'suv' | 'hearse';

export type OpenWorldPhase = 'title' | 'roaming';

export type JobKind = 'courier' | 'fragile' | 'depot_sprint';

export interface JobOfferSummary {
  id: string;
  kind: JobKind;
  title: string;
  subtitle: string;
  pickupName: string;
  dropoffName: string;
  pickupX: number;
  pickupZ: number;
  distanceMeters: number;
  basePay: number;
  maxBonus: number;
  beaconCssColor: string;
  tracked: boolean;
}

export interface ActiveJobHud {
  kind: JobKind;
  title: string;
  dropoffName: string;
  dropoffX: number;
  dropoffZ: number;
  distanceMeters: number;
  metricLabel: string;
  metricValue: string;
  metricProgress: number;
  metricTone: 'good' | 'warn' | 'bad';
  basePay: number;
  projectedBonus: number;
}

export interface GarageCarSnapshot {
  style: PlayerVehicleStyle;
  name: string;
  tagline: string;
  price: number;
  unlocked: boolean;
  equipped: boolean;
}

export interface NearbyPrompt {
  kind: 'story' | 'job';
  id: string;
  title: string;
  subtitle: string;
  badge: string;
}

export interface StoryTrackerHud {
  active: boolean;
  actNumber: number;
  missionId: string;
  title: string;
  objectiveText: string;
  progressText: string;
  targetX: number;
  targetZ: number;
  distanceMeters: number;
  recommendedMode: TraversalMode | 'any';
  metricLabel?: string;
  metricValue?: string;
  metricProgress?: number;
  metricTone?: 'good' | 'warn' | 'bad';
  masterHustler: boolean;
  nextMissionAvailable: boolean;
  tracked: boolean;
}

export interface OpenWorldHudSnapshot {
  phase: OpenWorldPhase;
  traversalMode: TraversalMode;
  activeRideLabel: string;
  cameraMode: CameraMode;
  muted: boolean;
  cash: number;
  completedJobs: number;
  reputation: number;
  tokensCollected: number;
  tokensTotal: number;
  masterHustler: boolean;
  trafficEnabled: boolean;
  policeEnabled: boolean;
  selectedCar: PlayerVehicleStyle;
  selectedCarName: string;
  paintColor: string;
  garageCars: GarageCarSnapshot[];
  speedMph: number;
  speedLimitMph: number;
  speeding: boolean;
  gear: 'P' | 'D' | 'R';
  zoneLabel: string;
  surface: SurfaceType;
  signalLeft: boolean;
  signalRight: boolean;
  signalBlinkOn: boolean;
  warrantActive: boolean;
  warrantProgress: number;
  pendingFine: number;
  pendingReason: string;
  activeJob: ActiveJobHud | null;
  availableJobs: JobOfferSummary[];
  storyTracker: StoryTrackerHud;
  nearbyPrompt: NearbyPrompt | null;
  dialogueOpen: boolean;
  storyBeaconPos: { x: number; z: number; color: string } | null;
  uncollectedTokens: { x: number; z: number }[];
  toastText: string;
  toastTone: 'info' | 'good' | 'warn' | 'bad';
  toastVisible: boolean;
  playerX: number;
  playerZ: number;
  playerHeading: number;
  chasingCops: { x: number; z: number }[];
  gamepadConnected: boolean;
}
