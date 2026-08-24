/* Tunable game constants, skins and the secret-name table. */

const TAU = Math.PI * 2;

const CONFIG = {
  WORLD_RADIUS: 2600,

  FOOD_TARGET: 2400,
  FOOD_MIN_R: 4,
  FOOD_MAX_R: 9,
  FOOD_MIN_VALUE: 1,
  FOOD_MAX_VALUE: 6,
  MAGNET_RANGE: 4.5, // multiples of head radius

  BOT_TARGET: 14,
  BOT_RESPAWN_DELAY: 2.2,

  // Body geometry. The trail is stored as points spaced PATH_STEP apart, and
  // body segments are sampled along it, so spacing stays speed independent.
  PATH_STEP: 4,
  BASE_SEGMENTS: 12,
  MAX_SEGMENTS: 300,
  SCORE_PER_SEGMENT: 5,
  SEG_SPACING_RATIO: 0.5, // segment spacing as a fraction of body radius

  BASE_RADIUS: 10,
  MAX_RADIUS: 26,
  RADIUS_SCORE_CAP: 3000,

  BASE_SPEED: 152,
  BOOST_SPEED: 292,
  TURN_RATE: 4.4,
  BOOST_DRAIN: 16, // score lost per second while boosting
  BOOST_MIN_SCORE: 25,

  GRID_CELL: 120,
  MAX_DT: 1 / 30,
};

const SKINS = {
  mint:    { base: '#3ce6a4', accent: '#0e7f5c', glow: '#5cffc4' },
  cyan:    { base: '#3fd0ff', accent: '#0d5f8f', glow: '#7ee6ff' },
  magenta: { base: '#ff5ec4', accent: '#8a1163', glow: '#ff9adf' },
  amber:   { base: '#ffb648', accent: '#8a5407', glow: '#ffd692' },
  violet:  { base: '#a97bff', accent: '#4a2196', glow: '#c9b0ff' },
  lime:    { base: '#c6f43f', accent: '#5f7a0c', glow: '#e2ff8a' },
  rose:    { base: '#ff6b6b', accent: '#8e1f28', glow: '#ffa8a8' },
  ice:     { base: '#e8f4ff', accent: '#6f8fb5', glow: '#ffffff' },
  ketchup: { base: '#e02020', accent: '#5d0b0b', glow: '#ff6a4d' },
  rainbow: { base: '#ffd35c', accent: '#ffffff', glow: '#fff2b0', rainbow: true },
};

const PICKABLE_SKINS = ['mint', 'cyan', 'magenta', 'amber', 'violet', 'lime', 'rose', 'ice'];

/* Secret names. Matching is case-insensitive and ignores surrounding spaces. */
const SECRETS = {
  bryanmahalko: {
    title: 'GOD MODE',
    buffs: ['Invincible', 'Unlimited boost'],
    hint: 'Secret name accepted — invincibility + unlimited boost unlocked.',
    invincible: true,
    infiniteBoost: true,
    skin: 'rainbow',
  },
  heinz: {
    title: 'TITAN',
    buffs: ['10x starting length'],
    hint: 'Secret name accepted — you will start 10x longer.',
    startLengthMultiplier: 10,
    skin: 'ketchup',
  },
};

const BOT_NAMES = [
  'Noodle', 'Vipr', 'Kudzu', 'Slinky', 'Mamba', 'Wiggles', 'Kaa', 'Zigzag',
  'Fang', 'Coil', 'Slyther', 'Grub', 'Nibbles', 'Hydra', 'Pixel', 'Ramen',
  'Twizzle', 'Basil', 'Cobra', 'Squiggle', 'Anaconda', 'Loop', 'Sushi',
  'Tapeworm', 'Wormy', 'Boa', 'Glide', 'Slick', 'Rex', 'Bendy',
];
