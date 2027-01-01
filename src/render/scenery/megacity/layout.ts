/**
 * Hangs the set pieces on the track: on the author's props where the track has them, and on the
 * track's own data (tunnel flags, the start line, gaps) where it does not.
 */
import { SURF_GAP, type SweeperRuntime } from '@/core/track';
import { arcadeAlley, arcadeCore, arcadeSign } from './arcade';
import { turned, type Basis } from './batch';
import { roadBasis, type City } from './city';
import { hologramBillboard, jumpArch, rooftopTower, spiralTower } from './heights';
import { crossStreet, finishArch, grandstand, placeOnRoad, signalGantry, type Place } from './street';
import { tunnelBuilding, tunnelPortal, tunnelRuns } from './tunnel';

function num(value: number | string | boolean | undefined, fallback: number): number {
  return typeof value === 'number' ? value : fallback;
}

function startLine(city: City, ribbon: number, s: number): void {
  const { track } = city;
  finishArch(city, placeOnRoad(track, ribbon, s));
  // stands before and after the line on both sides, wherever the road is straight enough for them
  for (const offset of [-30, 32]) {
    const f = roadBasis(track, ribbon, s + offset);
    if (Math.abs(f.curvature) > 0.004) continue;
    const place: Place = { b: f.b, left: f.left, right: f.right };
    grandstand(city, place, -1, 40);
    grandstand(city, place, 1, 40);
  }
}

export function placeSetPieces(city: City): void {
  const { track } = city;
  const kinds = new Set(track.props.map((p) => p.kind));

  for (const [ribbon, s0, s1] of tunnelRuns(track)) {
    tunnelBuilding(city, ribbon, s0, s1);
    const entry = placeOnRoad(track, ribbon, s0);
    tunnelPortal(city, entry);
    // the far mouth is the same frame turned round, so its left is the road's right
    const exit = placeOnRoad(track, ribbon, s1);
    tunnelPortal(city, { b: turned(exit.b, Math.PI), left: exit.right, right: exit.left });
  }

  let arcadeRibbon = -1;
  for (const prop of track.props) {
    const onRoad = prop.ribbon >= 0;
    const place = onRoad ? placeOnRoad(track, prop.ribbon, prop.s) : null;
    const own: Basis = {
      o: [prop.pos.x, prop.pos.y, prop.pos.z],
      r: [prop.right.x, prop.right.y, prop.right.z],
      u: [prop.up.x, prop.up.y, prop.up.z],
      f: [prop.fwd.x, prop.fwd.y, prop.fwd.z],
    };
    switch (prop.kind) {
      case 'hologramGantry':
        if (place) startLine(city, prop.ribbon, prop.s);
        break;
      case 'spiralTower':
        spiralTower(city, own.o, num(prop.params.radius, 18), num(prop.params.height, 70));
        break;
      case 'rooftopTower':
        rooftopTower(
          city,
          own.o,
          num(prop.params.length, 40),
          num(prop.params.width, 40),
          prop.params.side === 'landing' ? 'landing' : 'takeoff',
        );
        break;
      case 'jumpArch':
        if (place) jumpArch(city, place);
        break;
      case 'trafficLights':
        if (place) signalGantry(city, place, crossTraffic(city, prop.ribbon, prop.s));
        break;
      case 'crossStreet':
        if (place) crossStreet(city, place, num(prop.params.lanes, 3), num(prop.params.laneSpacing, 6));
        break;
      case 'arcadeSign':
        if (place) {
          arcadeSign(city, place);
          arcadeRibbon = prop.ribbon;
        }
        break;
      case 'hologramBillboard':
        hologramBillboard(city, own, 17 * prop.scale, 8.5 * prop.scale);
        break;
      default:
        break;
    }
  }

  if (arcadeRibbon > 0) {
    arcadeAlley(city, arcadeRibbon);
    // the block stands inside the alley's tightest bend
    const rb = track.ribbons[arcadeRibbon]!;
    let tightest = 0;
    for (let i = 1; i < rb.n; i++)
      if (Math.abs(rb.curvature[i]!) > Math.abs(rb.curvature[tightest]!)) tightest = i;
    const tag = track.tags.get('arcadeMid');
    arcadeCore(city, arcadeRibbon, tag && tag.ribbon === arcadeRibbon ? tag.s : tightest * rb.step);
  }

  // tracks without props (the placeholder oval, the renderer's test loop) still get a start line
  // and an arch at every jump
  if (!kinds.has('hologramGantry')) startLine(city, 0, track.startS);
  if (!kinds.has('jumpArch')) {
    const rb = track.main;
    for (let i = 1; i < rb.n; i++) {
      if (
        (rb.surface[i]! & SURF_GAP) !== 0 &&
        (rb.surface[i - 1]! & SURF_GAP) === 0 &&
        rb.up[i * 3 + 1]! > 0.85
      )
        jumpArch(city, placeOnRoad(track, 0, (i - 2) * rb.step));
    }
  }
}

/** The cross traffic within 80 m ahead of a place, nearest first: the lamps follow its timetable. */
function crossTraffic(city: City, ribbon: number, s: number): SweeperRuntime[] {
  const { track } = city;
  const length = track.ribbons[ribbon]!.length;
  const ahead = (f: SweeperRuntime): number => (((f.s - s) % length) + length) % length;
  const list = track.features.filter(
    (f): f is SweeperRuntime =>
      f.type === 'sweeper' && f.motion === 'cross' && f.ribbon === ribbon && ahead(f) < 80,
  );
  return list.sort((a, b) => ahead(a) - ahead(b));
}
