/** What the track checks report and the numbers they judge by. */
export type IssueLevel = 'error' | 'warn';

export interface TrackIssue {
  level: IssueLevel;
  /** Stable short name of the check, e.g. 'fold' or 'overlap'. */
  code: string;
  message: string;
  /** Ribbon index (0 = main) and distance along it where the problem is. */
  ribbon: number;
  s: number;
}

/** The numbers every check uses. Radii and lap targets come from design §18.3. */
export const TRACK_LIMITS = {
  /** |curvature| × (half-width + shoulder) on the inside of a corner; at 1 the inner edge is a point. */
  fold: 0.85,
  lapWarn: [900, 1300],
  lapError: [600, 1800],
  /** Radius above which a corner is flat out, and below which it wants the brake. */
  flatOutRadius: 21,
  brakeRadius: 16,
  /** Anything gentler than this radius, or turning less than this, is not counted as a corner. */
  cornerRadius: 60,
  cornerMinTurnDeg: 15,
  minDriftCorners: 5,
  /** Rise over run. */
  gradeWarn: 0.25,
  gradeError: 0.5,
  bankWarnDeg: 30,
  bankErrorDeg: 45,
  /** Change of half-width per metre travelled. */
  widthRateWarn: 0.35,
  widthRateError: 0.8,
  mainHalfWidthWarn: 5,
  mainHalfWidthError: 4,
  branchHalfWidthWarn: 3.5,
  branchHalfWidthError: 2.5,
  /** Two stretches of road closer than their half-widths plus this are touching … */
  overlapMargin: 1,
  /** … unless one passes this far above the other. */
  bridgeClearance: 6,
  junctionStepWarn: 0.4,
  junctionStepError: 1,
  junctionAngleWarnDeg: 35,
  junctionAngleErrorDeg: 60,
  /** How far a branch's declared from/to may be from where it really meets the main road. */
  branchAnchor: 40,
  minItemRows: 3,
  startStraight: 60,
  firstCorner: 150,
} as const;

export type RadiusClass = 'straight' | 'flatOut' | 'drift' | 'brake';

export function radiusClass(curvature: number): RadiusClass {
  const k = Math.abs(curvature);
  if (k <= 1 / TRACK_LIMITS.cornerRadius) return 'straight';
  if (k <= 1 / TRACK_LIMITS.flatOutRadius) return 'flatOut';
  return k <= 1 / TRACK_LIMITS.brakeRadius ? 'drift' : 'brake';
}

export interface CornerStats {
  /** Where the corner is tightest. */
  s: number;
  from: number;
  to: number;
  minRadius: number;
  turnDeg: number;
  dir: 'L' | 'R';
  kind: Exclude<RadiusClass, 'straight'>;
}

export interface BranchStats {
  id: string;
  ribbon: number;
  length: number;
  linkedStart: boolean;
  linkedEnd: boolean;
  /** Length of the main road between the two places where the branch meets it. */
  mainLength: number;
  /** Metres saved against that stretch of main road; negative when the branch is the long way round. */
  saves: number;
  minRadius: number;
  narrowest: number;
}

export interface TrackStats {
  lapLength: number;
  minRadius: number;
  minRadiusS: number;
  corners: { flatOut: number; drift: number; brake: number };
  cornerList: CornerStats[];
  /** Steepest rise over run on any ribbon (0.1 = 10%). */
  steepestGrade: number;
  steepestGradeS: number;
  largestBankDeg: number;
  largestBankS: number;
  /** Narrowest and widest half-width of the main road. */
  narrowest: number;
  narrowestS: number;
  widest: number;
  itemRows: number;
  /** Metres from the start line to the first corner. */
  straightAfterStart: number;
  branches: BranchStats[];
}

export const round = (x: number, digits = 2): number => {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
};

export type Report = (level: IssueLevel, code: string, ribbon: number, s: number, message: string) => void;
