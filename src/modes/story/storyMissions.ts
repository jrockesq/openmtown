import { DialogueLine } from '../../ui/dialogueOverlay';
import { TraversalMode } from '../../types';

export type StoryMissionId =
  | 'paper_alibi'
  | 'range_ruckus'
  | 'signal_handoff'
  | 'rail_crossing'
  | 'depot_finale';

export interface StoryWaypoint {
  id: string;
  label: string;
  x: number;
  z: number;
  radius: number;
}

export interface StoryMissionDef {
  id: StoryMissionId;
  actNumber: number;
  title: string;
  shortTitle: string;
  summary: string;
  recommendedMode: TraversalMode | 'any';
  start: StoryWaypoint;
  waypoints: StoryWaypoint[];
  basePay: number;
  baseRep: number;
  bonusTimeSec?: number;
  maxBonus?: number;
  intro: DialogueLine[];
  midDialogue?: DialogueLine[];
  outro: DialogueLine[];
  outroAlt?: DialogueLine[];
}

export const STORY_MISSIONS: readonly StoryMissionDef[] = [
  {
    id: 'paper_alibi',
    actNumber: 1,
    title: 'The Paper Route Alibi',
    shortTitle: 'Paper Route Alibi',
    summary: '4 morning drops + sealed Depot envelope',
    recommendedMode: 'bike',
    start: { id: 'start_paper', label: '4th & Washington', x: 10.4, z: 0.5, radius: 11 },
    waypoints: [
      { id: 'drop_ew', label: 'East Washington Drop', x: 160, z: 1, radius: 10 },
      { id: 'drop_court', label: 'Bear Lake Courthouse', x: 0.7, z: -139.7, radius: 11 },
      { id: 'drop_diner', label: 'Idaho Diner Porch', x: -124.7, z: 1.2, radius: 10 },
      { id: 'drop_s4th', label: 'South 4th St Mailbox', x: 1, z: 190, radius: 10 },
      { id: 'depot_env', label: 'Depot Sealed Envelope', x: -1180, z: 68, radius: 12 },
    ],
    basePay: 220,
    baseRep: 25,
    intro: [
      {
        speaker: 'MARCUS (DISPATCH)',
        text: "Morning, kid. Grab your bike and hit four paper drops along Washington & 4th so folks see us running a normal route.",
      },
      {
        speaker: 'MARCUS (DISPATCH)',
        text: "Last stop's near the Union Pacific Depot — there's a sealed envelope waiting behind the siding.",
      },
    ],
    outro: [
      {
        speaker: 'DEPOT CLERK',
        text: "You're right on time. Nobody looked twice at a kid on a bicycle. Tell Marcus the east pasture's next.",
      },
    ],
  },
  {
    id: 'range_ruckus',
    actNumber: 2,
    title: 'Open Range Ruckus',
    shortTitle: 'Open Range Ruckus',
    summary: 'Corral 4 stray cattle on East Range',
    recommendedMode: 'bike',
    start: { id: 'start_range', label: 'Ranch Store', x: 580, z: 15.5, radius: 12 },
    waypoints: [
      { id: 'cow_1', label: 'Stray Calf #1', x: 595, z: 22, radius: 11 },
      { id: 'cow_2', label: 'Stray Steer #2', x: 660, z: -18, radius: 11 },
      { id: 'cow_3', label: 'Stray Heifer #3', x: 720, z: 28, radius: 11 },
      { id: 'cow_4', label: 'Stray Bull #4', x: 540, z: -355, radius: 11 },
    ],
    basePay: 200,
    baseRep: 30,
    bonusTimeSec: 95,
    maxBonus: 90,
    intro: [
      {
        speaker: 'RANCHER DALE',
        text: "Fence gate snapped before sunrise and four of my herd wandered toward the highway!",
      },
      {
        speaker: 'RANCHER DALE',
        text: "Bike or hoof it east — ride close or ring your bell / horn (H) to round 'em up fast!",
      },
    ],
    outro: [
      {
        speaker: 'RANCHER DALE',
        text: "Much obliged! That bell cleared the asphalt quicker than my pickup ever could.",
      },
    ],
  },
  {
    id: 'signal_handoff',
    actNumber: 3,
    title: 'The 4th & Washington Handoff',
    shortTitle: '4th & Wash Handoff',
    summary: 'Meet the contact, then deliver north',
    recommendedMode: 'walk',
    start: { id: 'start_handoff', label: 'Bear Lake Courthouse', x: 0.7, z: -139.7, radius: 11 },
    waypoints: [
      { id: 'contact_sig', label: '4th & Washington Contact', x: 10.4, z: 0.5, radius: 11 },
      { id: 'roundabout_drop', label: 'Canyon Rd Roundabout', x: 24, z: -484, radius: 14 },
    ],
    basePay: 210,
    baseRep: 20,
    maxBonus: 140,
    intro: [
      {
        speaker: 'MARCUS (DISPATCH)',
        text: "Head down to 4th & Washington — hop off on foot (F) if you want to blend in with the crosswalk crowd.",
      },
    ],
    midDialogue: [
      {
        speaker: 'MYSTERY CONTACT',
        text: "Package is sealed. Sheriff Cole's idling a block south, so how do you want to run it to the Canyon Roundabout?",
        choices: [
          {
            id: 'risky',
            label: 'Take the shortcut (High Risk)',
            tag: 'Police Heat • +$140 / 35s Bonus',
            tone: 'risky',
          },
          {
            id: 'clean',
            label: 'Keep it clean',
            tag: 'No Heat • +$70 / +35 Rep',
            tone: 'clean',
          },
        ],
      },
    ],
    outro: [
      {
        speaker: 'MARCUS (DISPATCH)',
        text: "Smooth drop at the roundabout. Clean tires, zero drama — Montpelier loves a quiet courier.",
      },
    ],
    outroAlt: [
      {
        speaker: 'SHERIFF COLE',
        text: "Nice hustle up 4th Street, kid. I'm letting you off with a warning this time — keep it under 45.",
      },
    ],
  },
  {
    id: 'rail_crossing',
    actNumber: 4,
    title: 'Beat the Freight',
    shortTitle: 'Beat the Freight',
    summary: 'Fragile run across active UP tracks',
    recommendedMode: 'car',
    start: { id: 'start_rail', label: 'Montpelier City Park', x: 243.7, z: 131.1, radius: 12 },
    waypoints: [
      { id: 'truck_load', label: 'West Hwy Truck Stop', x: -640, z: 3.5, radius: 13 },
      { id: 'west_turnout', label: 'West Side Turnout', x: -1365, z: 5.3, radius: 13 },
    ],
    basePay: 260,
    baseRep: 40,
    bonusTimeSec: 34,
    maxBonus: 180,
    intro: [
      {
        speaker: 'MARCUS (DISPATCH)',
        text: "Time for four wheels. Swing by the West Hwy Truck Stop to grab a glass crate headed west of the rails.",
      },
      {
        speaker: 'MARCUS (DISPATCH)',
        text: "Keep it smooth — bumps and grass chew your bonus. And watch that 6-car Union Pacific freight!",
      },
    ],
    outro: [
      {
        speaker: 'DEPOT CLERK',
        text: "Made it across with the crate in one piece! One last job tonight and the whole valley knows your name.",
      },
    ],
  },
  {
    id: 'depot_finale',
    actNumber: 5,
    title: 'Midnight at the Depot',
    shortTitle: 'Depot Finale',
    summary: '3-checkpoint sprint across Montpelier',
    recommendedMode: 'any',
    start: { id: 'start_finale', label: 'Idaho Diner', x: -124.7, z: 1.2, radius: 12 },
    waypoints: [
      { id: 'cp_rb', label: 'Canyon Rd Roundabout', x: 24, z: -484, radius: 14 },
      { id: 'cp_sig', label: '4th & Washington', x: 10.4, z: 0.5, radius: 12 },
      { id: 'cp_depot', label: 'Rail Depot Finish', x: -1207.9, z: 90.7, radius: 14 },
    ],
    basePay: 500,
    baseRep: 75,
    maxBonus: 250,
    intro: [
      {
        speaker: 'MARCUS (DISPATCH)',
        text: "This is it: Roundabout → 4th & Washington → Rail Depot. Bike, walk, or drive — your town, your rules.",
      },
      {
        speaker: 'MARCUS (DISPATCH)',
        text: "Make your call before you launch:",
        choices: [
          {
            id: 'all_out',
            label: 'Go all-out (Loud Run)',
            tag: 'Police Heat • +$250 Bonus',
            tone: 'risky',
          },
          {
            id: 'stealth',
            label: 'Play it smart (Clean Run)',
            tag: 'No Heat • +$120 / +40 Rep',
            tone: 'clean',
          },
        ],
      },
    ],
    outro: [
      {
        speaker: 'MARCUS (DISPATCH)',
        text: "Master Hustler unlocked! Permanent 1.5× pay on all odd jobs — and every ride in the Garage is yours.",
      },
    ],
  },
];
