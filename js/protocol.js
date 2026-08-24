/*
 * Binary wire format for multiplayer snapshots, loaded by both the browser and
 * the server so the two can never disagree about the layout.
 *
 * Everything is little-endian. World coordinates fit comfortably in int16
 * because the arena radius is 2600. Only entities near the receiving player are
 * ever encoded; the server does that culling.
 *
 *   header  u8 type, u8 reserved, u16 youId, u32 timeMs, u16 snakeCount
 *   snake   u16 id, u8 flags, u8 skin, u8 radius*4, u8 pointCount,
 *           u16 score, i16 headX, i16 headY, u16 angle, then points as i16 x,y
 *   food    u16 addCount, then u32 id, i16 x, i16 y, u8 hue/2, u8 value
 *           u16 dropCount, then u32 id
 *
 * Pellets are sent as a delta because they barely move: each client is told
 * once when a pellet enters its view and once when it leaves or is eaten.
 * Pellet radius and pulse phase are derived from value and position on the
 * client, so they cost no bandwidth at all.
 */

const Protocol = {
  SNAPSHOT: 1,

  // Bodies are decimated to at most this many points and smoothed back out on
  // the client, which bounds per-snake cost regardless of length.
  MAX_BODY_POINTS: 110,
  ANGLE_SCALE: 65536 / TAU,

  FLAG_BOOSTING: 1,
  FLAG_INVINCIBLE: 2,
  FLAG_HUMAN: 4,
  FLAG_YOU: 8,

  SKIN_KEYS: Object.keys(SKINS),

  skinIndex(key) {
    const i = Protocol.SKIN_KEYS.indexOf(key);
    return i < 0 ? 0 : i;
  },

  skinKey(index) {
    return Protocol.SKIN_KEYS[index] || Protocol.SKIN_KEYS[0];
  },

  bodyStride(segN) {
    return Math.max(2, Math.ceil(segN / Protocol.MAX_BODY_POINTS));
  },

  /* Worst-case byte size, used to size the server's scratch buffer once. */
  maxSize(snakeCount, foodCount) {
    return 10 + snakeCount * (14 + Protocol.MAX_BODY_POINTS * 4) + 4 + foodCount * 10 + foodCount * 4;
  },

  /*
   * snakes: [{ snake, id, human, you }] already culled to the receiver's view.
   * added:  pellets that just came into view. dropped: pellet ids to forget.
   * Returns the number of bytes written to dv.
   */
  encodeSnapshot(dv, timeMs, youId, snakes, added, dropped) {
    let o = 0;
    dv.setUint8(o, Protocol.SNAPSHOT); o += 1;
    dv.setUint8(o, 0); o += 1;
    dv.setUint16(o, youId, true); o += 2;
    dv.setUint32(o, timeMs >>> 0, true); o += 4;
    dv.setUint16(o, snakes.length, true); o += 2;

    for (const entry of snakes) {
      const s = entry.snake;
      let flags = 0;
      if (s.boosting) flags |= Protocol.FLAG_BOOSTING;
      if (s.invincible) flags |= Protocol.FLAG_INVINCIBLE;
      if (entry.human) flags |= Protocol.FLAG_HUMAN;
      if (entry.you) flags |= Protocol.FLAG_YOU;

      const stride = Protocol.bodyStride(s.segN);
      let count = 0;
      for (let i = 0; i < s.segN; i += stride) count++;

      dv.setUint16(o, entry.id, true); o += 2;
      dv.setUint8(o, flags); o += 1;
      dv.setUint8(o, Protocol.skinIndex(s.skinName)); o += 1;
      dv.setUint8(o, Math.min(255, Math.round(s.radius * 4))); o += 1;
      dv.setUint8(o, count); o += 1;
      dv.setUint16(o, Math.min(65535, Math.round(s.score)), true); o += 2;
      dv.setInt16(o, Math.round(s.x), true); o += 2;
      dv.setInt16(o, Math.round(s.y), true); o += 2;
      let a = s.angle % TAU;
      if (a < 0) a += TAU;
      dv.setUint16(o, Math.round(a * Protocol.ANGLE_SCALE) & 0xffff, true); o += 2;

      for (let i = 0; i < s.segN; i += stride) {
        dv.setInt16(o, Math.round(s.segX[i]), true); o += 2;
        dv.setInt16(o, Math.round(s.segY[i]), true); o += 2;
      }
    }

    dv.setUint16(o, added.length, true); o += 2;
    for (const f of added) {
      dv.setUint32(o, f.id, true); o += 4;
      dv.setInt16(o, Math.round(f.x), true); o += 2;
      dv.setInt16(o, Math.round(f.y), true); o += 2;
      dv.setUint8(o, (f.hue >> 1) & 0xff); o += 1;
      dv.setUint8(o, Math.min(255, f.value)); o += 1;
    }

    dv.setUint16(o, dropped.length, true); o += 2;
    for (const id of dropped) {
      dv.setUint32(o, id, true); o += 4;
    }
    return o;
  },

  decodeSnapshot(buffer) {
    const dv = new DataView(buffer);
    let o = 0;
    const type = dv.getUint8(o); o += 1;
    if (type !== Protocol.SNAPSHOT) return null;
    o += 1;
    const youId = dv.getUint16(o, true); o += 2;
    const time = dv.getUint32(o, true); o += 4;
    const snakeCount = dv.getUint16(o, true); o += 2;

    const snakes = [];
    for (let n = 0; n < snakeCount; n++) {
      const id = dv.getUint16(o, true); o += 2;
      const flags = dv.getUint8(o); o += 1;
      const skinIdx = dv.getUint8(o); o += 1;
      const radius = dv.getUint8(o) / 4; o += 1;
      const count = dv.getUint8(o); o += 1;
      const score = dv.getUint16(o, true); o += 2;
      const x = dv.getInt16(o, true); o += 2;
      const y = dv.getInt16(o, true); o += 2;
      const angle = dv.getUint16(o, true) / Protocol.ANGLE_SCALE; o += 2;

      const px = new Float32Array(count);
      const py = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        px[i] = dv.getInt16(o, true); o += 2;
        py[i] = dv.getInt16(o, true); o += 2;
      }

      snakes.push({
        id, x, y, angle, score, radius,
        skinName: Protocol.skinKey(skinIdx),
        boosting: !!(flags & Protocol.FLAG_BOOSTING),
        invincible: !!(flags & Protocol.FLAG_INVINCIBLE),
        human: !!(flags & Protocol.FLAG_HUMAN),
        you: !!(flags & Protocol.FLAG_YOU),
        px, py, n: count,
      });
    }

    const addCount = dv.getUint16(o, true); o += 2;
    const added = new Array(addCount);
    for (let i = 0; i < addCount; i++) {
      const id = dv.getUint32(o, true); o += 4;
      const x = dv.getInt16(o, true); o += 2;
      const y = dv.getInt16(o, true); o += 2;
      const hue = dv.getUint8(o) * 2; o += 1;
      const value = dv.getUint8(o); o += 1;
      added[i] = {
        id, x, y, hue, value,
        r: lerp(CONFIG.FOOD_MIN_R, CONFIG.FOOD_MAX_R, clamp((value - 1) / 8, 0, 1)),
        // Stable per-position phase keeps the pulse from resetting on arrival.
        phase: ((x * 13 + y * 7) % 628 + 628) % 628 / 100,
        gone: false,
      };
    }

    const dropCount = dv.getUint16(o, true); o += 2;
    const dropped = new Array(dropCount);
    for (let i = 0; i < dropCount; i++) {
      dropped[i] = dv.getUint32(o, true); o += 4;
    }

    return { time, youId, snakes, added, dropped };
  },
};
