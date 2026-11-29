// Yoga flows for the figure: each a run of key poses (figure.js glides from one to the next). Poses use the
// same angles as figure-moves.js; h puts both hands, f both feet (or fN and fF one at a time) where they
// belong, so a hand set on the mat stays there while the body moves around it. Seen side on, facing right,
// hands forward at x 118 and the front foot at x 100.

const H = [118, 129]; // hands on the mat, ahead of the feet
const FRONT = [100, 129], BACK = [40, 129], STEP_BACK = [46, 129];
const P = (base, patch) => ({ ...base, ...patch });

// ---- Standing
const MOUNTAIN = { hip: [100, 75], torso: -90, head: -90, bend: 0, armN: [92, 88], armF: [88, 92], legN: [90, 90], legF: [90, 90] };
const PRAYER = P(MOUNTAIN, { armN: [112, -30], armF: [108, -34] }); // hands together at the chest
const UP = P(MOUNTAIN, { torso: -93, head: -104, bend: 4, armN: [-98, -100], armF: [-96, -98] }); // reaching up, a little arch
const FOLD = { hip: [90, 74], torso: 40, head: 52, bend: -2, armN: [80, 90], armF: [78, 88], legN: [82, 98], legF: [82, 98] };
const HALF = { hip: [92, 75], torso: 8, head: 2, bend: 0, armN: [112, 100], armF: [110, 98], legN: [82, 98], legF: [82, 98] }; // flat back, hands on shins
const CHAIR = { hip: [86, 98], torso: -62, head: -72, bend: 0, armN: [-66, -68], armF: [-64, -66], legN: [24, 112], legF: [24, 112] };

// ---- Lunges and warriors (the front leg is the far one, the near leg stepped back)
const LUNGE = { hip: [82, 99], torso: -10, head: -6, bend: 0, armN: [90, 90], armF: [88, 88], legN: [150, 150], legF: [60, 110] }; // hands down
const LOW_LUNGE = { hip: [86, 108], torso: -88, head: -96, bend: 4, armN: [-96, -98], armF: [-94, -96], legN: [128, 178], legF: [40, 110] }; // back knee down, arms up
const HALF_SPLIT = { hip: [66, 100], torso: -16, head: -8, bend: 0, armN: [80, 90], armF: [78, 88], legN: [90, 180], legF: [-2, 0] }; // hips back, front leg long
const WARRIOR_1 = { hip: [80, 100], torso: -90, head: -94, bend: 3, armN: [-92, -94], armF: [-90, -92], legN: [140, 140], legF: [30, 110] };
const WARRIOR_2 = P(WARRIOR_1, { head: -86, bend: 0, armN: [180, 180], armF: [0, 0] }); // arms out front and back
const REVERSE = P(WARRIOR_1, { hip: [78, 100], torso: -110, head: -124, bend: 6, armN: [-118, -124], armF: [100, 94] }); // leaning back
const SIDE_ANGLE = P(WARRIOR_1, { hip: [82, 104], torso: -30, head: -40, bend: 0, armN: [-50, -54], armF: [90, 96] }); // leaning over the front knee

// ---- On the mat
const PLANK = { hip: [84, 99], torso: -10, head: -10, bend: 0, armN: [90, 90], armF: [90, 90], legN: [152, 152], legF: [152, 152] };
const CHATURANGA = { hip: [90, 114], torso: -4, head: -6, bend: 0, armN: [130, 50], armF: [130, 50], legN: [167, 167], legF: [167, 167] };
const UP_DOG = { hip: [92, 116], torso: -40, head: -40, bend: 12, armN: [95, 95], armF: [95, 95], legN: [172, 178], legF: [172, 178] };
const DOWN_DOG = { hip: [64, 80], torso: 42, head: 55, bend: 0, armN: [42, 42], armF: [42, 42], legN: [116, 116], legF: [116, 116] };
const THREE_LEG = P(DOWN_DOG, { legN: [200, 200] }); // the near leg lifted long behind
const KNEE_NOSE = { hip: [82, 96], torso: -8, head: -2, bend: -6, armN: [90, 90], armF: [90, 90], legN: [20, 150], legF: [152, 152] }; // knee drawn to the chest
const TABLE = { hip: [80, 101], torso: -14, head: -14, bend: 0, armN: [90, 90], armF: [90, 90], legN: [90, 180], legF: [90, 180] };
const COW = P(TABLE, { bend: 7, head: -40 });
const CAT = P(TABLE, { bend: -9, head: 40 });
const CHILD = { hip: [66, 113], torso: 12, head: 4, bend: -7, armN: [5, 2], armF: [5, 2], legN: [24, 180], legF: [24, 180] };
const LOWERING = { hip: [84, 116], torso: -8, head: -10, bend: 0, armN: [110, 70], armF: [110, 70], legN: [160, 180], legF: [160, 180] }; // knees down, hips sinking
const BELLY = { hip: [80, 125], torso: -2, head: -6, bend: 0, armN: [120, 60], armF: [120, 60], legN: [180, 180], legF: [180, 180] };
const COBRA = { hip: [80, 125], torso: -28, head: -34, bend: 10, armN: [100, 70], armF: [98, 68], legN: [180, 180], legF: [180, 180] };
const PIGEON = { hip: [84, 116], torso: -70, head: -76, bend: 2, armN: [92, 92], armF: [90, 90], legN: [172, 176], legF: [14, 172, 20, 22] };
const PIGEON_PREP = { hip: [78, 100], torso: -16, head: -14, bend: 0, armN: [90, 90], armF: [90, 90], legN: [196, 196], legF: [24, 150] }; // front knee swinging through
const PIGEON_FOLD = P(PIGEON, { torso: 4, head: 10, bend: -4, armN: [2, 2], armF: [2, 2] });

// ---- On the back, and sitting
const BACK_REST = { hip: [92, 124], torso: 0, head: 0, bend: 0, armN: [178, 178], armF: [178, 178], legN: [-125, 100], legF: [-125, 100] };
const BRIDGE_UP = P(BACK_REST, { hip: [96, 106], torso: 26, head: 2, legN: [-158, 94], legF: [-158, 94], armN: [358, 358], armF: [358, 358] }); // arms sweep up and over to the mat behind the head
const BOAT = { hip: [92, 124], torso: -130, head: -122, bend: -2, armN: [-20, -18], armF: [-22, -20], legN: [-40, -42], legF: [-42, -44] };
const LOW_BOAT = { hip: [92, 124], torso: -160, head: -150, bend: -4, armN: [-178, -178], armF: [-178, -178], legN: [-14, -16], legF: [-16, -18] };

const k = (p, more = {}) => ({ p, ...more });
const down = more => ({ h: H, f: BACK, ...more }); // hands and feet on the mat
const flow = (names, seq, more = {}) => ({ names, accent: 'mid', hold: 600, travel: 1100, flow: true, seq, ...more });

export const FLOWS = [
  flow(['sun salutation a', 'surya namaskar a', 'sun salute a', 'sun salutation'], [
    k(MOUNTAIN, { f: FRONT, hold: 900 }), k(UP, { f: FRONT }), k(FOLD, { f: FRONT, h: H }), k(HALF, { f: FRONT }),
    k(LUNGE, { h: H, fN: STEP_BACK, fF: FRONT }), k(PLANK, down()), k(CHATURANGA, down()), k(UP_DOG, down()),
    k(DOWN_DOG, down({ hold: 1600 })), k(LUNGE, { h: H, fN: STEP_BACK, fF: FRONT }), k(HALF, { f: FRONT }), k(FOLD, { f: FRONT, h: H }),
    k(UP, { f: FRONT }), k(MOUNTAIN, { f: FRONT }),
  ]),
  flow(['sun salutation b', 'surya namaskar b', 'sun salute b'], [
    k(MOUNTAIN, { f: FRONT, hold: 900 }), k(CHAIR, { f: FRONT }), k(FOLD, { f: FRONT, h: H }), k(HALF, { f: FRONT }),
    k(LUNGE, { h: H, fN: STEP_BACK, fF: FRONT }), k(PLANK, down()), k(CHATURANGA, down()), k(UP_DOG, down()), k(DOWN_DOG, down()),
    k(WARRIOR_1, { fN: BACK, fF: FRONT, hold: 1000 }), k(LUNGE, { h: H, fN: STEP_BACK, fF: FRONT }), k(PLANK, down()), k(CHATURANGA, down()),
    k(UP_DOG, down()), k(DOWN_DOG, down({ hold: 1400 })), k(LUNGE, { h: H, fN: STEP_BACK, fF: FRONT }), k(HALF, { f: FRONT }),
    k(FOLD, { f: FRONT, h: H }), k(CHAIR, { f: FRONT }), k(MOUNTAIN, { f: FRONT }),
  ]),
  flow(['vinyasa', 'chaturanga flow', 'plank to down dog', 'vinyasa flow'], [
    k(PLANK, down()), k(CHATURANGA, down()), k(UP_DOG, down()), k(DOWN_DOG, down({ hold: 1200 })), k(PLANK, down()),
  ]),
  flow(['cat cow flow', 'cat cow child', 'table top flow', 'cat cow and child'], [
    k(TABLE, { h: H }), k(COW, { h: H, hold: 900 }), k(CAT, { h: H, hold: 900 }), k(TABLE, { h: H }), k(CHILD, { hold: 1300 }), k(TABLE, { h: H }),
  ], { travel: 1500 }),
  flow(['child to cobra', 'child pose to cobra', 'childs pose to cobra', 'child cobra flow'], [
    k(CHILD, { hold: 1100 }), k(TABLE, { h: H }), k(LOWERING, { h: [114, 129] }), k(BELLY, { h: [112, 129] }), k(COBRA, { h: [112, 129], hold: 1100 }), k(BELLY, { h: [112, 129] }), k(LOWERING, { h: [114, 129] }), k(TABLE, { h: H }), k(CHILD),
  ], { travel: 1500 }),
  flow(['runners lunge flow', 'low lunge to half splits', 'half split flow', 'lunge flow'], [
    k(LUNGE, { h: H, fN: STEP_BACK, fF: FRONT }), k(LOW_LUNGE, { fF: FRONT, hold: 1000 }), k(HALF_SPLIT, { h: [104, 129], fF: [128, 129], hold: 1100 }),
    k(LOW_LUNGE, { fF: FRONT }), k(LUNGE, { h: H, fN: STEP_BACK, fF: FRONT }),
  ], { travel: 1400 }),
  flow(['warrior flow', 'warrior sequence', 'peaceful warrior flow', 'dancing warrior'], [
    k(WARRIOR_1, { fN: BACK, fF: FRONT, hold: 900 }), k(WARRIOR_2, { fN: BACK, fF: FRONT, hold: 900 }), k(REVERSE, { fN: BACK, fF: FRONT, hold: 900 }),
    k(SIDE_ANGLE, { fN: BACK, fF: FRONT, hold: 900 }), k(WARRIOR_1, { fN: BACK, fF: FRONT }),
  ], { travel: 1400 }),
  flow(['chair flow', 'chair pose flow', 'utkatasana flow'], [
    k(MOUNTAIN, { f: FRONT }), k(CHAIR, { f: FRONT, hold: 1000 }), k(FOLD, { f: FRONT, h: H }), k(HALF, { f: FRONT }), k(CHAIR, { f: FRONT }), k(UP, { f: FRONT }), k(MOUNTAIN, { f: FRONT }),
  ]),
  flow(['three legged dog flow', 'down dog flow', 'three legged dog', 'down dog to knee to nose'], [
    k(DOWN_DOG, down({ hold: 900 })), k(THREE_LEG, { h: H, fF: BACK, hold: 900 }), k(KNEE_NOSE, { h: H, fF: BACK, hold: 900 }), k(THREE_LEG, { h: H, fF: BACK }), k(DOWN_DOG, down()),
  ], { travel: 1300 }),
  flow(['pigeon flow', 'down dog to pigeon', 'pigeon sequence'], [
    k(DOWN_DOG, down({ hold: 900 })), k(THREE_LEG, { h: H, fF: BACK }), k(PIGEON_PREP, { h: H, hold: 200 }), k(PIGEON, { hold: 1000 }), k(PIGEON_FOLD, { hold: 1400 }), k(PIGEON), k(PIGEON_PREP, { h: H, hold: 200 }), k(THREE_LEG, { h: H, fF: BACK }), k(DOWN_DOG, down()),
  ], { travel: 1500 }),
  flow(['bridge flow', 'bridge lifts', 'dynamic bridge', 'bridge with arms'], [
    k(BACK_REST, { f: [72, 129], hold: 800 }), k(BRIDGE_UP, { f: [72, 129], hold: 1100 }), k(BACK_REST, { f: [72, 129] }),
  ], { supine: true, travel: 1600 }),
  flow(['boat flow', 'boat pose flow', 'navasana flow', 'boat to low boat'], [
    k(BOAT, { hold: 1000 }), k(LOW_BOAT, { hold: 900 }), k(BOAT),
  ], { travel: 1500 }),
  flow(['sun salutation prayer', 'surya namaskar', 'salute to the sun'], [
    k(PRAYER, { f: FRONT, hold: 900 }), k(UP, { f: FRONT }), k(FOLD, { f: FRONT, h: H }), k(LUNGE, { h: H, fN: STEP_BACK, fF: FRONT }), k(DOWN_DOG, down({ hold: 1200 })),
    k(LUNGE, { h: H, fN: STEP_BACK, fF: FRONT }), k(FOLD, { f: FRONT, h: H }), k(UP, { f: FRONT }), k(PRAYER, { f: FRONT }),
  ]),
];
