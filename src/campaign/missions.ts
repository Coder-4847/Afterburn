import type { MissionDef } from './types';

/**
 * The campaign. Coordinates are final map metres (x east, z south). Stages run in order; a stage ends when all its goals are met.
 * {action} in a text is replaced by the key bound to that action.
 */
export const CAMPAIGN: MissionDef[] = [
  {
    id: 'first-light', name: 'First Light', line: 'Two scouts over the islands at dawn', map: 'coral', time: 'dawn',
    brief: [
      'Red reconnaissance jets have crossed the island chain every morning this week. Today you meet them.',
      'The pilots are new and fly close together. Jester is on your wing: give orders with {orders}.',
      'Afterwards a second pair will come looking for the first.',
    ],
    aircraft: 'f16c', loadout: 'Dogfighter', start: { x: -4200, z: 700, alt: 1300, hdg: 85 }, lives: 3, gunners: 'rookie',
    flights: [
      { id: 'wing', team: 'blue', jets: ['f16c'], skill: 'regular', names: ['Jester'], x: -4330, z: 860, alt: 1310, hdg: 85, wing: true },
      { id: 'scouts', team: 'red', jets: ['mig29', 'mig29'], skill: 'rookie', names: ['Scout 1', 'Scout 2'], x: 2600, z: -900, alt: 1700, hdg: 265, station: { x: 900, z: -2600, r: 1700 }, aggro: 7000 },
      { id: 'second', team: 'red', jets: ['su27', 'mig29'], skill: ['regular', 'rookie'], names: ['Orlov', 'Lin'], x: 6600, z: -2400, alt: 2100, hdg: 280 },
    ],
    stages: [
      { say: [['AWACS', 'Two contacts north-east of the volcano, slow and level. You are cleared to engage.']], goals: [{ kind: 'kill', flight: 'scouts', text: 'Shoot down the scouts', hint: 'Heat-seekers: {weapon1}, put the circle on the jet, wait for the tone, then {fireMissile}' }] },
      { say: [['AWACS', 'Second pair out of Red Alpha, coming fast. These two know you are there.'], ['Jester', 'I see them. Your call, lead.']], spawn: ['second'], goals: [{ kind: 'kill', flight: 'second', text: 'Stop the second pair' }] },
    ],
    bonus: [{ kind: 'noloss', text: 'Do not lose an aircraft' }, { kind: 'wing', text: 'Bring Jester home' }],
    done: ['AWACS', 'Sky is clear. Good work, both of you.'],
  },
  {
    id: 'blind-spot', name: 'Blind Spot', line: 'Under the radar to put out its eyes', map: 'coral', time: 'day',
    brief: [
      'The radar on the southern islands sees everything we fly. It guides the missile battery at Red Bravo.',
      'Radar loses you below about 110 metres. Go in over the water, hit the radar, then finish the launchers while they are blind.',
      'Expect fighters once the first bomb falls.',
    ],
    aircraft: 'fa18e', loadout: 'Strike', start: { x: -4700, z: 6300, alt: 380, hdg: 95 }, lives: 3, gunners: 'rookie',
    sets: {
      radar: { ids: ['radar'], x: 800, z: 4500, r: 500 },
      bravo: { ids: ['radar'], x: 5922, z: 4828, r: 300 },
      sam: { ids: ['sam'], x: 5520, z: 5010, r: 900 },
      fuel: { ids: ['tank'], x: 5313, z: 5036, r: 200 },
    },
    flights: [
      { id: 'wing', team: 'blue', jets: ['fa18e'], skill: 'regular', names: ['Jester'], x: -4850, z: 6420, alt: 400, hdg: 95, wing: true, loadout: 'Balanced' },
      { id: 'alert', team: 'red', jets: ['j10c', 'mig29', 'mig29'], skill: ['regular', 'rookie', 'rookie'], names: ['Zhao', 'Han', 'Tiger'], x: 7600, z: 1500, alt: 1500, hdg: 215 },
    ],
    stages: [
      { say: [['AWACS', 'Stay under one hundred metres and they will not see you coming.']], goals: [{ kind: 'destroy', set: 'radar', text: 'Destroy the coastal radar', hint: 'Bombs: {weapon4}, fly the falling cross over the target, then {fireMissile}' }] },
      { say: [['AWACS', 'Radar is off the air. Red Bravo still has its own set. Take that one and the launchers are blind.']], goals: [{ kind: 'destroy', set: 'bravo', text: 'Destroy the Red Bravo radar' }, { kind: 'destroy', set: 'sam', text: 'Destroy the missile launchers' }] },
      { say: [['AWACS', 'Three fighters coming down from Red Alpha. Clean up and go home.']], spawn: ['alert'], goals: [{ kind: 'kill', flight: 'alert', text: 'Shoot down the interceptors' }] },
    ],
    bonus: [{ kind: 'noloss', text: 'Do not lose an aircraft' }, { kind: 'destroy', set: 'fuel', text: 'Burn the fuel tanks at Red Bravo' }],
    done: ['AWACS', 'Their southern flank just went dark. That was the way in we needed.'],
  },
  {
    id: 'black-gold', name: 'Black Gold', line: 'Escort two A-10s to the refinery', map: 'sandstorm', time: 'day',
    brief: [
      'The refinery east of the great mesa fuels every Red jet in the basin. Two A-10s, Hog One and Hog Two, will take it apart.',
      'They are tough and slow and cannot fight a jet. Keep at least one alive. You have two wingmen: {orders} then 2 puts them on your cover, 4 lets them hunt.',
    ],
    aircraft: 'f15c', loadout: 'Beyond-visual-range', start: { x: -4300, z: 700, alt: 1300, hdg: 92 }, lives: 3, gunners: 'rookie',
    sets: { plant: { ids: ['cracker', 'sphere', 'chimney'], x: 4110, z: 510, r: 420, team: 'red' } },
    flights: [
      { id: 'wing', team: 'blue', jets: ['f15c', 'f16c'], skill: ['regular', 'regular'], names: ['Jester', 'Hatch'], x: -4450, z: 850, alt: 1320, hdg: 92, wing: true },
      { id: 'hogs', team: 'blue', jets: ['a10', 'a10'], skill: 'regular', names: ['Hog One', 'Hog Two'], x: -3100, z: 600, alt: 900, hdg: 92, strike: 'plant', loadout: 'Strike' },
      { id: 'cap', team: 'red', jets: ['su27', 'mig29'], skill: 'rookie', names: ['Dragan', 'Sokol'], x: 3000, z: -1800, alt: 1700, hdg: 270, station: { x: 1700, z: 300, r: 1300 }, aggro: 6500 },
      { id: 'react', team: 'red', jets: ['su35s', 'su27'], skill: ['ace', 'regular'], names: ['Kestrel ★', 'Petrov'], x: 7400, z: -3600, alt: 2000, hdg: 225 },
    ],
    keep: [{ flight: 'hogs', min: 1, text: 'The A-10 strike flight' }],
    stages: [
      { say: [['Hog One', 'Hogs are inbound, low and slow. Keep them off us.'], ['AWACS', 'Patrol of two between you and the refinery.']], goals: [{ kind: 'kill', flight: 'cap', text: 'Clear the patrol' }] },
      { say: [['AWACS', 'Reaction pair airborne. The leader is Kestrel. That one is good: do not turn with them slow.']], spawn: ['react'], goals: [{ kind: 'destroy', set: 'plant', count: 5, text: 'Refinery destroyed', hint: 'The Hogs are doing the work. Help if you carry bombs' }, { kind: 'kill', flight: 'react', text: 'Stop Kestrel\'s pair' }] },
    ],
    bonus: [{ kind: 'noloss', text: 'Do not lose an aircraft' }, { kind: 'kills', count: 3, text: 'Three kills of your own' }],
    done: ['Hog One', 'Look at that burn. Drinks are on us.'],
  },
  {
    id: 'canyon-run', name: 'Canyon Run', line: 'Low through the canyons to the ammunition dump', map: 'sandstorm', time: 'sunset',
    brief: [
      'A Red depot south of the refinery holds the ammunition for the next offensive. Missile batteries cover it from every side but one.',
      'The canyon. Fly it from the west, below the rim, pass the waypoints and come out on top of the depot. One pass is enough: ammunition does the rest itself.',
      'You fly alone.',
    ],
    aircraft: 'f35', loadout: 'Strike', start: { x: -6100, z: 760, alt: 260, hdg: 95, speed: 190 }, lives: 3, gunners: 'regular',
    sets: { dump: { ids: ['ammo'], x: 5294, z: 1734, r: 120 }, trucks: { ids: ['truck'], x: 5327, z: 1666, r: 120 } },
    flights: [
      { id: 'chase', team: 'red', jets: ['j10c', 'j10c'], skill: 'regular', names: ['Lin', 'Han'], x: 7300, z: 3600, alt: 1300, hdg: 300 },
    ],
    stages: [
      { say: [['AWACS', 'Stay below the rim. We will lose you on radar, and so will they.']], goals: [{ kind: 'reach', x: -2900, z: 1500, r: 420, below: 170, text: 'Enter the canyon', hint: 'Stay under 170 m above the ground' }] },
      { goals: [{ kind: 'reach', x: -800, z: 2250, r: 420, below: 170, text: 'Follow the canyon east' }] },
      { goals: [{ kind: 'reach', x: 2300, z: 2300, r: 450, below: 170, text: 'Under the second arch and out' }] },
      { say: [['AWACS', 'Depot on the nose, three kilometres. Bombs.']], goals: [{ kind: 'destroy', set: 'dump', text: 'Destroy the ammunition' }] },
      { say: [['AWACS', 'We saw that from here. Two fighters turning towards you. Out-run them or fight, but get back over our side.']], spawn: ['chase'], goals: [{ kind: 'reach', x: -3000, z: 900, r: 1500, text: 'Get back to friendly ground' }] },
    ],
    bonus: [{ kind: 'noloss', text: 'Do not lose an aircraft' }, { kind: 'destroy', set: 'trucks', count: 3, text: 'Destroy three supply trucks as well' }],
    done: ['AWACS', 'Nobody has flown that canyon since the survey crew, and they had a helicopter.'],
  },
  {
    id: 'harbour-watch', name: 'Harbour Watch', line: 'Scramble: bombers inbound to Meridian', map: 'meridian', time: 'day',
    brief: [
      'Red bombers are coming for the ships in Meridian harbour. You are on alert at the end of the runway.',
      'Get airborne and reach them before they reach the docks. Escorts will try to drag you away. The bombers are what matters.',
      'At least two of the freighters must survive.',
    ],
    aircraft: 'f14', loadout: 'Beyond-visual-range', start: 'runway', lives: 3, gunners: 'regular',
    sets: { ships: { ids: ['freighter'], x: -300, z: 1650, r: 1500, team: 'blue', max: 4 } },
    flights: [
      { id: 'wing', team: 'blue', jets: ['f14', 'fa18e'], skill: ['ace', 'regular'], names: ['Falcon', 'Jester'], x: -6300, z: 200, alt: 900, hdg: 95, wing: true, loadout: 'Beyond-visual-range' },
      { id: 'b1', team: 'red', jets: ['j16', 'su35s'], skill: 'rookie', names: ['Bomber 1', 'Bomber 2'], x: 9300, z: 3600, alt: 1500, hdg: 285, strike: 'ships', loadout: 'Strike' },
      { id: 'e1', team: 'red', jets: ['mig29'], skill: 'regular', names: ['Viktor'], x: 9000, z: 3000, alt: 1900, hdg: 285 },
      { id: 'b2', team: 'red', jets: ['j16', 'j16'], skill: 'regular', names: ['Bomber 3', 'Bomber 4'], x: 5200, z: 9000, alt: 1200, hdg: 330, strike: 'ships', loadout: 'Strike' },
      { id: 'e2', team: 'red', jets: ['su35s'], skill: 'ace', names: ['Cobra ★'], x: 5600, z: 9200, alt: 1700, hdg: 330 },
    ],
    keep: [{ set: 'ships', min: 2, text: 'The freighters in the harbour' }],
    stages: [
      { say: [['Tower', 'Scramble, scramble. Full throttle, hold {afterburner}, and pull up at two hundred and seventy.'], ['AWACS', 'Two bombers and one escort, east, eight thousand metres from the docks.']], goals: [{ kind: 'kill', flight: 'b1', text: 'Shoot down the first bombers' }] },
      { say: [['AWACS', 'Second wave from the south-east, low over the water. Cobra is with them.'], ['Falcon', 'I will take the escort if you give the word.']], spawn: ['b2', 'e2'], goals: [{ kind: 'kill', flight: 'b2', text: 'Shoot down the second bombers' }] },
      { say: [['Tower', 'Harbour is safe. Runway is yours whenever you like.']], goals: [{ kind: 'land', text: 'Land at Blue Alpha', hint: 'Gear {gear}, under 300 km/h, then brakes {airbrake}' }] },
    ],
    bonus: [{ kind: 'noloss', text: 'Do not lose an aircraft' }, { kind: 'wing', text: 'Both wingmen survive' }],
    done: ['Tower', 'Welcome back. The whole harbour is on the quay waving.'],
  },
  {
    id: 'cold-water', name: 'Cold Water', line: 'Up the gorge to break the dam', map: 'frostline', time: 'storm',
    brief: [
      'The dam in the high gorge powers the Red radar network across the Alps. It is thick: put two bombs on the same section of the wall.',
      'The gorge runs from the great lake to its foot. Fly it from the south-west, under the viaduct if you like, and pull up hard: the wall is ninety metres high and the mountain behind it is higher.',
      'Weather is bad. That helps you as much as them.',
    ],
    aircraft: 'rafale', loadout: 'Strike', start: { x: -2600, z: 1700, alt: 620, hdg: 60, speed: 190 }, lives: 4, gunners: 'regular',
    sets: { dam: { ids: ['dam'], x: 3040, z: -4085, r: 85, team: 'red' }, depot: { ids: ['ammo'], x: 6194, z: 834, r: 150 } },
    flights: [
      { id: 'wing', team: 'blue', jets: ['rafale'], skill: 'ace', names: ['Falcon'], x: -2760, z: 1850, alt: 650, hdg: 60, wing: true, loadout: 'Strike' },
      { id: 'guard', team: 'red', jets: ['j20', 'j35'], skill: ['regular', 'regular'], names: ['Zhao', 'Raven'], x: 4600, z: -7600, alt: 2300, hdg: 230 },
    ],
    stages: [
      { say: [['Falcon', 'On your wing. {orders} then 1 and I will drop on whatever you have picked.']], goals: [{ kind: 'reach', x: 1500, z: -1650, r: 520, below: 260, text: 'Enter the gorge from the lake' }] },
      { say: [['AWACS', 'Two and a half kilometres to the wall. Pull up straight after release.']], goals: [{ kind: 'destroy', set: 'dam', count: 1, text: 'Breach the dam', hint: '{weapon4} bombs, {cycleTarget} to pick a section. Two good hits on the same one break it' }] },
      { say: [['AWACS', 'It is going! Two stealth fighters over the ridge to the north. They want you for that.']], spawn: ['guard'], goals: [{ kind: 'kill', flight: 'guard', text: 'Fight off the guards' }] },
    ],
    bonus: [{ kind: 'noloss', text: 'Do not lose an aircraft' }, { kind: 'destroy', set: 'depot', count: 2, text: 'Hit the depot near Red Alpha too' }],
    done: ['AWACS', 'Every Red radar in the mountains went off at the same time.'],
  },
  {
    id: 'steel-sea', name: 'Steel Sea', line: 'Catapult launch against the Red fleet', map: 'cobalt', time: 'day', fleet: true,
    brief: [
      'The Red carrier group is at sea. Sink it before its air wing can be used against the coast.',
      'You launch from our own deck. Destroyers shoot missiles at anything high: approach on the wave tops, and sink at least one escort to open a gap.',
      'You can land on the deck to rearm as often as you need.',
    ],
    aircraft: 'fa18e', loadout: 'Strike', start: 'deck', lives: 5, gunners: 'regular',
    flights: [
      { id: 'wing', team: 'blue', jets: ['f35', 'fa18e'], skill: ['ace', 'regular'], names: ['Falcon', 'Jester'], x: -4100, z: 300, alt: 700, hdg: 90, wing: true, loadout: 'Strike' },
      { id: 'cap', team: 'red', jets: ['su35s', 'j35'], skill: ['regular', 'regular'], names: ['Orlov', 'Lin'], x: 3800, z: -900, alt: 1200, hdg: 270, station: { x: 2600, z: 0, r: 1500 }, aggro: 8000 },
      { id: 'late', team: 'red', jets: ['j35', 'su35s'], skill: ['ace', 'regular'], names: ['Raven ★', 'Volkov'], x: 7600, z: 1500, alt: 1500, hdg: 270 },
    ],
    stages: [
      { say: [['Deck', 'Full throttle and hold on. The catapult does the rest.'], ['AWACS', 'Two fighters circling between the fleets.']], goals: [{ kind: 'kill', flight: 'cap', text: 'Clear the combat patrol' }, { kind: 'sink', what: 'escorts', count: 1, text: 'Sink an escort', hint: 'Destroyers and submarines both count' }] },
      { say: [['AWACS', 'There is a hole in the screen. The carrier is yours. Raven is launching.']], spawn: ['late'], goals: [{ kind: 'sink', what: 'carrier', text: 'Sink the Red carrier', hint: 'Bombs and rockets. Spread them along the hull' }] },
    ],
    bonus: [{ kind: 'noloss', text: 'Do not lose an aircraft' }, { kind: 'time', seconds: 600, text: 'Finish within ten minutes' }],
    done: ['Deck', 'She is going down. Recover when ready, there is a crowd waiting.'],
  },
  {
    id: 'red-star', name: 'Red Star', line: 'The best squadron they have', map: 'meridian', time: 'dawn',
    brief: [
      'Four aces have been waiting for you. Volkov leads them in an Su-57 and has not lost a fight.',
      'They cover each other, they do not overshoot and they do not waste ammunition. Keep your speed, keep your wingmen close and never fly straight.',
      'Win this and the war is over by lunch.',
    ],
    aircraft: 'f22', loadout: 'Beyond-visual-range', start: { x: -4600, z: 600, alt: 2000, hdg: 90 }, lives: 3, gunners: 'rookie',
    flights: [
      { id: 'wing', team: 'blue', jets: ['f22', 'f15c', 'typhoon'], skill: ['ace', 'regular', 'regular'], names: ['Falcon', 'Jester', 'Hatch'], x: -4760, z: 800, alt: 2020, hdg: 90, wing: true, loadout: 'Beyond-visual-range' },
      { id: 'first', team: 'red', jets: ['su35s', 'j20'], skill: 'ace', names: ['Cobra ★', 'Raven ★'], x: 5200, z: 300, alt: 2300, hdg: 270 },
      { id: 'last', team: 'red', jets: ['su57', 'su35s'], skill: ['elite', 'ace'], names: ['Volkov ★★', 'Kestrel ★'], x: 8000, z: -1500, alt: 2600, hdg: 265 },
    ],
    stages: [
      { say: [['AWACS', 'Two aces from the east. Cobra and Raven. Volkov is hanging back to watch.'], ['Falcon', 'Stay together. We go in as four.']], goals: [{ kind: 'kill', flight: 'first', text: 'Defeat Cobra and Raven' }] },
      { say: [['Volkov', 'So. You are the one they talk about.'], ['AWACS', 'Volkov and Kestrel are in. This is it.']], spawn: ['last'], goals: [{ kind: 'kill', flight: 'last', text: 'Defeat Volkov and Kestrel' }] },
    ],
    bonus: [{ kind: 'noloss', text: 'Do not lose an aircraft' }, { kind: 'wing', text: 'Bring all three wingmen home' }],
    done: ['AWACS', 'All Red aircraft are turning back. It is over. Come home.'],
  },
];

const kmh = (v: number): number => v / 3.6;

/** Flight school: one thing at a time over the training range. */
export const SCHOOL: MissionDef = {
  id: 'school', name: 'Flight School', line: 'Learn to fly, shoot and land in ten minutes', map: 'coral', time: 'day', range: true,
  brief: ['Steering, speed, guns, missiles, flares, bombs and a landing. One thing at a time, nothing shoots back, and you can leave whenever you like.'],
  aircraft: 'f16c', loadout: 'Balanced', start: { x: -6200, z: 900, alt: 700, hdg: 90, speed: 180 }, lives: 99, gunners: 'rookie',
  flights: [],
  stages: [
    { say: [['Instructor', 'The jet follows the circle. Move the mouse and let it come round by itself.']], goals: [{ kind: 'reach', x: -4300, z: 300, r: 380, alt: 800, text: 'Fly through the waypoint', hint: 'Point the circle at the blue diamond' }] },
    { say: [['Instructor', 'Good. Now one that is higher, on the other side.']], goals: [{ kind: 'reach', x: -3000, z: 1700, r: 420, alt: 1350, text: 'Climb to the next waypoint' }] },
    { say: [['Instructor', 'Speed is life. Hold the afterburner.']], goals: [{ kind: 'check', text: 'Reach 1100 km/h', hint: 'Hold {afterburner}', test: (p) => (p.f.vel.length() - kmh(600)) / kmh(500) }] },
    { say: [['Instructor', 'Now lose it again. You turn tighter when slow.']], goals: [{ kind: 'check', text: 'Slow to 600 km/h', hint: 'Hold {airbrake} and lower the throttle', test: (p) => (p.f.vel.length() < kmh(600) ? 1 : (kmh(1100) - p.f.vel.length()) / kmh(520)) }] },
    { say: [['Instructor', 'Balloons ahead. Put the gun sight on one and hold the trigger.']], goals: [{ kind: 'check', text: 'Burst a balloon with the cannon', hint: 'Hold {fireGun} inside one kilometre', test: (p) => p.airKills }] },
    { say: [['Instructor', 'A drone is circling out there. {cycleTarget} selects it. Wait for the solid tone, then fire.']], goals: [{ kind: 'check', text: 'Shoot down a drone with a missile', hint: '{weapon1} heat-seeker, {cycleTarget} target, {fireMissile} fire', test: (p) => p.missileKills }] },
    { say: [['Instructor', 'When a missile chases you: flares, and turn hard across it.']], goals: [{ kind: 'check', text: 'Release flares three times', hint: '{flares} for heat-seekers, {chaff} for radar missiles', test: (p) => p.flares / 3 }] },
    { say: [['Instructor', 'Every jet has one trick. Try yours.']], goals: [{ kind: 'check', text: 'Fly your signature move', hint: 'Get some height, then {maneuver}', test: (p) => p.moves }] },
    { say: [['Instructor', 'Ground targets are marked. The cross on the ground shows where a bomb would fall.']], goals: [{ kind: 'check', text: 'Hit something on the ground', hint: '{weapon4} bombs, {cycleTarget} to pick. Inside 3 km, wait for the full ring, then {fireMissile}', test: (p) => p.groundKills }] },
    { say: [['Instructor', 'Last one. Gear down, come in shallow and slow, close the throttle over the runway, then brake.']], goals: [{ kind: 'land', text: 'Land and stop on a Blue runway', hint: 'Gear {gear}, under 300 km/h, sink gently, brakes {airbrake}' }] },
  ],
  bonus: [{ kind: 'noloss', text: 'Do not crash' }, { kind: 'time', seconds: 780, text: 'Finish within thirteen minutes' }],
  done: ['Instructor', 'That is all I can teach you on the range. Go and get some.'],
};

export const missionById = (id: string): MissionDef => (id === SCHOOL.id ? SCHOOL : CAMPAIGN.find((m) => m.id === id) ?? CAMPAIGN[0]);
