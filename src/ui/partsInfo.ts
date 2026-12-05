/**
 * What each clickable part is, what it does and how it works, plus live
 * readings from the simulation. Plain data + small formatting helpers.
 */
import {
  type ForwardGear,
  FINAL_DRIVE_RATIO,
  LAYOUT,
  RING_PER_OUTPUT,
  gearLabel,
  gearRatio,
  outputPerInput,
  pairOf,
  pairSpeeds,
} from '../gears/transaxle';
import type { TransaxleSim } from '../gears/transaxleSim';

export interface PartInfo {
  name: string;
  /** One-line category, e.g. "Helical gear · fixed to the input shaft". */
  kind: string;
  /** What it is for. */
  role: string;
  /** How it works. */
  how: string;
  /** Live readings. */
  details: (sim: TransaxleSim) => [string, string][];
}

const rpm = (n: number) => `${Math.round(Math.abs(n)).toLocaleString('en-US')} rpm`;
const turning = (n: number) => (Math.abs(n) < 1 ? 'stopped' : rpm(n));

function gearInfo(gear: ForwardGear, on: 'drive' | 'driven'): PartInfo {
  const p = pairOf(gear);
  const label = gearLabel(gear);
  const spec = on === 'drive' ? p.drive : p.driven;
  const mate = on === 'drive' ? p.driven : p.drive;
  const shaft = on === 'drive' ? 'input' : 'output';
  const isLoose = p.loose === (on === 'drive' ? 'input' : 'output');
  const syncName = `${p.sync} synchronizer`;
  return {
    name: `${label} gear — ${shaft}-shaft gear`,
    kind: `Helical gear, ${spec.teeth} teeth · ${isLoose ? 'free-running on a needle bearing' : `fixed to the ${shaft} shaft`}`,
    role: isLoose
      ? `Half of the ${label}-gear pair. It is always in mesh with its partner, but it only carries power when the ${syncName} locks it to the ${shaft} shaft — which is what selecting ${label} does.`
      : `Half of the ${label}-gear pair. It is part of the ${shaft} shaft and always turns with it, driving (or being driven by) its partner on the other shaft all the time.`,
    how: isLoose
      ? `All six gear pairs are in mesh all the time ("constant mesh"). This gear spins freely on its bearing, turned by its partner, so in any other gear it just free-wheels. Move the lever to ${label} and the shift fork pushes the ${syncName} sleeve toward it: the brass blocker ring rubs on the gear's cone until gear and shaft turn at the same speed, then the sleeve slides over the gear's dog teeth and locks it to the shaft.`
      : `Because it is fixed, its partner on the other shaft turns whenever this shaft turns. The ratio of the pair is set by the tooth counts: ${p.driven.teeth} ÷ ${p.drive.teeth} = ${(p.driven.teeth / p.drive.teeth).toFixed(2)} : 1. The teeth are helical (slanted) so several teeth share the load and the gears run quietly.`,
    details: (sim) => {
      const sp = pairSpeeds(p, sim.inputRpm, sim.outputRpm);
      const locked = sim.engaged === gear;
      return [
        ['Teeth', `${spec.teeth} (mates with ${mate.teeth})`],
        ['Pair ratio', `${(p.driven.teeth / p.drive.teeth).toFixed(2)} : 1`],
        ['Speed now', turning(on === 'drive' ? sp.drive : sp.driven)],
        ['State', isLoose ? (locked ? `Locked by the ${p.sync} collar — carrying the power` : 'Free-wheeling — turning but carrying no power') : locked ? 'Carrying the power' : 'Turning with its shaft'],
      ];
    },
  };
}

function syncInfo(id: '1-2' | '3-4' | '5-6'): PartInfo {
  const s = LAYOUT.syncs.find((x) => x.id === id)!;
  return {
    name: `${id} synchronizer (hub and sliding collar)`,
    kind: `Gear selector on the ${s.shaft} shaft · between ${gearLabel(s.minus)} and ${gearLabel(s.plus)}`,
    role: `Locks either the ${gearLabel(s.minus)} or the ${gearLabel(s.plus)} gear to the ${s.shaft} shaft — or neither (neutral). Only one collar in the gearbox may be engaged at a time.`,
    how: `The hub is splined to the shaft. The collar (sleeve) slides on the hub's outer splines and is moved by a shift fork in its groove. Shifting pushes the collar toward a gear: first it presses the brass blocker ring onto the gear's cone, and the friction brings the gear and shaft to the same speed (that is the "synchro"). The blocker's teeth stop the collar until the speeds match, then the collar slides over the gear's dog teeth and the gear is locked to the shaft. This is why modern cars shift without double-declutching.`,
    details: (sim) => {
      const v = sim.sleeves[id];
      const pos = v <= -0.9 ? `Engaged with ${gearLabel(s.minus)}` : v >= 0.9 ? `Engaged with ${gearLabel(s.plus)}` : Math.abs(v) < 0.05 ? 'Neutral (centred)' : 'Moving';
      return [
        ['Collar position', pos],
        ['Turns at', turning(s.shaft === 'input' ? sim.inputRpm : sim.outputRpm)],
        ['Phase', sim.shifting ? sim.phase : 'idle'],
      ];
    },
  };
}

const blockerInfo = (id: '1-2' | '3-4' | '5-6'): PartInfo => ({
  name: `${id} blocker (synchronizer) rings`,
  kind: 'Brass friction cones · part of the synchronizer',
  role: 'Match the speed of the gear to the speed of the shaft before the collar is allowed to lock them together.',
  how: 'Each ring has an inner cone that sits on a matching cone on the gear. When the collar pushes the ring, cone friction speeds the gear up or slows it down. Angled "blocker" teeth on the ring keep the collar out until the speeds are equal — if you push the lever too hard before that, you feel the synchro working. Worn rings are why old gearboxes crunch.',
  details: (sim) => [['Phase', sim.phase === 'sync' ? 'Working — matching speeds now' : 'Idle']],
});

const dogInfo = (gear: ForwardGear): PartInfo => ({
  name: `${gearLabel(gear)} gear dog teeth`,
  kind: 'Engagement teeth on the side of the gear',
  role: `The short straight teeth the synchronizer collar slides over to lock the ${gearLabel(gear)} gear to its shaft.`,
  how: 'They have pointed (chamfered) ends so the collar’s internal splines find their way in. Once the collar covers them, the gear can no longer turn relative to the shaft.',
  details: (sim) => [['Engaged', sim.engaged === gear ? 'Yes' : 'No']],
});

const forkInfo = (id: string, what: string): PartInfo => ({
  name: `Shift fork and rail (${id})`,
  kind: 'Selector mechanism · does not rotate',
  role: `Moves the ${what} along the shaft when you move the gear lever.`,
  how: 'The fork’s pads sit in the groove of the spinning collar (or idler hub), so the fork itself stays still while the part turns. The rail slides in the case; the gear lever moves it through cables (in front-wheel-drive cars) or a linkage. Detents and an interlock make sure only one rail can move out of neutral at a time.',
  details: (sim) => [['Lever position', gearLabel(sim.selected)]],
});

const STATIC: Record<string, PartInfo> = {
  'input-shaft': {
    name: 'Input shaft',
    kind: 'Shaft · from the clutch into the gearbox',
    role: 'Brings the engine’s rotation into the gearbox. It carries the 1st, 2nd and reverse drive gears (cut into the shaft) and the free-running 3rd–6th drive gears with their synchronizers.',
    how: 'Its splined front end runs through the clutch disc. With the clutch engaged it turns at engine speed; with the clutch pressed it is free, which lets the synchronizers change its speed during a shift.',
    details: (sim) => [
      ['Speed', turning(sim.inputRpm)],
      ['Engine', turning(sim.engineRpm)],
      ['Clutch', sim.clutch >= 1 ? 'Engaged — same speed as the engine' : sim.clutch <= 0 ? 'Disengaged — shaft is free' : 'Slipping'],
    ],
  },
  'output-shaft': {
    name: 'Output shaft',
    kind: 'Shaft · from the gears to the final drive',
    role: 'Collects the power from whichever gear is selected and sends it to the differential through the final-drive pinion at its end.',
    how: 'It carries the free-running 1st and 2nd driven gears (with the 1-2 synchronizer), the fixed 3rd–6th driven gears and the reverse gear. In a front-wheel-drive transaxle it sits parallel to the input shaft, so every gear pair works across the same 75 mm gap.',
    details: (sim) => [
      ['Speed', turning(sim.outputRpm)],
      ['Gear', gearLabel(sim.engaged)],
      ['Gear ratio', sim.engaged === 'N' ? '—' : `${gearRatio(sim.engaged).toFixed(2)} : 1`],
    ],
  },
  'rev-drive': {
    name: 'Reverse gear — input shaft',
    kind: `Straight-cut (spur) gear, ${LAYOUT.reverse.drive.teeth} teeth · fixed to the input shaft`,
    role: 'Drives the reverse idler when reverse is selected.',
    how: 'It is too small to reach the output shaft’s reverse gear directly — on purpose. Only when the idler slides in between them do they connect. Reverse gears are usually straight-cut, which is why reversing makes that typical whine.',
    details: (sim) => [['Speed', turning(sim.inputRpm)]],
  },
  'rev-idler': {
    name: 'Reverse idler gear',
    kind: `Sliding straight-cut gear, ${LAYOUT.reverse.idler.teeth} teeth · on its own short shaft`,
    role: 'Makes the car go backwards by adding a third gear between the shafts.',
    how: 'Two meshing gears turn in opposite directions. In the forward gears there is one mesh between the shafts; in reverse the idler adds a second one, so the output shaft turns the other way. Its own tooth count does not change the ratio. This classic sliding idler has no synchronizer, so the car must be stopped before you select reverse (the simulation brakes to a stop first). Many newer gearboxes use a synchronized reverse instead.',
    details: (sim) => [
      ['Position', sim.reverseSlide >= 1 ? 'In mesh' : sim.reverseSlide <= 0 ? 'Slid out of mesh' : 'Sliding'],
      ['Reverse ratio', `${gearRatio('R').toFixed(2)} : 1`],
    ],
  },
  'rev-driven': {
    name: 'Reverse gear — output shaft',
    kind: `Straight-cut (spur) gear, ${LAYOUT.reverse.driven.teeth} teeth · fixed to the output shaft`,
    role: 'Receives the drive from the idler in reverse.',
    how: `Ratio in reverse = ${LAYOUT.reverse.driven.teeth} ÷ ${LAYOUT.reverse.drive.teeth} = ${gearRatio('R').toFixed(2)} : 1 — about as low as 1st gear, so the car reverses slowly with plenty of torque.`,
    details: (sim) => [['Speed', turning(sim.outputRpm)]],
  },
  'fd-pinion': {
    name: 'Final drive pinion',
    kind: `Helical gear, ${LAYOUT.finalDrive.pinion.teeth} teeth · on the output shaft`,
    role: 'Turns the differential’s ring gear — the second, fixed reduction that every gear goes through.',
    how: `Ratio ${LAYOUT.finalDrive.ring.teeth} ÷ ${LAYOUT.finalDrive.pinion.teeth} = ${FINAL_DRIVE_RATIO.toFixed(2)} : 1. Overall ratio = gear ratio × final drive, e.g. 1st: ${gearRatio(1).toFixed(2)} × ${FINAL_DRIVE_RATIO.toFixed(2)} = ${(gearRatio(1) * FINAL_DRIVE_RATIO).toFixed(1)} : 1. Its teeth are larger (3 mm module) because the torque here is several times the engine’s.`,
    details: (sim) => [['Speed', turning(sim.outputRpm)], ['Final drive', `${FINAL_DRIVE_RATIO.toFixed(2)} : 1`]],
  },
  'ring-gear': {
    name: 'Ring gear (crown wheel)',
    kind: `Helical gear, ${LAYOUT.finalDrive.ring.teeth} teeth · bolted to the differential case`,
    role: 'Carries the differential case round, delivering the drive to both wheels.',
    how: 'In a transverse (front-wheel-drive) transaxle the engine and wheels are parallel, so a simple helical gear works here; rear-wheel-drive cars need a bevel (hypoid) ring gear to turn the drive through 90°.',
    details: (sim) => [['Speed', turning(sim.ringRpm)], ['Road speed', `${Math.abs(sim.speedKmh).toFixed(0)} km/h`]],
  },
  'diff-case': {
    name: 'Differential case (carrier)',
    kind: 'Housing of the differential · turns with the ring gear',
    role: 'Holds the cross pin and the bevel gears that split the drive between the left and right wheels.',
    how: 'Driving straight, the whole case and both wheels turn together as one block. In a corner the outer wheel must turn faster than the inner one; the spider gears inside then rotate on their pin, letting one side gear speed up exactly as much as the other slows down. Use the "Cornering" control to watch it.',
    details: (sim) => [['Case speed', turning(sim.ringRpm)], ['Cornering', sim.cornering === 0 ? 'Straight ahead' : sim.cornering > 0 ? 'Turning left (right wheel outside)' : 'Turning right (left wheel outside)']],
  },
  'spider-gears': {
    name: 'Spider (pinion) gears and cross pin',
    kind: 'Two small bevel gears on a pin through the case',
    role: 'Let the two wheels turn at different speeds while sharing the torque equally.',
    how: 'The pin pushes the spiders round with the case. Going straight they do not spin on the pin. In a turn they roll around the side gears: one side gains exactly the speed the other loses, so the average of the wheel speeds always equals the case speed.',
    details: (sim) => [['Spinning on the pin', sim.cornering === 0 ? 'No (driving straight)' : 'Yes']],
  },
  'side-gears': {
    name: 'Side gears',
    kind: 'Two bevel gears splined to the driveshafts',
    role: 'Pass the drive from the spider gears to the left and right driveshafts.',
    how: 'Each side gear meshes with both spiders. Because the spiders can turn, the side gears are not locked to each other — that is what allows different wheel speeds in corners (and why one wheel can spin on ice with an open differential).',
    details: (sim) => [['Left wheel', turning(sim.wheelRpm.left)], ['Right wheel', turning(sim.wheelRpm.right)]],
  },
  'axle-left': {
    name: 'Left driveshaft',
    kind: 'Shaft with constant-velocity (CV) joints',
    role: 'Takes the drive from the differential to the left front wheel.',
    how: 'CV joints at both ends let the wheel steer and move up and down with the suspension while still turning at an even speed. In many transaxles the two driveshafts have different lengths because the differential is off-centre.',
    details: (sim) => [['Speed', turning(sim.wheelRpm.left)]],
  },
  'axle-right': {
    name: 'Right driveshaft',
    kind: 'Shaft with constant-velocity (CV) joints',
    role: 'Takes the drive from the differential to the right front wheel.',
    how: 'It is the longer of the two here, because it runs past the gearbox to the far side. Some cars add an intermediate shaft and bearing to make both sides equal and reduce torque steer.',
    details: (sim) => [['Speed', turning(sim.wheelRpm.right)]],
  },
  flywheel: {
    name: 'Flywheel and crankshaft flange',
    kind: 'Bolted to the engine crankshaft · always turns with the engine',
    role: 'Smooths the engine’s power pulses and forms the friction face the clutch disc is clamped against. Its toothed rim is driven by the starter motor.',
    how: 'Its mass stores energy between combustion strokes. Many modern cars use a dual-mass flywheel with springs inside to damp vibration further.',
    details: (sim) => [['Speed', turning(sim.engineRpm)]],
  },
  'clutch-disc': {
    name: 'Clutch disc (friction plate)',
    kind: 'Splined to the input shaft',
    role: 'Connects the engine to the gearbox when clamped, and disconnects it when you press the clutch pedal.',
    how: 'Friction facings on both sides are squeezed between the flywheel and the pressure plate. The small coil springs around the hub soften the take-up and absorb vibration. While it slips, it lets the car pull away smoothly from a standstill.',
    details: (sim) => [
      ['State', sim.clutch >= 1 ? 'Clamped (pedal up)' : sim.clutch <= 0 ? 'Released (pedal down)' : 'Slipping'],
      ['Speed', turning(sim.inputRpm)],
    ],
  },
  'pressure-plate': {
    name: 'Pressure plate and diaphragm spring',
    kind: 'Bolted to the flywheel · turns with the engine',
    role: 'Clamps the clutch disc against the flywheel.',
    how: 'The diaphragm spring (the ring of fingers) pushes the plate onto the disc. Pressing the pedal pushes the release bearing onto the fingers’ tips; the spring flips over like an oil-can lid and pulls the plate back, freeing the disc.',
    details: (sim) => [['Clamping', sim.clutch >= 1 ? 'Full' : sim.clutch <= 0 ? 'None' : 'Partial']],
  },
  'release-bearing': {
    name: 'Release (throw-out) bearing',
    kind: 'Slides on a guide tube · moved by the clutch pedal',
    role: 'Pushes the diaphragm spring fingers when you press the clutch pedal.',
    how: 'It is a bearing because the fingers spin with the engine while the actuator (hydraulic slave cylinder or fork) does not.',
    details: (sim) => [['Pedal', sim.clutch >= 1 ? 'Up' : sim.clutch <= 0 ? 'Down' : 'Moving']],
  },
  bearings: {
    name: 'Shaft bearings',
    kind: 'Ball / roller bearings in the case walls',
    role: 'Hold the shafts in line and take the loads from the gears.',
    how: 'Helical gears push sideways along the shaft as well as apart, so these bearings carry axial (thrust) loads too — that is the price of the quieter helical teeth.',
    details: () => [],
  },
  housing: {
    name: 'Transaxle housing (cut away)',
    kind: 'Cast aluminium case with bellhousing',
    role: 'Holds every shaft in exact alignment, contains the gear oil and bolts the gearbox to the engine.',
    how: 'A front-wheel-drive car combines gearbox and differential in one case — a "transaxle" — mounted across the car next to the engine. The front and top have been cut away here so you can see inside.',
    details: () => [],
  },
};

export function partInfo(id: string): PartInfo | null {
  const m = /^g([1-6])-(drive|driven)$/.exec(id);
  if (m) return gearInfo(Number(m[1]) as ForwardGear, m[2] as 'drive' | 'driven');
  const s = /^sync-(1-2|3-4|5-6)$/.exec(id);
  if (s) return syncInfo(s[1] as '1-2');
  const b = /^blocker-(1-2|3-4|5-6)$/.exec(id);
  if (b) return blockerInfo(b[1] as '1-2');
  const d = /^dog-([1-6])$/.exec(id);
  if (d) return dogInfo(Number(d[1]) as ForwardGear);
  const f = /^fork-(1-2|3-4|5-6|R)$/.exec(id);
  if (f) return forkInfo(f[1], f[1] === 'R' ? 'reverse idler' : `${f[1]} synchronizer collar`);
  return STATIC[id] ?? null;
}

/** Overall drivetrain figures for the readout. */
export function overall(sim: TransaxleSim) {
  const g = sim.engaged;
  const ratio = g === 'N' ? 0 : gearRatio(g);
  return {
    ratio,
    overallRatio: ratio * FINAL_DRIVE_RATIO,
    direction: g === 'N' ? 0 : Math.sign(outputPerInput(g) * RING_PER_OUTPUT),
  };
}
