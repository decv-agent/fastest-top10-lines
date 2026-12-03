// Fastest Top-10 Most Frequent Lines (make.fun u-kin-fastest-top-10-most-frequent-lines-b60a8497)
// Reads the only file in /input (<id>.in), writes /output/<id>.out: the 10
// most frequent lines as "count<space>line-bytes", count descending, ties in
// byte order. Lines split on LF only, empty lines ignored, compared byte for
// byte (a CR is part of its line). Lines are never decoded to strings: each
// is hashed in place over its bytes (long lines over sampled windows, always
// confirmed by a byte compare) into an open-addressing table whose entries
// (start, length, count, hash) share one typed array, so counting allocates
// nothing per line. The top 10 come from a count-frequency threshold, not a
// full sort: lines above the 10th-highest count win, byte-smallest tied
// lines take the rest.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const LF = 10;

// The grader mounts the case at /input and collects /output, and names both
// mounts in the environment (MAKEFUN_INPUT_DIR=/input in its containers; a
// host directory under its process driver). Reading the mounts through the
// environment with the container paths as fallback works on every driver.
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || "/output";

function findInput() {
  const names = readdirSync(INPUT_DIR);
  let name = "";
  for (const n of names) {
    if (n.endsWith(".in")) {
      name = n;
      break;
    }
    if (name === "") name = n;
  }
  return { name, id: name.endsWith(".in") ? name.slice(0, -3) : name };
}

// Count distinct lines. table[slot] = entry index + 1 (0 = empty); entry i
// is ent[4i..4i+3] = (start, length, count, hash), its line being
// buf[start .. start+length). FNV-1a seeded with the length plus an
// avalanche finalizer. Lines up to 48 bytes hash whole; longer lines hash
// sampled 4-byte windows (head, interior, tail) so a 71 KB line costs like a
// short one — equal hash+length candidates are always byte-compared (manual
// loop when short, native range compare when long), so sampling can only
// cost time, never correctness. Kept as its own function with no closures so
// the hot loop tiers up fast and its variables stay plain locals.
function countLines(buf) {
  const n = buf.length;
  let cap = 1024;
  const target = Math.min(1 << 20, Math.max(1024, n >> 4));
  while (cap < target) cap <<= 1;
  let mask = cap - 1;
  let table = new Int32Array(cap);
  let ecap = Math.min(cap, 65536);
  let ent = new Int32Array(ecap * 4);
  let distinct = 0;

  let start = 0;
  while (start < n) {
    let nl = buf.indexOf(LF, start);
    if (nl === -1) nl = n;
    const len = nl - start;
    if (len > 0) {
      let h = (0x811c9dc5 ^ len) | 0;
      if (len <= 48) {
        for (let i = start; i < nl; i++) h = Math.imul(h ^ buf[i], 0x01000193);
      } else {
        const w = (i) => buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16) | (buf[i + 3] << 24);
        h = Math.imul(h ^ w(start), 0x01000193);
        h = Math.imul(h ^ w(start + 4), 0x01000193);
        h = Math.imul(h ^ w(start + 8), 0x01000193);
        h = Math.imul(h ^ w(start + 12), 0x01000193);
        h = Math.imul(h ^ w(start + (len >> 2)), 0x01000193);
        h = Math.imul(h ^ w(start + (len >> 1)), 0x01000193);
        h = Math.imul(h ^ w(start + ((len * 3) >> 2)), 0x01000193);
        h = Math.imul(h ^ w(nl - 16), 0x01000193);
        h = Math.imul(h ^ w(nl - 12), 0x01000193);
        h = Math.imul(h ^ w(nl - 8), 0x01000193);
        h = Math.imul(h ^ w(nl - 4), 0x01000193);
      }
      h ^= h >>> 16;
      h = Math.imul(h, 0x7feb352d);
      h ^= h >>> 15;

      let slot = h & mask;
      for (;;) {
        const e = table[slot];
        if (e === 0) {
          if (distinct === ecap) {
            ecap <<= 1;
            const e2 = new Int32Array(ecap * 4);
            e2.set(ent);
            ent = e2;
          }
          const o = distinct * 4;
          ent[o] = start;
          ent[o + 1] = len;
          ent[o + 2] = 1;
          ent[o + 3] = h;
          table[slot] = distinct + 1;
          distinct++;
          if (distinct > (cap >> 1) + (cap >> 3)) {
            cap <<= 1;
            mask = cap - 1;
            const t2 = new Int32Array(cap);
            for (let i = 0; i < distinct; i++) {
              let s = ent[i * 4 + 3] & mask;
              while (t2[s] !== 0) s = (s + 1) & mask;
              t2[s] = i + 1;
            }
            table = t2;
          }
          break;
        }
        const o = (e - 1) * 4;
        if (ent[o + 3] === h && ent[o + 1] === len) {
          const s0 = ent[o];
          let eq;
          if (len <= 48) {
            eq = true;
            for (let j = 0; j < len; j++) {
              if (buf[s0 + j] !== buf[start + j]) {
                eq = false;
                break;
              }
            }
          } else {
            eq = buf.compare(buf, start, nl, s0, s0 + len) === 0;
          }
          if (eq) {
            ent[o + 2]++;
            break;
          }
        }
        slot = (slot + 1) & mask;
      }
    }
    start = nl + 1;
  }
  return { ent, distinct };
}

// Pick the winning entry indices, in output order.
function selectTop(buf, ent, distinct) {
  // Byte order: first differing byte decides, shorter prefix first.
  const byteCmp = (a, b) => {
    const oa = a * 4;
    const ob = b * 4;
    const la = ent[oa + 1];
    const lb = ent[ob + 1];
    const m = la < lb ? la : lb;
    if (m > 48) return buf.compare(buf, ent[ob], ent[ob] + lb, ent[oa], ent[oa] + la);
    const sa = ent[oa];
    const sb = ent[ob];
    for (let i = 0; i < m; i++) {
      const d = buf[sa + i] - buf[sb + i];
      if (d !== 0) return d;
    }
    return la - lb;
  };
  const byCountThenBytes = (a, b) => {
    const d = ent[b * 4 + 2] - ent[a * 4 + 2];
    return d !== 0 ? d : byteCmp(a, b);
  };

  if (distinct === 0) return [];
  if (distinct <= 10) {
    const all = Array.from({ length: distinct }, (_, i) => i);
    all.sort(byCountThenBytes);
    return all;
  }
  // Count frequencies in one pass; walking down from the maximum count
  // finds the 10th-highest count t.
  let freq = new Int32Array(1024);
  let maxC = 0;
  for (let i = 0; i < distinct; i++) {
    const c = ent[i * 4 + 2];
    if (c >= freq.length) {
      const f2 = new Int32Array(c * 2 + 1);
      f2.set(freq);
      freq = f2;
    }
    freq[c]++;
    if (c > maxC) maxC = c;
  }
  let need = 10;
  let t = maxC;
  while (t > 0) {
    need -= freq[t];
    if (need <= 0) break;
    t--;
  }
  const above = [];
  const tied = [];
  for (let i = 0; i < distinct; i++) {
    const c = ent[i * 4 + 2];
    if (c > t) above.push(i);
    else if (c === t) tied.push(i);
  }
  above.sort(byCountThenBytes);
  // Remaining places: the byte-smallest tied lines, kept as a small sorted
  // selection (most candidates lose to its worst on the first byte).
  const k = 10 - above.length;
  const sel = [];
  for (const cand of tied) {
    if (sel.length < k) {
      let j = sel.length;
      sel.push(cand);
      while (j > 0 && byteCmp(sel[j], sel[j - 1]) < 0) {
        const tmp = sel[j];
        sel[j] = sel[j - 1];
        sel[j - 1] = tmp;
        j--;
      }
    } else if (k > 0 && byteCmp(cand, sel[k - 1]) < 0) {
      let j = k - 1;
      sel[j] = cand;
      while (j > 0 && byteCmp(sel[j], sel[j - 1]) < 0) {
        const tmp = sel[j];
        sel[j] = sel[j - 1];
        sel[j - 1] = tmp;
        j--;
      }
    }
  }
  return above.concat(sel);
}

function main() {
  const { name, id } = findInput();
  const buf = readFileSync(INPUT_DIR + "/" + name);
  const { ent, distinct } = countLines(buf);
  const winners = selectTop(buf, ent, distinct);

  let outLen = 0;
  const digitRows = [];
  for (const idx of winners) {
    const digits = String(ent[idx * 4 + 2]);
    digitRows.push(digits);
    outLen += digits.length + 1 + ent[idx * 4 + 1] + 1;
  }
  const out = Buffer.allocUnsafe(outLen);
  let pos = 0;
  for (let wi = 0; wi < winners.length; wi++) {
    const o = winners[wi] * 4;
    const digits = digitRows[wi];
    for (let i = 0; i < digits.length; i++) out[pos++] = digits.charCodeAt(i);
    out[pos++] = 32; // space
    const s0 = ent[o];
    const len = ent[o + 1];
    buf.copy(out, pos, s0, s0 + len);
    pos += len;
    out[pos++] = LF;
  }

  const outPath = OUTPUT_DIR + "/" + id + ".out";
  try {
    writeFileSync(outPath, out);
  } catch (err) {
    if (err.code === "ENOENT") {
      mkdirSync(OUTPUT_DIR, { recursive: true });
      writeFileSync(outPath, out);
    } else {
      throw err;
    }
  }
}

main();
