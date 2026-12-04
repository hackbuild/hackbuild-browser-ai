import { describe, expect, test } from "vitest";
import { activeLore, compileLore, type CharacterBook } from "@hackbuild/character";

// a seeded mulberry32, so a failing case can be replayed
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)] as T;

// the native engine is the reference on patterns that cannot blow up
const agree = (src: string, flags: string, texts: string[]) => {
  const m = compileLore(src, flags);
  expect(m, `${src} /${flags}`).not.toBeNull();
  for (const t of texts) expect(m?.test(t), `/${src}/${flags} on ${JSON.stringify(t)}`).toBe(new RegExp(src, flags).test(t));
};

const CHARS = ["a", "b", "c", "A", "B", "x", "y", "1", "7", " ", "\n", "-", ".", "_", "é", "É", "ſ", "K", "k", "K", "s", "S", "\uD835\uDC00", "ß", "\u0130", "\u0131", "i", "I", "\u03c2", "\u03c3", "\u03a3"];
const texts = (r: () => number, n: number, len: number) => Array.from({ length: n }, () => Array.from({ length: Math.floor(r() * len) }, () => pick(r, CHARS)).join(""));

describe("lore regex", () => {
  test("agrees with the native engine on the keys cards use", () => {
    const r = rng(1);
    const KEYS = [
      "ice\\s+floe", "\\b(cat|dog)s?\\b", "^hello", "world$", "colou?r", "[A-Z][a-z]+ville", "\\d{2,4}", "(?:red|blue) (dragon|knight)",
      "a.c", "x{3}", "(a|ab)(c|bcd)(d*)", "[^aeiou]{3}", "\\bthe\\b", "\\Bing\\b", "é", "[à-ÿ]+", "\\u00e9", "(?<name>bob)", "a{2,}",
      "\\w+@\\w+\\.com", "foo|bar|baz", "^$", "", "a*", "\\s*", "[\\d\\s]+", "[a\\-z]", "[-a]", "[a-]", "\\.", "\\/", ".", "line\\nbreak",
      "k", "s", "K", "\\x41", "[\\w-]+", "a{0}", "a{1,1}b", "(a*)*b", "a+?b", "(?:ab){2,3}", "\\u{1D400}", "\uD835\uDC00", "[\uD835\uDC00]", "^.$", "ß",
    ];
    const T = [...texts(r, 120, 14), "the cat sat", "dogs and cats", "ice  floe", "Smithville", "colour", "red knight", "bob", "a@b.com", "line\nbreak", "thinking", "ing", ""];
    for (const k of KEYS) {
      for (const f of ["", "i", "m", "s", "iu", "im", "y", "g", "u", "ius"]) {
        let ok = true;
        try {
          new RegExp(k, f);
        } catch {
          ok = false;
        }
        if (ok) agree(k, f, T);
      }
    }
  });

  test("agrees on 3000 random small patterns", () => {
    const r = rng(7);
    const ATOMS = ["a", "b", "x", ".", "[ab]", "[^a]", "[a-c]", "\\d", "\\w", "\\s", "\\W", "\\b", "\\B", "^", "$", "A", "é", "k"];
    const gen = (d: number): string => {
      const k = r();
      if (d > 2 || k < 0.45) {
        const a = pick(r, ATOMS);
        const q = pick(r, ["", "", "", "*", "+", "?", "{2}", "{1,3}", "{0,}", "*?", "+?"]);
        return "^$\\b\\B".includes(a) && a.length <= 2 ? a : a + q;
      }
      if (k < 0.7) return gen(d + 1) + gen(d + 1);
      if (k < 0.85) return "(" + gen(d + 1) + "|" + gen(d + 1) + ")" + pick(r, ["", "*", "+", "?", "{1,2}"]);
      return "(?:" + gen(d + 1) + ")" + pick(r, ["", "*", "+", "?"]);
    };
    const T = texts(r, 40, 10);
    let n = 0;
    for (let k = 0; k < 3000; k++) {
      const src = gen(0);
      const f = pick(r, ["", "i", "m", "s", "u", "iu", "y"]);
      try {
        new RegExp(src, f);
      } catch {
        continue;
      }
      agree(src, f, T);
      n++;
    }
    expect(n).toBeGreaterThan(2500);
  });

  test("patterns that stall a backtracking engine run in linear time", () => {
    const bad: [string, string][] = [
      ["(a+)+$", "a".repeat(20000) + "b"],
      ["(x+x+)+y", "x".repeat(20000)],
      ["(a|aa)+$", "a".repeat(20000) + "!"],
      ["(\\w*)*@", "w".repeat(20000)],
      ["^(([a-z])+.)+[A-Z]([a-z])+$", "a".repeat(20000) + "!"],
    ];
    for (const [src, text] of bad) {
      const m = compileLore(src, "i");
      const t0 = performance.now();
      expect(m?.test(text)).toBe(false);
      // a backtracking engine takes longer than the age of the universe on these; this budget is generous for a slow machine
      expect(performance.now() - t0, src).toBeLessThan(5000);
    }
  });

  test("case insensitive classes and rare folds agree with the engine (review cases)", () => {
    const cases: [string, string, string][] = [
      ["ß", "i", "\u1E9E"], ["[ß]", "i", "\u1E9E"], ["\u03c9", "i", "\u2126"], ["\u00e5", "i", "\u212B"], ["[\u00b5]", "i", "\u03bc"],
      ["[\u03c2]", "i", "\u03c3"], ["[\u03c2]", "i", "\u03a3"], ["[\u212A]", "iu", "k"], ["[\u017f]", "iu", "s"], ["[\u2126]", "iu", "\u03c9"],
      ["\u0390", "iu", "\u1FD3"], ["[\u0390]", "iu", "\u1FD3"], ["\u1FD3", "iu", "\u0390"], ["\uFB05", "iu", "\uFB06"], ["i", "iu", "\u0131"], ["[\w-]", "iu", "\u0130"],
    ];
    for (const [src, f, t] of cases) {
      const text = JSON.parse(`"${t}"`) as string;
      expect(compileLore(src, f)?.test(text), `/${src}/${f} on ${t}`).toBe(new RegExp(src, f).test(text));
    }
  });

  test("keys that cost steps without states, or too many states, are refused at once", () => {
    for (const src of ["(?:){1000000000}a", "(?:(?:a{0}){1000000000}){1000000000}", "(?:a?){600}a{600}", "[a-z]{1001}", "(".repeat(100000) + "a" + ")".repeat(100000)]) {
      const t0 = performance.now();
      expect(compileLore(src, "i")).toBeNull();
      expect(performance.now() - t0, src.slice(0, 30)).toBeLessThan(1000);
    }
    // the largest accepted keys stay quick on a long text with no match: about 1000 live states for 20,000 characters
    const t = ("q".repeat(990) + "!").repeat(21).slice(0, 20000);
    for (const src of ["[a-z]{995}", "q{995}"]) {
      const m = compileLore(src, "i");
      const t0 = performance.now();
      expect(m?.test(t)).toBe(false);
      expect(performance.now() - t0, src).toBeLessThan(5000);
    }
  });

  test("backreferences, lookaround, the v flag and oversized keys match nothing", () => {
    for (const [src, f] of [["(a)\\1", ""], ["a(?=b)", ""], ["a(?!b)", ""], ["(?<=a)b", ""], ["(?<!a)b", ""], ["[a]", "v"], ["(?<n>a)\\k<n>", ""], ["a{1000}{1000}", ""], ["(", ""], ["a", "q"], ["a", "ii"]] as const) {
      expect(compileLore(src, f), `/${src}/${f}`).toBeNull();
    }
  });

  test("activeLore matches regex keys through it, and a hostile key cannot stall", () => {
    const book: CharacterBook = {
      entries: [
        { keys: ["/(a+)+$/"], content: "hostile", extensions: {}, enabled: true, insertion_order: 1, use_regex: true },
        { keys: ["/ice\\s+floe/"], content: "ice", extensions: {}, enabled: true, insertion_order: 2, use_regex: true },
        { keys: ["/cat(?=s)/"], content: "lookahead", extensions: {}, enabled: true, insertion_order: 3, use_regex: true },
      ],
      extensions: {},
    };
    const t0 = performance.now();
    expect(activeLore(book, "a".repeat(30000) + "! an ice   floe and cats").map((e) => e.content)).toEqual(["ice"]);
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});
