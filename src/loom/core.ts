/**
 * 四综手织机核心规则（纯逻辑，无 DOM 依赖，可单测）。
 *
 * 约定：
 * - 综框用位掩码表示 1..4，bit0..bit3 对应综 1..4，取值 0..15。
 * - 踏板 6 个：左 1..3、右 1..3。
 * - 一纬的踩法只有两类：
 *     1. 单踏板：该踏板所绑综框的并集 == 本纬要求；
 *     2. 左右各一板：左板并集 与 右板并集 的按位或 == 本纬要求。
 *   两板同提允许出现重叠综框（按位或天然去重）。
 * - 空绑（掩码 0）踏板只能作为“单踩空纬”出现；本系统每一纬至少提一框，
 *   所以空绑踏板在有效踩法中只会出现在“另一板已满足全部要求”的对子中，
 *   结果与单踩另一板等价。
 */

export const SHAFT_COUNT = 4;
export const TREADLE_COUNT = 6;
export const SIDE_SIZE = 3;
export const MAX_PICKS = 24;
export const MIN_PICKS = 1;

export interface Treadle {
  /** 该踏板当前绑定的综框掩码，0 表示留空 */
  mask: number;
  /** 锁定后不参与改绑计算（不能改绑的踏板） */
  locked: boolean;
}

export type Side = 'L' | 'R';

export interface TreadleRef {
  side: Side;
  /** 侧内序号 1..3 */
  index: number;
}

export type PressAction =
  | { kind: 'single'; t: TreadleRef }
  | { kind: 'pair'; left: TreadleRef; right: TreadleRef };

export interface TieUp {
  treadles: Treadle[];
}

export interface RetieChange {
  side: Side;
  index: number;
  from: number;
  to: number;
}

export interface RetiePlan {
  /** 改绑后完整绑法（锁定项与实绑一致） */
  tieUp: TieUp;
  /** 最小改绑条数（仅计未锁定踏板） */
  cost: number;
  changes: RetieChange[];
}

export interface Infeasible {
  feasible: false;
}

export type RetieResult = (RetiePlan & { feasible: true }) | Infeasible;

export function makeTreadleRef(globalIndex: number): TreadleRef {
  if (globalIndex < SIDE_SIZE) {
    return { side: 'L', index: globalIndex + 1 };
  }
  return { side: 'R', index: globalIndex - SIDE_SIZE + 1 };
}

export function treadleName(ref: TreadleRef): string {
  return `${ref.side === 'L' ? '左' : '右'}${ref.index}`;
}

export function shaftName(bitIndex: number): string {
  return `综${bitIndex + 1}`;
}

export function maskToShafts(mask: number): number[] {
  const shafts: number[] = [];
  for (let i = 0; i < SHAFT_COUNT; i += 1) {
    if (mask & (1 << i)) shafts.push(i + 1);
  }
  return shafts;
}

export function maskLabel(mask: number): string {
  if (mask === 0) return '空绑';
  return maskToShafts(mask)
    .map((s) => `综${s}`)
    .join('＋');
}

function actionKey(action: PressAction): string {
  if (action.kind === 'single') {
    return `s:${treadleName(action.t)}`;
  }
  return `p:${treadleName(action.left)}+${treadleName(action.right)}`;
}

/**
 * 列出某一纬要求（target 掩码，非 0）在当前绑法下的全部合法踩法。
 * 单踩与左右对踩分别枚举，按踩法去重。
 */
export function findActions(target: number, tieUp: TieUp): PressAction[] {
  if (target === 0) return [];
  const masks = tieUp.treadles.map((t) => t.mask);
  const seen = new Set<string>();
  const out: PressAction[] = [];

  const push = (action: PressAction): void => {
    const key = actionKey(action);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(action);
    }
  };

  // 一板：单踩
  for (let i = 0; i < TREADLE_COUNT; i += 1) {
    if (masks[i] === target) {
      push({ kind: 'single', t: makeTreadleRef(i) });
    }
  }

  // 两板：左右各一板
  for (let l = 0; l < SIDE_SIZE; l += 1) {
    for (let r = SIDE_SIZE; r < TREADLE_COUNT; r += 1) {
      if ((masks[l] | masks[r]) === target) {
        push({
          kind: 'pair',
          left: makeTreadleRef(l),
          right: makeTreadleRef(r),
        });
      }
    }
  }

  return out;
}

/** 当前绑法能否织出该纬（要求掩码非 0 且至少存在一种合法踩法）。 */
export function canWeave(target: number, tieUp: TieUp): boolean {
  return findActions(target, tieUp).length > 0;
}

/**
 * 判断在给定“完整绑法”下，全部待织纬的要求掩码是否都能配齐。
 * 掩码 0 视为非法纹板（调用方应在录入侧拦截，这里按不可织处理）。
 */
export function allTargetsAchievable(targets: number[], tieUp: TieUp): boolean {
  if (targets.length === 0) return true;
  return targets.every((t) => t !== 0 && canWeave(t, tieUp));
}

/** 两个绑法之间需要改动的未锁定踏板数（锁定踏板假定两者一致）。 */
export function retieCost(before: TieUp, after: TieUp): number {
  let cost = 0;
  for (let i = 0; i < TREADLE_COUNT; i += 1) {
    if (!before.treadles[i].locked && before.treadles[i].mask !== after.treadles[i].mask) {
      cost += 1;
    }
  }
  return cost;
}

/**
 * 为待织纬寻找“改绑未锁定踏板条数最少”的完整绑法。
 *
 * 思路：按预算 k = 0..未锁定踏板数 做迭代加深 DFS，
 * 每个节点都即时检查可行性（一旦当前部分赋值已配齐即成功），
 * 并配合三重剪枝：
 *   1. 容量上界：剩余自由踏板最多还能新增多少种不同掩码，
 *      少于尚未配齐的目标数即可剪枝；
 *   2. 对称剪枝：实绑相同的同级踏板，取值分支去重；
 *   3. 失败记忆化：同一预算轮次内，相同 (深度, 已改数, 掩码序列) 不重复探索。
 * 锁定踏板全程保持不变。第一个可行解所在预算轮次即保证改绑条数最少。
 */
export function findMinRetiePlan(remainingTargets: number[], current: TieUp): RetieResult {
  if (remainingTargets.length === 0) {
    return {
      feasible: true,
      tieUp: current,
      cost: 0,
      changes: [],
    };
  }
  if (remainingTargets.some((t) => t === 0)) {
    return { feasible: false };
  }

  const uniqueTargets = [...new Set(remainingTargets)];
  const unlocked: number[] = [];
  for (let i = 0; i < TREADLE_COUNT; i += 1) {
    if (!current.treadles[i].locked) unlocked.push(i);
  }

  // 改绑后任何踏板都不需要出现“与所有待织纬无关”的非零掩码：
  // 那种掩码只会让配对或单踩更难精确，替换为 0 不会破坏可行性。
  const relevantMasks = new Set<number>([0]);
  for (const t of uniqueTargets) {
    for (let sub = t; sub !== 0; sub = (sub - 1) & t) {
      relevantMasks.add(sub);
    }
  }
  const valuePool = [...relevantMasks];

  const working = current.treadles.map((t) => t.mask);
  const changedSet = new Set<number>();
  /** DFS 成功瞬间的工作区快照（回溯会改写 working，必须在此刻固定下来）。 */
  let solution: number[] | null = null;

  const coveredCount = (): number => {
    let covered = 0;
    for (const target of uniqueTargets) {
      let hit = false;
      for (let i = 0; i < TREADLE_COUNT && !hit; i += 1) {
        if (working[i] === target) {
          hit = true;
          break;
        }
        if (i < SIDE_SIZE) {
          for (let r = SIDE_SIZE; r < TREADLE_COUNT; r += 1) {
            if ((working[i] | working[r]) === target) {
              hit = true;
              break;
            }
          }
        }
      }
      if (hit) covered += 1;
    }
    return covered;
  };

  const allCovered = (): boolean => coveredCount() === uniqueTargets.length;

  // 预算 0：实绑直接可行
  if (allCovered()) {
    return { feasible: true, tieUp: current, cost: 0, changes: [] };
  }

  /**
   * 容量上界剪枝：剩余自由踏板最多还能新增多少种“踩法形态”
   * （单板 + 跨侧对），若连同当前已覆盖数仍不够目标数则剪枝。
   */
  const canStillCover = (depth: number, covered: number): boolean => {
    let freeLeft = 0;
    let freeRight = 0;
    for (let d = depth; d < unlocked.length; d += 1) {
      if (unlocked[d] < SIDE_SIZE) freeLeft += 1;
      else freeRight += 1;
    }
    const assignedLeft = SIDE_SIZE - freeLeft;
    const assignedRight = SIDE_SIZE - freeRight;
    const maxNew =
      freeLeft + freeRight // 自由板作单踩
      + freeLeft * assignedRight // 自由左 × 已定右
      + assignedLeft * freeRight // 已定左 × 自由右
      + freeLeft * freeRight; // 双侧皆自由
    return covered + maxNew >= uniqueTargets.length;
  };

  /**
   * @returns true 表示在当前预算内找到了可行完整赋值；false 表示该子树失败。
   * 记忆化 key 只依赖 (深度, 已改踏板集合, 工作掩码快照)——三者相同则后续完全一致。
   */
  const dfs = (depth: number, budget: number, dead: Set<string>): boolean => {
    if (changedSet.size > budget) return false;
    const covered = coveredCount();
    if (covered === uniqueTargets.length) {
      solution = working.slice();
      return true; // 任意节点配齐即成功（后续踏板保持即可）
    }
    if (depth === unlocked.length) return false;
    if (!canStillCover(depth, covered)) return false;

    const key = `${depth}|${[...changedSet].sort((a, b) => a - b).join('.')}|${working.join(',')}`;
    if (dead.has(key)) return false;

    const pos = unlocked[depth];
    const baseMask = current.treadles[pos].mask;

    // 分支一：该踏板保持实绑
    if (dfs(depth + 1, budget, dead)) return true;

    // 分支二：改绑该踏板（仅当还有预算；同级同实绑踏板对同一取值去重）
    if (changedSet.size < budget) {
      const tried = new Set<number>();
      for (const value of valuePool) {
        if (value === baseMask || tried.has(value)) continue;
        tried.add(value);
        const original = working[pos];
        working[pos] = value;
        changedSet.add(pos);
        const ok = dfs(depth + 1, budget, dead);
        changedSet.delete(pos);
        working[pos] = original;
        if (ok) return true;
      }
    }

    dead.add(key);
    return false;
  };

  for (let budget = 1; budget <= unlocked.length; budget += 1) {
    // 每轮重置工作区到实绑
    for (let i = 0; i < TREADLE_COUNT; i += 1) {
      working[i] = current.treadles[i].mask;
    }
    changedSet.clear();
    solution = null;
    const dead = new Set<string>();
    if (dfs(0, budget, dead) && solution !== null) {
      const finalMasks: number[] = solution;
      const tieUp: TieUp = {
        treadles: finalMasks.map((mask, i) => ({ mask, locked: current.treadles[i].locked })),
      };
      const changes: RetieChange[] = [];
      for (let i = 0; i < TREADLE_COUNT; i += 1) {
        const from = current.treadles[i].mask;
        const to = finalMasks[i];
        if (from !== to) {
          const ref = makeTreadleRef(i);
          changes.push({ side: ref.side, index: ref.index, from, to });
        }
      }
      return { feasible: true, tieUp, cost: retieCost(current, tieUp), changes };
    }
  }

  return { feasible: false };
}
