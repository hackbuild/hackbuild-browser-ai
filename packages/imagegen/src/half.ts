/** Half float conversion at the graph edge, for exports with fp16 inputs and outputs. */

/** Float32 to IEEE 754 half bits, round to nearest even. */
export function toHalf(f: ArrayLike<number>): Uint16Array {
  const out = new Uint16Array(f.length);
  const b = new Float32Array(1);
  const u = new Uint32Array(b.buffer);
  for (let i = 0; i < f.length; i++) {
    b[0] = f[i]!;
    const x = u[0]!;
    const sign = (x >>> 16) & 0x8000;
    const exp = (x >>> 23) & 0xff;
    let mant = x & 0x7fffff;
    if (exp === 0xff) {
      out[i] = sign | 0x7c00 | (mant ? 0x200 : 0);
      continue;
    }
    const e = exp - 127 + 15;
    if (e >= 31) {
      out[i] = sign | 0x7c00;
      continue;
    }
    if (e <= 0) {
      if (e < -10) {
        out[i] = sign;
        continue;
      }
      mant |= 0x800000;
      const shift = 14 - e;
      let h = mant >>> shift;
      const rem = mant & ((1 << shift) - 1);
      const half = 1 << (shift - 1);
      if (rem > half || (rem === half && h & 1)) h++;
      out[i] = sign | h;
      continue;
    }
    let h = (e << 10) | (mant >>> 13);
    const rem = mant & 0x1fff;
    if (rem > 0x1000 || (rem === 0x1000 && h & 1)) h++;
    out[i] = sign | h;
  }
  return out;
}

/** IEEE 754 half bits to float32. */
export function fromHalf(h: ArrayLike<number>): Float32Array {
  const out = new Float32Array(h.length);
  for (let i = 0; i < h.length; i++) {
    const v = h[i]!;
    const s = v & 0x8000 ? -1 : 1;
    const e = (v >>> 10) & 0x1f;
    const m = v & 0x3ff;
    out[i] = e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
  }
  return out;
}

type Out = { data: ArrayLike<number>; dims?: readonly number[]; type?: string };

/**
 * An output's floats. onnxruntime-web gives a float16 output as a
 * Float16Array of real values where the browser has one, and as Uint16Array
 * half bits where it does not; only the bits are decoded.
 */
export function floatsOf(t: Out): Float32Array {
  const F16 = (globalThis as { Float16Array?: abstract new (...a: never[]) => ArrayLike<number> }).Float16Array;
  if (F16 && t.data instanceof F16) return Float32Array.from(t.data);
  if (t.data instanceof Uint16Array) return fromHalf(t.data);
  return Float32Array.from(t.data);
}
