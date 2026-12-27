export interface MapBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface MapRoad {
  id: string;
  name: string;
  highway: string;
  points: [number, number][];
  width: number;
  lanes: number;
  speedLimit: number;
  surface: 'asphalt' | 'gravel';
}

export interface MapIntersection {
  id: string;
  x: number;
  z: number;
  type: 'stop' | 'light' | 'roundabout' | 'rail';
  name?: string;
  angle?: number;
  radius?: number;
}

export interface MapRailroad {
  id: string;
  name: string;
  points: [number, number][];
}

export type MapBuildingType =
  | 'downtown'
  | 'commercial'
  | 'civic'
  | 'residential'
  | 'barn'
  | 'garage'
  | 'house'
  | 'school'
  | 'depot';

export interface MapBuilding {
  x: number;
  z: number;
  w: number;
  d: number;
  rot: number;
  h: number;
  type: MapBuildingType;
  name?: string;
}

export interface MapLandmark {
  id: string;
  name: string;
  x: number;
  z: number;
  padRadius: number;
  roadAngle?: number;
  district: 'town' | 'highway' | 'canyon' | 'rail';
}

export interface CityMapMeta {
  name: string;
  originLat: number;
  originLon: number;
  source: 'overpass' | 'fallback';
  bounds: MapBounds;
  spawn: { x: number; z: number; heading: number };
  roundabout: { x: number; z: number; innerR: number; outerR: number };
  signal: { x: number; z: number; angle: number };
  railCrossing: { x: number; z: number; railAngle: number; roadAngle: number };
  crosswalk: { x: number; z: number; roadAngle: number };
}

export interface CityMapData {
  meta: CityMapMeta;
  roads: MapRoad[];
  intersections: MapIntersection[];
  railroads: MapRailroad[];
  buildings: MapBuilding[];
  landmarks: MapLandmark[];
}
