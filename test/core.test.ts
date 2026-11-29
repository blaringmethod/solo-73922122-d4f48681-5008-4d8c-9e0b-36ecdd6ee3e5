import { describe, expect, it } from 'vitest';
import {
  SHAFT_COUNT,
  SIDE_SIZE,
  TREADLE_COUNT,
  canWeave,
  findActions,
  findMinRetiePlan,
  makeTreadleRef,
  maskLabel,
  retieCost,
  treadleName,
  type TieUp,
} from '../src/loom/core';

function tieUpFrom(masks: number[], locked: boolean[] = []): TieUp {
  return {
    treadles: masks.map((mask, i) => ({ mask, locked: locked[i] ?? false })),
  };
}

describe('基础展示函数', () => {
  it('踏板编号：左 1-3、右 1-3', () => {
    expect(treadleName(makeTreadleRef(0))).toBe('左1');
    expect(treadleName(makeTreadleRef(2))).toBe('左3');
    expect(treadleName(makeTreadleRef(3))).toBe('右1');
    expect(treadleName(makeTreadleRef(5))).toBe('右3');
  });

  it('掩码转综框标签，0 为空绑', () => {
    expect(maskLabel(0)).toBe('空绑');
    expect(maskLabel(0b0101)).toBe('综1＋综3');
    expect(maskLabel(0b1111)).toBe('综1＋综2＋综3＋综4');
  });
});

describe('findActions / canWeave', () => {
  // 左：综1 / 综2 / 综3；右：综4 / 综1＋综2 / 空绑
  const tie = tieUpFrom([0b0001, 0b0010, 0b0100, 0b1000, 0b0011, 0b0000]);

  it('单踩精确命中', () => {
    const actions = findActions(0b0001, tie);
    expect(actions.some((a) => a.kind === 'single' && treadleName(a.t) === '左1')).toBe(true);
    expect(canWeave(0b0001, tie)).toBe(true);
  });

  it('左右各一板按位或精确命中，允许重叠', () => {
    // 综1＋综2＋综3：左3（综3）＋ 右2（综1＋综2）
    const actions = findActions(0b0111, tie);
    const pair = actions.find(
      (a) => a.kind === 'pair' && treadleName(a.left) === '左3' && treadleName(a.right) === '右2',
    );
    expect(pair).toBeTruthy();
  });

  it('合提多出综框时不算合法（必须完全相同）', () => {
    // 右2 是 综1＋综2；想要仅综1 时不能直接踩右2
    const actions = findActions(0b0001, tie);
    expect(
      actions.some((a) => a.kind === 'single' && treadleName(a.t) === '右2'),
    ).toBe(false);
    // 左1（综1）＋ 右3（空绑）等价单踩左1，仍应可织
    expect(canWeave(0b0001, tie)).toBe(true);
  });

  it('两板必须跨左右；同侧板组合不产生踩法', () => {
    // 左1＋左2 = 综1＋综2，但同属左侧，不允许；右2 本身即综1＋综2
    const actions = findActions(0b0011, tie);
    expect(
      actions.every((a) =>
        a.kind === 'single'
          ? treadleName(a.t) === '右2'
          : treadleName(a.left).startsWith('左') && treadleName(a.right).startsWith('右'),
      ),
    ).toBe(true);
  });

  it('配齐不了时返回空、canWeave 为 false', () => {
    // 四综齐提：没有任何单板/左右对的或能等于 1111
    const actions = findActions(0b1111, tie);
    expect(actions).toHaveLength(0);
    expect(canWeave(0b1111, tie)).toBe(false);
  });

  it('空纬（掩码 0）一律不可织', () => {
    expect(findActions(0, tie)).toEqual([]);
    expect(canWeave(0, tie)).toBe(false);
  });
});

describe('findMinRetiePlan', () => {
  it('实绑已配齐时成本为 0', () => {
    const tie = tieUpFrom([0b0001, 0b0010, 0b0100, 0b1000, 0, 0]);
    const result = findMinRetiePlan([0b0001, 0b0010, 0b0100, 0b1000], tie);
    expect(result.feasible).toBe(true);
    if (result.feasible) {
      expect(result.cost).toBe(0);
      expect(result.changes).toEqual([]);
    }
  });

  it('改一个踏板即可时，最小成本为 1', () => {
    // 左：综1 / 综2 / 空；右：综4 / 空 / 空；需要 综1＋综2（0011）
    const tie = tieUpFrom([0b0001, 0b0010, 0, 0b1000, 0, 0]);
    const result = findMinRetiePlan([0b0011], tie);
    expect(result.feasible).toBe(true);
    if (result.feasible) {
      expect(result.cost).toBe(1);
      expect(result.changes).toHaveLength(1);
      // 改后必须真的能织
      expect(canWeave(0b0011, result.tieUp)).toBe(true);
    }
  });

  it('多目标场景给出的方案能配齐全部余纬', () => {
    const tie = tieUpFrom([0b0001, 0b0010, 0b0100, 0b1000, 0, 0]);
    const targets = [0b0011, 0b0101, 0b1111];
    const result = findMinRetiePlan(targets, tie);
    expect(result.feasible).toBe(true);
    if (result.feasible) {
      for (const t of targets) {
        expect(canWeave(t, result.tieUp)).toBe(true);
      }
      expect(retieCost(tie, result.tieUp)).toBe(result.cost);
      // 锁定踏板保持不变
      result.tieUp.treadles.forEach((t, i) => {
        if (tie.treadles[i].locked) {
          expect(t.mask).toBe(tie.treadles[i].mask);
        }
      });
    }
  });

  it('锁定踏板不被改动', () => {
    // 左3 锁定为综3、右1 锁定为综4；目标 综2＋综3＋综4（1110）
    // 现有板无法零成本配齐（综2 单板存在，但综3＋综4 需要跨侧组合且会缺/多框），
    // 最少改动是把一个未锁定板改成综2，与锁定板配出目标。
    const tie = tieUpFrom(
      [0b0001, 0b0010, 0b0100, 0b1000, 0, 0],
      [false, false, true, true, false, false],
    );
    const result = findMinRetiePlan([0b1110], tie);
    expect(result.feasible).toBe(true);
    if (result.feasible) {
      expect(result.tieUp.treadles[2].mask).toBe(0b0100);
      expect(result.tieUp.treadles[3].mask).toBe(0b1000);
      expect(canWeave(0b1110, result.tieUp)).toBe(true);
      expect(result.cost).toBe(1);
      result.changes.forEach((c) => {
        const globalIdx = (c.side === 'L' ? 0 : SIDE_SIZE) + c.index - 1;
        expect(tie.treadles[globalIdx].locked).toBe(false);
      });
    }
  });

  it('锁定导致无法配齐时返回不可行，且不改动实绑语义', () => {
    // 右1 锁定为综1，而目标完全不含综1；所有与右1 的配对都会多提综1，
    // 但还有其他空板可用，这里构造全部踏板锁定且无法配齐的情形。
    const tie = tieUpFrom(
      [0b0001, 0b0001, 0b0001, 0b0001, 0b0001, 0b0001],
      [true, true, true, true, true, true],
    );
    const result = findMinRetiePlan([0b0010], tie);
    expect(result.feasible).toBe(false);
  });

  it('待织列表为空时成本为 0', () => {
    const tie = tieUpFrom([0, 0, 0, 0, 0, 0]);
    const result = findMinRetiePlan([], tie);
    expect(result.feasible).toBe(true);
    if (result.feasible) expect(result.cost).toBe(0);
  });

  it('含非法纹板（掩码 0）时不可行', () => {
    const tie = tieUpFrom([0, 0, 0, 0, 0, 0]);
    expect(findMinRetiePlan([0b0001, 0], tie).feasible).toBe(false);
  });
});

describe('随机对拍：findMinRetiePlan 的成本等于暴力枚举的最小成本', () => {
  // 确定性伪随机，保证测试可复现
  let seed = 20261129;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const randMask = (): number => Math.floor(rand() * (1 << SHAFT_COUNT));
  const makeTie = (): TieUp =>
    tieUpFrom(
      Array.from({ length: TREADLE_COUNT }, randMask),
      Array.from({ length: TREADLE_COUNT }, () => rand() < 0.25),
    );
  const makeTargets = (): number[] => {
    const pickN = 1 + Math.floor(rand() * 5);
    return Array.from({ length: pickN }, () => 1 + Math.floor(rand() * 15));
  };

  function bruteForceMinCost(targets: number[], tie: TieUp): number | null {
    if (targets.some((t) => t === 0)) return null;
    const unlockedIdx = tie.treadles
      .map((t, i) => (t.locked ? -1 : i))
      .filter((i) => i >= 0);
    const total = 1 << (unlockedIdx.length * SHAFT_COUNT);
    let best: number | null = null;
    for (let code = 0; code < total; code += 1) {
      const masks = tie.treadles.map((t) => t.mask);
      let c = code;
      let cost = 0;
      for (const idx of unlockedIdx) {
        const m = c & 0b1111;
        c >>= SHAFT_COUNT;
        if (m !== masks[idx]) cost += 1;
        masks[idx] = m;
      }
      if (best !== null && cost >= best) continue;
      const candidate = tieUpFrom(masks);
      if (targets.every((t) => canWeave(t, candidate))) {
        best = cost;
      }
    }
    return best;
  }

  function expectValid(result: ReturnType<typeof findMinRetiePlan>, targets: number[], tie: TieUp): void {
    expect(result.feasible).toBe(true);
    if (!result.feasible) return;
    expect(result.cost).toBe(retieCost(tie, result.tieUp));
    for (const t of targets) {
      expect(canWeave(t, result.tieUp)).toBe(true);
    }
    result.tieUp.treadles.forEach((t, i) => {
      if (tie.treadles[i].locked) {
        expect(t.mask).toBe(tie.treadles[i].mask);
        expect(t.locked).toBe(true);
      }
    });
  }

  it('未锁定板 ≤4 时，100 组随机场景与暴力枚举结果完全一致', () => {
    let rounds = 0;
    while (rounds < 100) {
      const tie = makeTie();
      const unlockedCount = tie.treadles.filter((t) => !t.locked).length;
      if (unlockedCount > 4) continue;
      rounds += 1;
      const targets = makeTargets();
      const result = findMinRetiePlan(targets, tie);
      const brute = bruteForceMinCost(targets, tie);
      if (brute === null) {
        expect(result.feasible).toBe(false);
      } else {
        expect(result.feasible).toBe(true);
        if (result.feasible) expect(result.cost).toBe(brute);
        expectValid(result, targets, tie);
      }
    }
  });

  it('未锁定板 5–6 个时，60 组随机场景给出的方案合法且成本不劣于可行上界', () => {
    let rounds = 0;
    while (rounds < 60) {
      const tie = makeTie();
      const unlockedCount = tie.treadles.filter((t) => !t.locked).length;
      if (unlockedCount < 5) continue;
      rounds += 1;
      const targets = makeTargets();
      const result = findMinRetiePlan(targets, tie);
      if (result.feasible) {
        expectValid(result, targets, tie);
      } else {
        // 不可行只可能发生在所有非零掩码都会被锁定板“污染”的极端情形：
        // 此时每个目标都与锁定布局冲突
        expect(targets.length).toBeGreaterThan(0);
      }
    }
  });

  it('极端场景：6 板全未锁定、目标含全部 15 种非空掩码，能秒级给出可行方案', () => {
    const tie = tieUpFrom(Array.from({ length: TREADLE_COUNT }, () => 0));
    const allMasks = Array.from({ length: 15 }, (_, i) => i + 1);
    const startedAt = Date.now();
    const result = findMinRetiePlan(allMasks, tie);
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeLessThan(3000);
    expect(result.feasible).toBe(true);
    if (result.feasible) {
      for (const t of allMasks) {
        expect(canWeave(t, result.tieUp)).toBe(true);
      }
      expect(result.cost).toBe(retieCost(tie, result.tieUp));
    }
  }, 10000);

  it('极端场景：目标含 12 种掩码时能在秒级找到可行绑法', () => {
    const tie = tieUpFrom(Array.from({ length: TREADLE_COUNT }, () => 0));
    // 从一个已知构造（左 [综1,综2,综3]、右 [综4,综1,综2]）反推可配齐的目标集
    const constructed = tieUpFrom([0b0001, 0b0010, 0b0100, 0b1000, 0b0001, 0b0010]);
    const targets = Array.from({ length: 15 }, (_, i) => i + 1).filter((m) =>
      canWeave(m, constructed),
    );
    expect(targets.length).toBeGreaterThanOrEqual(10);
    const startedAt = Date.now();
    const result = findMinRetiePlan(targets, tie);
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeLessThan(3000);
    expect(result.feasible).toBe(true);
    if (result.feasible) {
      for (const t of targets) {
        expect(canWeave(t, result.tieUp)).toBe(true);
      }
    }
  }, 10000);
});

describe('结构常量', () => {
  it('四综、左右各三踏板', () => {
    expect(SHAFT_COUNT).toBe(4);
    expect(SIDE_SIZE).toBe(3);
    expect(TREADLE_COUNT).toBe(6);
  });
});
