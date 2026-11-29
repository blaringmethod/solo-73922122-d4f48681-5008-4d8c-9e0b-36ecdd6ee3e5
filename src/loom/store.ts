/**
 * 页面状态管理：纯 reducer + 订阅，不依赖前端框架。
 *
 * 关键规则：
 * - 实绑、锁定、织造进度或纹板任一变化，立即撤下旧的改绑清单；
 * - 换梭确认只对“当前色段身份（起点纬 + 色号）”有效：当前段起点或色号一变即失效，
 *   即使改回原值也不恢复（失效是由一次实际改动触发的，与终值无关）；只动段尾或别段则照用；
 * - 持久化带单调递增的 version：同一浏览器多标签页通过 storage 事件同步，
 *   写回采用 CAS（读时版本一致才允许写入），失败则把操作退回并要求调用方刷新到最新状态。
 */
import {
  MAX_PICKS,
  MIN_PICKS,
  TREADLE_COUNT,
  canWeave,
  type RetieResult,
  type TieUp,
} from './core';
import {
  sameSegmentIdentity,
  segmentIdentityAt,
  type SegmentIdentity,
} from './segments';

export interface ShuttleConfirmation {
  /** 确认时所在纬（0-based，即当时的 wovenCount） */
  pick: number;
  /** 确认的色号 */
  color: string;
  /** 确认时色段的起点纬（0-based） */
  segmentStart: number;
}

export interface LoomState {
  /** 每纬要求提起的综框掩码；始终等长于 pickCount，0 表示尚未选框（非法纹板） */
  picks: number[];
  /** 每纬色号；始终等长于 pickCount，'' 表示尚未填色号 */
  colors: string[];
  pickCount: number;
  tieUp: TieUp;
  /** 已报完的纬数；下一纬索引为 wovenCount */
  wovenCount: number;
  /** 最近一次计算出的改绑清单；null 表示当前没有可显示的清单（不持久化） */
  plan: RetieResult | null;
  /** 换梭确认；null 表示当前没有有效确认（持久化，刷新后恢复） */
  shuttle: ShuttleConfirmation | null;
  /** 持久化版本号：每次落盘的状态变更 +1，用于跨标签页 CAS */
  version: number;
}

export const STORAGE_KEY = 'four-shaft-loom-state-v1';

export function createInitialState(): LoomState {
  const treadles = Array.from({ length: TREADLE_COUNT }, () => ({
    mask: 0,
    locked: false,
  }));
  return {
    picks: [0, 0, 0, 0],
    colors: ['', '', '', ''],
    pickCount: 4,
    tieUp: { treadles },
    wovenCount: 0,
    plan: null,
    shuttle: null,
    version: 0,
  };
}

/**
 * 从 localStorage 读取状态。兼容旧存档：没有 colors/shuttle/version 字段时补默认值，
 * 旧存档没有配色，后续按“无配色照常报织”处理。
 */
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
    // 旧存档无 colors：整列按空色号处理
    const colors = Array.from({ length: pickCount }, (_, i) => {
      const c = parsed.colors?.[i];
      return typeof c === 'string' ? c : '';
    });
    const treadles = Array.from({ length: TREADLE_COUNT }, (_, i) => {
      const t = parsed.tieUp?.treadles[i];
      const mask = t && Number.isInteger(t.mask) && t.mask >= 0 && t.mask <= 15
        ? t.mask
        : 0;
      return { mask, locked: Boolean(t?.locked) };
    });
    const wovenCount = Math.min(pickCount, Math.max(0, Math.trunc(parsed.wovenCount)));
    // 旧存档无 shuttle：加载后重新校验，身份对不上（包括没有配色）就丢弃
    let shuttle = parsed.shuttle ?? null;
    if (shuttle) {
      const identity = segmentIdentityAt(colors, wovenCount);
      const valid =
        typeof shuttle.pick === 'number' &&
        typeof shuttle.color === 'string' &&
        typeof shuttle.segmentStart === 'number' &&
        identity !== null &&
        sameSegmentIdentity(identity, {
          start: shuttle.segmentStart,
          color: shuttle.color,
        } satisfies SegmentIdentity);
      shuttle = valid ? shuttle : null;
    }
    return {
      picks,
      colors,
      pickCount,
      tieUp: { treadles },
      wovenCount,
      plan: null, // 持久化不保存清单，刷新后要求显式重算
      shuttle,
      version: typeof parsed.version === 'number' ? parsed.version : 0,
    };
  } catch {
    return fallback;
  }
}

type Persisted = Omit<LoomState, 'plan'>;

function toPersisted(state: LoomState): Persisted {
  const { plan: _plan, ...persisted } = state;
  return persisted;
}

export type Action =
  | { type: 'setPickCount'; count: number }
  | { type: 'togglePickShaft'; pick: number; shaftBit: number }
  | { type: 'setPickColor'; pick: number; color: string }
  | { type: 'toggleTreadleShaft'; treadle: number; shaftBit: number }
  | { type: 'toggleTreadleLock'; treadle: number }
  | { type: 'advance'; expectedVersion?: number }
  | { type: 'confirmShuttle'; expectedVersion?: number }
  | { type: 'undo' }
  | { type: 'resetProgress' }
  | { type: 'setPlan'; plan: RetieResult }
  | { type: 'dismissPlan' }
  | { type: 'resetAll' };

/**
 * 换梭确认是否仍然有效：确认存在，且当前纬色段的身份（起点 + 色号）与确认时一致。
 * 注意只比对身份——段尾加长/缩短、别段改动不影响确认。
 */
export function isShuttleCurrent(state: LoomState): boolean {
  if (!state.shuttle) return false;
  const identity = segmentIdentityAt(state.colors, state.wovenCount);
  return (
    identity !== null &&
    sameSegmentIdentity(identity, {
      start: state.shuttle.segmentStart,
      color: state.shuttle.color,
    })
  );
}

/**
 * 有配色时，当前纬是否满足报完条件：
 * 纹板合法、当前实绑能织、且换梭确认与当前色段一致。
 * 无配色（旧存档/未填任何色号）时不要求换梭确认，沿用原“能织即可报完”。
 */
export function canReportCurrent(state: LoomState): boolean {
  if (state.wovenCount >= state.pickCount) return false;
  const target = state.picks[state.wovenCount];
  if (target === 0 || !canWeave(target, state.tieUp)) return false;
  const color = state.colors[state.wovenCount];
  if (!color) return true;
  return isShuttleCurrent(state);
}

/**
 * 若一次状态变更改变了“当前纬色段身份（起点纬 + 色号）”，撤下换梭确认。
 * 这是“改色、增减纬数、撤回报完后重新确认，改回也一样；只改段尾或别段照用”的统一落点：
 * 任何实际生效的变更都会经过这里，确认是否保留只取决于变更前后的身份是否相同。
 * 注意失效由一次实际改动触发：先改色再改回，第二次变更前后身份虽相同，但第一次改动
 * 已经把确认清空，确认不会因终值复原而自动恢复。
 */
function preserveShuttleIfSameSegment(
  prev: LoomState,
  next: LoomState,
): LoomState {
  if (!next.shuttle) return next;
  const before = segmentIdentityAt(prev.colors, prev.wovenCount);
  const after = segmentIdentityAt(next.colors, next.wovenCount);
  if (sameSegmentIdentity(before, after)) return next;
  return { ...next, shuttle: null };
}

export function reducer(state: LoomState, action: Action): LoomState {
  switch (action.type) {
    case 'setPickCount': {
      const count = Math.min(
        MAX_PICKS,
        Math.max(MIN_PICKS, Math.trunc(action.count) || MIN_PICKS),
      );
      const picks = Array.from({ length: count }, (_, i) => state.picks[i] ?? 0);
      const colors = Array.from({ length: count }, (_, i) => state.colors[i] ?? '');
      const wovenCount = Math.min(state.wovenCount, count);
      const next: LoomState = {
        ...state,
        picks,
        colors,
        pickCount: count,
        wovenCount,
        plan: null,
      };
      return preserveShuttleIfSameSegment(state, next);
    }
    case 'togglePickShaft': {
      if (action.pick < 0 || action.pick >= state.pickCount) return state;
      const picks = state.picks.slice();
      picks[action.pick] ^= 1 << action.shaftBit;
      // 纹板变化等价于“实绑/进度上下文”变化：撤下旧清单
      return { ...state, picks, plan: null };
    }
    case 'setPickColor': {
      if (action.pick < 0 || action.pick >= state.pickCount) return state;
      const color = action.color.trim();
      if (color === state.colors[action.pick]) return state;
      const colors = state.colors.slice();
      colors[action.pick] = color;
      const next: LoomState = { ...state, colors };
      // 确认是否失效统一由“当前纬色段身份（起点纬 + 色号）”决定：
      // 改当前纬色号、改段首色号、在段首前插入色号等改变身份的操作都会失效（改回也不恢复，
      // 因为失效已由一次实际改动触发）；只改段尾边界（并入/移出段尾纬）或只动别段则照用。
      return preserveShuttleIfSameSegment(state, next);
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
      // 进入下一纬后色段身份通常改变；同段内继续织时身份不变则确认照用
      const next: LoomState = {
        ...state,
        wovenCount: state.wovenCount + 1,
        plan: null,
      };
      return preserveShuttleIfSameSegment(state, next);
    }
    case 'confirmShuttle': {
      if (state.wovenCount >= state.pickCount) return state;
      const color = state.colors[state.wovenCount];
      if (!color) return state; // 当前纬未填色号，无需也无法确认
      const identity = segmentIdentityAt(state.colors, state.wovenCount);
      if (!identity) return state;
      const shuttle: ShuttleConfirmation = {
        pick: state.wovenCount,
        color,
        segmentStart: identity.start,
      };
      if (
        state.shuttle &&
        state.shuttle.pick === shuttle.pick &&
        state.shuttle.color === shuttle.color &&
        state.shuttle.segmentStart === shuttle.segmentStart
      ) {
        return state;
      }
      return { ...state, shuttle };
    }
    case 'undo': {
      if (state.wovenCount === 0) return state;
      const next: LoomState = { ...state, wovenCount: state.wovenCount - 1, plan: null };
      return preserveShuttleIfSameSegment(state, next);
    }
    case 'resetProgress': {
      if (state.wovenCount === 0) return state;
      const next: LoomState = { ...state, wovenCount: 0, plan: null };
      return preserveShuttleIfSameSegment(state, next);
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

export type DispatchOutcome =
  | { kind: 'applied' }
  | { kind: 'no-change' }
  | { kind: 'stale'; latest: LoomState };

export interface StoreOptions {
  /**
   * 是否启用 localStorage CAS 与跨标签页 storage 同步。
   * 注入初始状态的测试 Store 关闭，保证单测确定、不触碰全局存储；
   * 页面实际使用的无参 Store 完整启用。
   */
  persist?: boolean;
}

export class Store {
  private state: LoomState;

  private listeners = new Set<Listener>();

  private readonly persist: boolean;

  private storageHandler: ((e: StorageEvent) => void) | null = null;

  constructor(initial?: LoomState, options: StoreOptions = {}) {
    this.persist = options.persist ?? initial === undefined;
    this.state = initial ?? loadState();
    if (this.persist) this.attachCrossTabSync();
  }

  getState(): LoomState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 测试/卸载用：移除跨标签页监听。 */
  destroy(): void {
    if (this.storageHandler && typeof window !== 'undefined') {
      window.removeEventListener('storage', this.storageHandler);
    }
    this.storageHandler = null;
    this.listeners.clear();
  }

  /** 另一标签页写入后，按最新存档同步本页（storage 事件不会在写入页自身触发）。 */
  syncFromStorage(notify: boolean = true): void {
    const latest = loadState();
    if (latest.version === this.state.version) return;
    this.state = latest;
    if (notify) {
      this.listeners.forEach((l) => l(this.state));
    }
  }

  private attachCrossTabSync(): void {
    if (typeof window === 'undefined') return;
    this.storageHandler = (e: StorageEvent): void => {
      if (e.key !== STORAGE_KEY) return;
      this.syncFromStorage(true);
    };
    window.addEventListener('storage', this.storageHandler);
  }

  /**
   * CAS 写回：只有存档里的版本号仍是本页操作前看到的版本时才写入并自增，
   * 否则说明另一标签页抢先改过——退回本次操作，由调用方展示最新状态。
   * 非持久化（测试）模式不触碰存储，仅在内存中自增版本号。
   */
  private commit(next: LoomState, expectedVersion: number): boolean {
    const bumped: LoomState = { ...next, version: expectedVersion + 1 };
    if (!this.persist) {
      this.state = bumped;
      return true;
    }
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        // 无存档（首次写入）：直接落盘，不与任何旧版本冲突
        localStorage.setItem(STORAGE_KEY, JSON.stringify(toPersisted(bumped)));
        this.state = bumped;
        return true;
      }
      // 旧存档没有 version 字段时视为 0，与加载时的默认版本一致
      const storedVersion = (JSON.parse(raw) as Partial<LoomState>).version ?? 0;
      if (storedVersion !== expectedVersion) return false;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toPersisted(bumped)));
      this.state = bumped;
      return true;
    } catch {
      // 隐私模式等场景持久化不可用：退化为内存态，不阻塞功能
      this.state = bumped;
      return true;
    }
  }

  dispatch(action: Action): DispatchOutcome {
    const base = this.state;
    // 调用方显式携带期望版本（换梭确认/报完）：所见状态已过期则直接退回。
    // 两种过期来源都覆盖：
    //   1) 本页已通过 storage 事件同步到新版本，但按钮闭包仍是旧渲染快照；
    //   2) 另一标签页抢先写入，localStorage 版本领先于本页（交给 commit 的 CAS 拦截）。
    const expectedVersion =
      action.type === 'advance' || action.type === 'confirmShuttle'
        ? action.expectedVersion
        : undefined;
    if (expectedVersion !== undefined && expectedVersion !== base.version) {
      return { kind: 'stale', latest: base };
    }
    const reduced = reducer(base, action);
    if (reduced === base) return { kind: 'no-change' };
    const ok = this.commit(reduced, base.version);
    if (!ok) {
      // CAS 失败：静默同步到最新存档（不触发订阅，避免清空调用方即将设置的退回提示），
      // 由调用方按 stale 结果自行渲染并展示最新状态
      this.syncFromStorage(false);
      return { kind: 'stale', latest: this.state };
    }
    this.listeners.forEach((l) => l(this.state));
    return { kind: 'applied' };
  }
}
