/**
 * A linear time matcher for the JavaScript regular expressions lorebook
 * keys use. Cards come from strangers, and a pattern such as `(a+)+$` makes
 * a backtracking engine run for minutes on a short chat. This one compiles
 * the pattern to a Thompson NFA and runs it as a Pike VM: time grows with
 * the text length times the pattern size, never exponentially.
 *
 * Supported: literals and escapes, `.`, classes with ranges and negation,
 * `\d \w \s \D \W \S`, `^ $ \b \B`, groups (capturing, `(?:...)`, named),
 * alternation, `* + ? {n} {n,} {n,m}` and their lazy forms, and the flags
 * i, m, s, u, g and y (g is ignored, y anchors at the start, as a fresh
 * RegExp's `test` does). Backreferences, lookaround and the v flag are not
 * supported: `compileLore` returns null for them, and the key matches
 * nothing.
 */

type Pred = (c: number) => boolean;
type Node =
  | { t: "char"; p: Pred }
  | { t: "cat"; a: Node[] }
  | { t: "alt"; a: Node[] }
  | { t: "rep"; n: Node; min: number; max: number }
  | { t: "bol" }
  | { t: "eol" }
  | { t: "wb"; neg: boolean }
  | { t: "empty" };

type Inst =
  | { op: "char"; p: Pred; x: number }
  | { op: "split"; x: number; y: number }
  | { op: "jmp"; x: number }
  | { op: "assert"; k: "bol" | "eol" | "wb" | "nwb"; x: number }
  | { op: "match" };

/** The most NFA states a key may compile to; larger keys match nothing. */
const MAX_STATES = 20000;

class Unsupported extends Error {}

const isWord = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
// with u and i together, the word characters also take the two that case fold into them: long s and the Kelvin sign
const isWordUI = (c: number) => isWord(c) || c === 0x17f || c === 0x212a;
const isDigit = (c: number) => c >= 48 && c <= 57;
// ECMAScript WhiteSpace and LineTerminator
const SPACE = new Set([9, 10, 11, 12, 13, 32, 160, 5760, 8232, 8233, 8239, 8287, 12288, 65279]);
const isSpace = (c: number) => SPACE.has(c) || (c >= 8192 && c <= 8202);
const isLine = (c: number) => c === 10 || c === 13 || c === 8232 || c === 8233;

const one = (s: string) => ([...s].length === 1 ? (s.codePointAt(0) as number) : -1);
// simple case folding, as the u flag uses: the lower case of the upper case, single code points
// only; the dotted and dotless Turkish i fold to themselves
function fold(c: number): number {
  if (c === 0x130 || c === 0x131) return c;
  const u = one(String.fromCodePoint(c).toUpperCase());
  const l = one(String.fromCodePoint(u < 0 ? c : u).toLowerCase());
  return l < 0 ? c : l;
}
// a code point and the code points it matches under the i flag. Without u, as in the ECMAScript
// Canonicalize step, case is compared on the upper case form and never crosses between ASCII
// and the rest; with u, on the simple case fold
function caseVariants(c: number, unicode: boolean): number[] {
  const s = String.fromCodePoint(c);
  const out = new Set([c]);
  const cands = [one(s.toLowerCase()), one(s.toUpperCase())];
  if (unicode) {
    const f = fold(c);
    for (const v of [...cands, f]) if (v >= 0 && fold(v) === f) out.add(v);
  } else for (const v of cands) if (v >= 0 && c < 128 === v < 128) out.add(v);
  return [...out];
}

class Parser {
  private i = 0;
  constructor(
    private readonly src: string,
    private readonly ci: boolean,
    private readonly dotAll: boolean,
    private readonly unicode: boolean,
  ) {}
  parse(): Node {
    const n = this.alt();
    if (this.i < this.src.length) throw new Unsupported("unbalanced )");
    return n;
  }
  private peek(): string {
    return this.src[this.i] ?? "";
  }
  private alt(): Node {
    const a = [this.cat()];
    while (this.peek() === "|") {
      this.i++;
      a.push(this.cat());
    }
    return a.length === 1 ? (a[0] as Node) : { t: "alt", a };
  }
  private cat(): Node {
    const a: Node[] = [];
    while (this.i < this.src.length && this.peek() !== "|" && this.peek() !== ")") a.push(this.quant());
    return a.length === 1 ? (a[0] as Node) : a.length ? { t: "cat", a } : { t: "empty" };
  }
  private quant(): Node {
    let n = this.atom();
    for (;;) {
      const c = this.peek();
      let min: number, max: number;
      if (c === "*") [min, max] = [0, Infinity];
      else if (c === "+") [min, max] = [1, Infinity];
      else if (c === "?") [min, max] = [0, 1];
      else if (c === "{") {
        const m = /^\{(\d+)(,(\d*))?\}/.exec(this.src.slice(this.i));
        if (!m) {
          if (this.unicode) throw new Unsupported("lone {");
          return n;
        }
        min = Number(m[1]);
        max = m[2] === undefined ? min : m[3] === "" ? Infinity : Number(m[3]);
        if (max < min) throw new Unsupported("range out of order");
        this.i += m[0].length - 1;
      } else return n;
      if (n.t === "bol" || n.t === "eol" || n.t === "wb") throw new Unsupported("quantified assertion");
      this.i++;
      if (this.peek() === "?") this.i++; // lazy: the same set of matches for test()
      n = { t: "rep", n, min, max };
    }
  }
  private atom(): Node {
    const c = this.peek();
    this.i++;
    if (c === "(") {
      if (this.src.startsWith("?:", this.i)) this.i += 2;
      else if (this.src.startsWith("?<", this.i) && !"=!".includes(this.src[this.i + 2] ?? "")) {
        const end = this.src.indexOf(">", this.i);
        if (end < 0) throw new Unsupported("group name");
        this.i = end + 1;
      } else if (this.peek() === "?") throw new Unsupported("lookaround");
      const n = this.alt();
      if (this.peek() !== ")") throw new Unsupported("unclosed (");
      this.i++;
      // a group around an assertion may be quantified, so it stays a group
      return n.t === "bol" || n.t === "eol" || n.t === "wb" ? { t: "cat", a: [n] } : n;
    }
    if (c === "^") return { t: "bol" };
    if (c === "$") return { t: "eol" };
    if (c === ".") return { t: "char", p: this.dotAll ? () => true : (x) => !isLine(x) };
    if (c === "[") return this.cls();
    if (c === "\\") return this.escape();
    if (c === ")" || c === "*" || c === "+" || c === "?") throw new Unsupported("nothing to repeat");
    if ((c === "]" || c === "}" || c === "{") && this.unicode) throw new Unsupported("lone bracket");
    this.i--;
    const cp = this.unicode ? (this.src.codePointAt(this.i) as number) : this.src.charCodeAt(this.i);
    this.i += cp > 0xffff && this.unicode ? 2 : 1;
    return this.lit(cp);
  }
  private lit(cp: number): Node {
    if (!this.ci) return { t: "char", p: (x) => x === cp };
    const u = this.unicode;
    const v = caseVariants(cp, u);
    return { t: "char", p: (x) => v.includes(x) || caseVariants(x, u).some((y) => v.includes(y)) };
  }
  // the escape after a backslash, as a class item: a predicate or one code point
  private escItem(inClass: boolean): Pred | number {
    const word = this.unicode && this.ci ? isWordUI : isWord;
    const c = this.peek();
    this.i++;
    switch (c) {
      case "d": return isDigit;
      case "D": return (x) => !isDigit(x);
      case "w": return word;
      case "W": return (x) => !word(x);
      case "s": return isSpace;
      case "S": return (x) => !isSpace(x);
      case "n": return 10;
      case "r": return 13;
      case "t": return 9;
      case "v": return 11;
      case "f": return 12;
      case "0": if (isDigit(this.src.charCodeAt(this.i))) throw new Unsupported("octal"); return 0;
      case "b": if (inClass) return 8; break;
      case "c": {
        const l = this.src.charCodeAt(this.i);
        if ((l >= 65 && l <= 90) || (l >= 97 && l <= 122) || (inClass && !this.unicode && (isDigit(l) || l === 95))) { this.i++; return l % 32; }
        if (this.unicode) throw new Unsupported("\\c");
        // Annex B: a backslash before a c that starts no control escape is itself
        this.i--;
        return 92;
      }
      case "x": {
        const m = /^[0-9a-fA-F]{2}/.exec(this.src.slice(this.i));
        if (!m) {
          if (this.unicode) throw new Unsupported("\\x");
          return 120;
        }
        this.i += 2;
        return parseInt(m[0], 16);
      }
      case "u": {
        const b = /^\{([0-9a-fA-F]{1,6})\}/.exec(this.src.slice(this.i));
        if (b && this.unicode) { this.i += b[0].length; return parseInt(b[1] as string, 16); }
        const m = /^[0-9a-fA-F]{4}/.exec(this.src.slice(this.i));
        if (!m) {
          if (this.unicode) throw new Unsupported("\\u");
          return 117;
        }
        this.i += 4;
        const hi = parseInt(m[0], 16);
        // with u, an escaped surrogate pair is one code point
        const lo = /^\\u([dD][c-fC-F][0-9a-fA-F]{2})/.exec(this.src.slice(this.i));
        if (this.unicode && hi >= 0xd800 && hi <= 0xdbff && lo) {
          this.i += 6;
          return (hi - 0xd800) * 0x400 + (parseInt(lo[1] as string, 16) - 0xdc00) + 0x10000;
        }
        return hi;
      }
      case "": throw new Unsupported("trailing backslash");
    }
    if (/[1-9k]/.test(c) || c === "p" || c === "P") throw new Unsupported("backreference or property");
    if (this.unicode && !/[$^\\.*+?()[\]{}|/-]/.test(c)) throw new Unsupported("identity escape");
    return c.codePointAt(0) as number;
  }
  private escape(): Node {
    const c = this.peek();
    if (c === "b" || c === "B") { this.i++; return { t: "wb", neg: c === "B" }; }
    const e = this.escItem(false);
    return typeof e === "number" ? this.lit(e) : { t: "char", p: e };
  }
  private clsAtom(): Pred | number {
    const c = this.peek();
    if (c === "\\") { this.i++; return this.escItem(true); }
    const cp = this.unicode ? (this.src.codePointAt(this.i) as number) : this.src.charCodeAt(this.i);
    this.i += cp > 0xffff && this.unicode ? 2 : 1;
    return cp;
  }
  private cls(): Node {
    const neg = this.peek() === "^";
    if (neg) this.i++;
    const items: Pred[] = [];
    while (this.peek() !== "]") {
      if (this.i >= this.src.length) throw new Unsupported("unclosed [");
      const a = this.clsAtom();
      if (this.peek() === "-" && this.src[this.i + 1] !== "]" && this.i + 1 < this.src.length) {
        this.i++;
        const b = this.clsAtom();
        if (typeof a !== "number" || typeof b !== "number") {
          if (this.unicode) throw new Unsupported("class range");
          items.push(typeof a === "number" ? (x) => x === a : a, (x) => x === 45, typeof b === "number" ? (x) => x === b : b);
          continue;
        }
        if (b < a) throw new Unsupported("class range out of order");
        items.push((x) => x >= a && x <= b);
      } else items.push(typeof a === "number" ? (x) => x === a : a);
    }
    this.i++;
    const any = (x: number) => items.some((p) => p(x));
    const u = this.unicode;
    const hit = this.ci ? (x: number) => caseVariants(x, u).some(any) : any;
    return { t: "char", p: neg ? (x) => !hit(x) : hit };
  }
}

function compile(root: Node): Inst[] {
  const prog: Inst[] = [];
  const emit = (i: Inst) => {
    if (prog.length >= MAX_STATES) throw new Unsupported("too large");
    prog.push(i);
    return prog.length - 1;
  };
  // code is laid out in order, so what follows a char or an assertion is the next instruction;
  // splits and jumps out of a branch or a loop are filled in once their target exists
  const gen = (n: Node): void => {
    switch (n.t) {
      case "empty":
        return;
      case "char":
        emit({ op: "char", p: n.p, x: prog.length + 1 });
        return;
      case "bol":
      case "eol":
        emit({ op: "assert", k: n.t, x: prog.length + 1 });
        return;
      case "wb":
        emit({ op: "assert", k: n.neg ? "nwb" : "wb", x: prog.length + 1 });
        return;
      case "cat":
        for (const c of n.a) gen(c);
        return;
      case "alt": {
        // split L1, next; L1: a; jmp end; next: split ... ; last: b
        const jumps: number[] = [];
        n.a.forEach((c, k) => {
          if (k < n.a.length - 1) {
            const s = emit({ op: "split", x: prog.length + 1, y: -2 });
            gen(c);
            jumps.push(emit({ op: "jmp", x: -2 }));
            (prog[s] as { y: number }).y = prog.length;
          } else gen(c);
        });
        for (const j of jumps) (prog[j] as { x: number }).x = prog.length;
        return;
      }
      case "rep": {
        for (let k = 0; k < n.min; k++) gen(n.n);
        if (n.max === Infinity) {
          // L: split body, end; body; jmp L
          const s = emit({ op: "split", x: prog.length + 1, y: -2 });
          gen(n.n);
          emit({ op: "jmp", x: s });
          (prog[s] as { y: number }).y = prog.length;
        } else {
          const outs: number[] = [];
          for (let k = n.min; k < n.max; k++) {
            outs.push(emit({ op: "split", x: prog.length + 1, y: -2 }));
            gen(n.n);
          }
          for (const s of outs) (prog[s] as { y: number }).y = prog.length;
        }
        return;
      }
    }
  };
  gen(root);
  emit({ op: "match" });
  return prog;
}

/** A compiled lorebook key. */
export interface LoreMatcher {
  test(text: string): boolean;
}

/**
 * Compiles `source` with `flags` for linear time matching, or null when the
 * pattern uses something this matcher does not support (backreferences,
 * lookaround, the v flag) or is invalid.
 */
export function compileLore(source: string, flags = ""): LoreMatcher | null {
  if (/[^gimsuyd]/.test(flags) || new Set(flags).size !== flags.length) return null;
  const f = (k: string) => flags.includes(k);
  let prog: Inst[];
  try {
    // the native parser still rejects what is invalid; its object is never run
    new RegExp(source, flags);
    prog = compile(new Parser(source, f("i"), f("s"), f("u")).parse());
  } catch {
    return null;
  }
  const multiline = f("m"), unicode = f("u"), sticky = f("y");
  const word = unicode && f("i") ? isWordUI : isWord;
  return {
    test(text: string): boolean {
      const cs: number[] = [];
      if (unicode) for (const ch of text) cs.push(ch.codePointAt(0) as number);
      else for (let k = 0; k < text.length; k++) cs.push(text.charCodeAt(k));
      const n = cs.length;
      const at = (k: number) => (k >= 0 && k < n ? (cs[k] as number) : -1);
      const ok = (kind: string, pos: number) => {
        const prev = at(pos - 1), cur = at(pos);
        if (kind === "bol") return pos === 0 || (multiline && isLine(prev));
        if (kind === "eol") return pos === n || (multiline && isLine(cur));
        const b = (prev >= 0 && word(prev)) !== (cur >= 0 && word(cur));
        return kind === "wb" ? b : !b;
      };
      let clist: number[] = [];
      let nlist: number[] = [];
      const mark = new Int32Array(prog.length).fill(-1);
      // adds pc and its epsilon closure at position pos; true on reaching match
      const add = (list: number[], pc0: number, pos: number): boolean => {
        const stack = [pc0];
        while (stack.length) {
          const pc = stack.pop() as number;
          if (mark[pc] === pos) continue;
          mark[pc] = pos;
          const ins = prog[pc] as Inst;
          if (ins.op === "match") return true;
          if (ins.op === "jmp") stack.push(ins.x);
          else if (ins.op === "split") stack.push(ins.y, ins.x);
          else if (ins.op === "assert") {
            if (ok(ins.k, pos)) stack.push(ins.x);
          } else list.push(pc);
        }
        return false;
      };
      for (let pos = 0; ; pos++) {
        // a new attempt starts at every position (only the first when sticky)
        if ((pos === 0 || !sticky) && add(clist, 0, pos)) return true;
        if (pos === n) return false;
        if (!clist.length) {
          if (sticky) return false;
          continue;
        }
        const c = cs[pos] as number;
        for (const pc of clist) {
          const ins = prog[pc] as Extract<Inst, { op: "char" }>;
          if (ins.p(c) && add(nlist, ins.x, pos + 1)) return true;
        }
        [clist, nlist] = [nlist, clist];
        nlist.length = 0;
      }
      return false;
    },
  };
}
