/**
 * 页面状态管理：纯 reducer + 订阅，不依赖前端框架。
 *
 * 关键规则：实绑、锁定或织造进度任一变化，立即撤下旧的改绑清单，
 * 只保留当前重算后的结果（这里体现为 plan 被清空并标记需要重新计算）。
 */
import {
  MAX_PICKS,
  MIN_PICKS,
  TREADLE_COUNT,
  type RetieResult,
  type TieUp,
} from './core';

export interface LoomState {
  /** 每纬要求提起的综框掩码；始终等长于 pickCount，0 表示尚未选框（非法纹板） */
  picks: number[];
  pickCount: number;
  tieUp: TieUp;
  /** 已报完的纬数；下一纬索引为 wovenCount */
  wovenCount: number;
  /** 最近一次计算出的改绑清单；null 表示当前没有可显示的清单 */
  plan: RetieResult | null;
}

const STORAGE_KEY = 'four-shaft-loom-state-v1';

export function createInitialState(): LoomState {
  const treadles = Array.from({ length: TREADLE_COUNT }, () => ({
    mask: 0,
    locked: false,
  }));
  return {
    picks: [0, 0, 0, 0],
    pickCount: 4,
    tieUp: { treadles },
    wovenCount: 0,
    plan: null,
  };
}

export function loadState(): LoomState {
  const fallback = createInitialState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<LoomState>;
    if (
      !Array.isArray(parsed.picks) ||
      typeof parsed.pickCount !== 'number' ||
      !parsed.tieUp ||
      !Array.isArray(parsed.tieUp.treadles) ||
      typeof parsed.wovenCount !== 'number'
    ) {
      return fallback;
    }
    const pickCount = Math.min(
      MAX_PICKS,
      Math.max(MIN_PICKS, Math.trunc(parsed.pickCount)),
    );
    const picks = Array.from({ length: pickCount }, (_, i) => {
      const v = Number(parsed.picks?.[i]);
      return Number.isInteger(v) && v >= 0 && v <= 15 ? v : 0;
    });
    const treadles = Array.from({ length: TREADLE_COUNT }, (_, i) => {
      const t = parsed.tieUp?.treadles[i];
      const mask = t && Number.isInteger(t.mask) && t.mask >= 0 && t.mask <= 15
        ? t.mask
        : 0;
      return { mask, locked: Boolean(t?.locked) };
    });
    const wovenCount = Math.min(pickCount, Math.max(0, Math.trunc(parsed.wovenCount)));
    return {
      picks,
      pickCount,
      tieUp: { treadles },
      wovenCount,
      plan: null, // 持久化不保存清单，刷新后要求显式重算
    };
  } catch {
    return fallback;
  }
}

function saveState(state: LoomState): void {
  try {
    const { plan: _plan, ...persisted } = state;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  } catch {
    // 隐私模式等场景下持久化失败不影响功能
  }
}

export type Action =
  | { type: 'setPickCount'; count: number }
  | { type: 'togglePickShaft'; pick: number; shaftBit: number }
  | { type: 'toggleTreadleShaft'; treadle: number; shaftBit: number }
  | { type: 'toggleTreadleLock'; treadle: number }
  | { type: 'advance' }
  | { type: 'undo' }
  | { type: 'resetProgress' }
  | { type: 'setPlan'; plan: RetieResult }
  | { type: 'dismissPlan' }
  | { type: 'resetAll' };

export function reducer(state: LoomState, action: Action): LoomState {
  switch (action.type) {
    case 'setPickCount': {
      const count = Math.min(
        MAX_PICKS,
        Math.max(MIN_PICKS, Math.trunc(action.count) || MIN_PICKS),
      );
      const picks = Array.from({ length: count }, (_, i) => state.picks[i] ?? 0);
      const wovenCount = Math.min(state.wovenCount, count);
      return { ...state, picks, pickCount: count, wovenCount, plan: null };
    }
    case 'togglePickShaft': {
      if (action.pick < 0 || action.pick >= state.pickCount) return state;
      const picks = state.picks.slice();
      picks[action.pick] ^= 1 << action.shaftBit;
      // 纹板变化等价于“实绑/进度上下文”变化：撤下旧清单
      return { ...state, picks, plan: null };
    }
    case 'toggleTreadleShaft': {
      const treadles = state.tieUp.treadles.map((t, i) =>
        i === action.treadle ? { ...t, mask: t.mask ^ (1 << action.shaftBit) } : t,
      );
      return { ...state, tieUp: { treadles }, plan: null };
    }
    case 'toggleTreadleLock': {
      const treadles = state.tieUp.treadles.map((t, i) =>
        i === action.treadle ? { ...t, locked: !t.locked } : t,
      );
      return { ...state, tieUp: { treadles }, plan: null };
    }
    case 'advance': {
      if (state.wovenCount >= state.pickCount) return state;
      return { ...state, wovenCount: state.wovenCount + 1, plan: null };
    }
    case 'undo': {
      if (state.wovenCount === 0) return state;
      return { ...state, wovenCount: state.wovenCount - 1, plan: null };
    }
    case 'resetProgress': {
      if (state.wovenCount === 0) return state;
      return { ...state, wovenCount: 0, plan: null };
    }
    case 'setPlan':
      return { ...state, plan: action.plan };
    case 'dismissPlan':
      return { ...state, plan: null };
    case 'resetAll':
      return createInitialState();
    default:
      return state;
  }
}

export type Listener = (state: LoomState) => void;

export class Store {
  private state: LoomState;

  private listeners = new Set<Listener>();

  constructor(initial?: LoomState) {
    this.state = initial ?? loadState();
  }

  getState(): LoomState {
    return this.state;
  }

  dispatch(action: Action): void {
    const next = reducer(this.state, action);
    if (next === this.state) return;
    this.state = next;
    saveState(this.state);
    this.listeners.forEach((l) => l(this.state));
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
