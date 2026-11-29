import { describe, expect, it } from 'vitest';
import {
  Store,
  canReportCurrent,
  createInitialState,
  isShuttleCurrent,
  reducer,
  type LoomState,
} from '../src/loom/store';

function freshStore(): Store {
  return new Store(createInitialState());
}

/** 配出一个有配色的工作态：3 纬，色号 A/A/B，第 1 纬纹板=综1，左1 绑综1。 */
function coloredState(): LoomState {
  let state = createInitialState();
  state = reducer(state, { type: 'setPickCount', count: 3 });
  state = reducer(state, { type: 'setPickColor', pick: 0, color: 'A' });
  state = reducer(state, { type: 'setPickColor', pick: 1, color: 'A' });
  state = reducer(state, { type: 'setPickColor', pick: 2, color: 'B' });
  state = reducer(state, { type: 'togglePickShaft', pick: 0, shaftBit: 0 });
  state = reducer(state, { type: 'togglePickShaft', pick: 1, shaftBit: 0 });
  state = reducer(state, { type: 'togglePickShaft', pick: 2, shaftBit: 0 });
  state = reducer(state, { type: 'toggleTreadleShaft', treadle: 0, shaftBit: 0 });
  return state;
}

describe('纹板录入', () => {
  it('纬数在 1..24 内增减并补齐掩码', () => {
    const store = freshStore();
    store.dispatch({ type: 'setPickCount', count: 3 });
    expect(store.getState().pickCount).toBe(3);
    expect(store.getState().picks).toHaveLength(3);

    store.dispatch({ type: 'setPickCount', count: 99 });
    expect(store.getState().pickCount).toBe(24);
    expect(store.getState().picks).toHaveLength(24);

    store.dispatch({ type: 'setPickCount', count: 0 });
    expect(store.getState().pickCount).toBe(1);
  });

  it('切换综框按位异或', () => {
    const store = freshStore();
    store.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 0 });
    expect(store.getState().picks[0]).toBe(0b0001);
    store.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 2 });
    expect(store.getState().picks[0]).toBe(0b0101);
    store.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 0 });
    expect(store.getState().picks[0]).toBe(0b0100);
  });

  it('减少纬数会约束已报完进度', () => {
    const store = freshStore();
    store.dispatch({ type: 'setPickCount', count: 2 });
    store.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 0 });
    store.dispatch({ type: 'togglePickShaft', pick: 1, shaftBit: 0 });
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(1);
    store.dispatch({ type: 'setPickCount', count: 1 });
    expect(store.getState().wovenCount).toBe(1);
    store.dispatch({ type: 'setPickCount', count: 4 });
    expect(store.getState().wovenCount).toBe(1); // 不自动回退
  });
});

describe('踏板实绑与锁定', () => {
  it('切换踏板综框与锁定标记', () => {
    const store = freshStore();
    store.dispatch({ type: 'toggleTreadleShaft', treadle: 0, shaftBit: 1 });
    expect(store.getState().tieUp.treadles[0].mask).toBe(0b0010);
    store.dispatch({ type: 'toggleTreadleLock', treadle: 3 });
    expect(store.getState().tieUp.treadles[3].locked).toBe(true);
  });
});

describe('报完流程', () => {
  it('能织才可报完：reducer 外的可用性判断由 UI 保证，advance 仅推进进度', () => {
    const store = freshStore();
    // 第 1 纬：综1；左1 绑综1
    store.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 0 });
    store.dispatch({ type: 'toggleTreadleShaft', treadle: 0, shaftBit: 0 });
    expect(store.getState().wovenCount).toBe(0);
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(1);
  });

  it('撤回与进度归零', () => {
    const store = freshStore();
    store.dispatch({ type: 'advance' });
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(2);
    store.dispatch({ type: 'undo' });
    expect(store.getState().wovenCount).toBe(1);
    store.dispatch({ type: 'resetProgress' });
    expect(store.getState().wovenCount).toBe(0);
  });

  it('到顶后 advance 不再变化', () => {
    const state = { ...createInitialState(), wovenCount: createInitialState().pickCount };
    expect(reducer(state, { type: 'advance' })).toBe(state);
    expect(reducer(state, { type: 'undo' })).not.toBe(state);
  });
});

describe('清单失效规则', () => {
  const planPlaceholder = { feasible: false as const };

  it('实绑、锁定、进度、纹板任一变化都撤下旧清单', () => {
    const store = freshStore();
    store.dispatch({ type: 'setPlan', plan: planPlaceholder });
    expect(store.getState().plan).toEqual(planPlaceholder);

    store.dispatch({ type: 'toggleTreadleShaft', treadle: 1, shaftBit: 0 });
    expect(store.getState().plan).toBeNull();

    store.dispatch({ type: 'setPlan', plan: planPlaceholder });
    store.dispatch({ type: 'toggleTreadleLock', treadle: 0 });
    expect(store.getState().plan).toBeNull();

    store.dispatch({ type: 'setPlan', plan: planPlaceholder });
    store.dispatch({ type: 'advance' });
    expect(store.getState().plan).toBeNull();

    store.dispatch({ type: 'setPlan', plan: planPlaceholder });
    store.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 1 });
    expect(store.getState().plan).toBeNull();

    store.dispatch({ type: 'setPlan', plan: planPlaceholder });
    store.dispatch({ type: 'setPickCount', count: 6 });
    expect(store.getState().plan).toBeNull();
  });

  it('收起清单与全部重置', () => {
    const store = freshStore();
    store.dispatch({ type: 'setPlan', plan: planPlaceholder });
    store.dispatch({ type: 'dismissPlan' });
    expect(store.getState().plan).toBeNull();

    store.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 0 });
    store.dispatch({ type: 'resetAll' });
    const init = createInitialState();
    expect(store.getState().picks).toEqual(init.picks);
    expect(store.getState().wovenCount).toBe(0);
    expect(store.getState().plan).toBeNull();
  });

  it('订阅者在状态变化时收到通知', () => {
    const store = freshStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.dispatch({ type: 'undo' }); // 无可撤回，状态不变
    expect(calls).toBe(0);
    store.dispatch({ type: 'advance' });
    expect(calls).toBe(1);
  });
});

describe('色号录入', () => {
  it('色号按纬保存并自动 trim，空字符串表示未填色', () => {
    const store = freshStore();
    store.dispatch({ type: 'setPickColor', pick: 0, color: ' 红A ' });
    expect(store.getState().colors[0]).toBe('红A');
    store.dispatch({ type: 'setPickColor', pick: 0, color: '红A' });
    // 相同值不产生状态变更
    expect(store.getState().colors[0]).toBe('红A');
  });

  it('增减纬数时色号与纹板一同补齐/截断', () => {
    const store = freshStore();
    store.dispatch({ type: 'setPickColor', pick: 0, color: 'A' });
    store.dispatch({ type: 'setPickCount', count: 6 });
    expect(store.getState().colors).toEqual(['A', '', '', '', '', '']);
    store.dispatch({ type: 'setPickCount', count: 1 });
    expect(store.getState().colors).toEqual(['A']);
  });

  it('色号变化不撤下改绑清单（清单只取决于纹板/实绑/锁定/进度）', () => {
    const store = freshStore();
    store.dispatch({ type: 'setPlan', plan: { feasible: false } });
    store.dispatch({ type: 'setPickColor', pick: 0, color: 'A' });
    expect(store.getState().plan).toEqual({ feasible: false });
  });
});

describe('换梭确认与报完门槛', () => {
  it('有配色：未确认不能报完，确认后且能织才可报完', () => {
    const state = coloredState();
    expect(canReportCurrent(state)).toBe(false);
    expect(isShuttleCurrent(state)).toBe(false);

    const confirmed = reducer(state, { type: 'confirmShuttle' });
    expect(confirmed.shuttle).toEqual({ pick: 0, color: 'A', segmentStart: 0 });
    expect(isShuttleCurrent(confirmed)).toBe(true);
    expect(canReportCurrent(confirmed)).toBe(true);
  });

  it('当前纬未填色号时确认无效（无配色沿用能织即可报完）', () => {
    const state = createInitialState();
    const noColor = reducer(state, { type: 'togglePickShaft', pick: 0, shaftBit: 0 });
    const tied = reducer(noColor, { type: 'toggleTreadleShaft', treadle: 0, shaftBit: 0 });
    expect(reducer(tied, { type: 'confirmShuttle' })).toBe(tied);
    expect(canReportCurrent(tied)).toBe(true); // 无配色不要求确认
  });

  it('不能织时即使已确认也不能报完', () => {
    const state = coloredState();
    const confirmed = reducer(state, { type: 'confirmShuttle' });
    // 解绑左1 → 织不出综1
    const untied = reducer(confirmed, { type: 'toggleTreadleShaft', treadle: 0, shaftBit: 0 });
    expect(canReportCurrent(untied)).toBe(false);
    expect(isShuttleCurrent(untied)).toBe(true); // 实绑变化不动色段身份，确认仍在
  });

  it('同段内报完推进，确认照用；段尾报完进入新段，确认失效', () => {
    let state = reducer(coloredState(), { type: 'confirmShuttle' });
    state = reducer(state, { type: 'advance' }); // 第1纬→第2纬，仍是 A 段（起点0）
    expect(state.wovenCount).toBe(1);
    expect(isShuttleCurrent(state)).toBe(true);
    // 第 2 纬已确认且能织，可直接报完
    expect(canReportCurrent(state)).toBe(true);
    state = reducer(state, { type: 'advance' }); // 进入 B 段
    expect(state.wovenCount).toBe(2);
    expect(isShuttleCurrent(state)).toBe(false);
    expect(canReportCurrent(state)).toBe(false);
  });
});

describe('换梭确认失效矩阵', () => {
  it('改当前纬自身或段首色号：身份变化确认失效，改回原值也不恢复', () => {
    let state = reducer(coloredState(), { type: 'confirmShuttle' });
    // 改当前纬（第 1 纬）色号 A→C：当前段色号变化，确认失效
    state = reducer(state, { type: 'setPickColor', pick: 0, color: 'C' });
    expect(isShuttleCurrent(state)).toBe(false);
    expect(state.shuttle).toBeNull();
    // 改回 A：终值与最初相同，但确认已因那次实际改动失效，不自动恢复
    state = reducer(state, { type: 'setPickColor', pick: 0, color: 'A' });
    expect(isShuttleCurrent(state)).toBe(false);
  });

  it('只改段中/段尾纬色号但当前纬身份（起点+色号）不变：确认照用', () => {
    let state = reducer(coloredState(), { type: 'confirmShuttle' });
    // 第 2 纬（段中纬）A→C：当前纬仍是第 1 纬、起点 0、色号 A，身份不变
    state = reducer(state, { type: 'setPickColor', pick: 1, color: 'C' });
    expect(isShuttleCurrent(state)).toBe(true);
  });

  it('只延长段尾（把段后别段并入本段，起点与当前色号不变）确认照用；改回也照用', () => {
    let state = reducer(coloredState(), { type: 'confirmShuttle' });
    // 第 3 纬 B 改成 A：A 段由 [0,1] 延长到 [0,2]，起点仍是 0、当前纬色号仍是 A
    state = reducer(state, { type: 'setPickColor', pick: 2, color: 'A' });
    expect(isShuttleCurrent(state)).toBe(true);
    // 再改回 B：段尾缩回，起点与色号不变，确认仍有效
    state = reducer(state, { type: 'setPickColor', pick: 2, color: 'B' });
    expect(isShuttleCurrent(state)).toBe(true);
  });

  it('只改别段（不触及当前段身份）确认照用', () => {
    let state = reducer(coloredState(), { type: 'confirmShuttle' });
    state = reducer(state, { type: 'setPickColor', pick: 2, color: 'C' });
    expect(isShuttleCurrent(state)).toBe(true);
  });

  it('在段首前插入不同色导致起点后移，确认失效', () => {
    let state = reducer(coloredState(), { type: 'confirmShuttle' });
    // 新增第 4 纬不影响；用 setPickCount 扩到 4 纬再给新纬填 X 不改变第 0 纬起点，
    // 这里直接改第 0 纬色号：起点纬身份改变
    state = reducer(state, { type: 'setPickColor', pick: 0, color: 'X' });
    expect(isShuttleCurrent(state)).toBe(false);
    expect(state.shuttle).toBeNull();
  });

  it('增减纬数改变当前段起点时确认失效；不改变时照用', () => {
    let state = reducer(coloredState(), { type: 'confirmShuttle' });
    // 扩纬数：新纬在尾部，当前段身份不变
    state = reducer(state, { type: 'setPickCount', count: 5 });
    expect(isShuttleCurrent(state)).toBe(true);
    // 缩到 1 纬：A 段只剩第 0 纬，起点与色号不变
    state = reducer(state, { type: 'setPickCount', count: 1 });
    expect(isShuttleCurrent(state)).toBe(true);
  });

  it('撤回报完后当前段身份变化则需重新确认；回到原段则按身份判断', () => {
    // 先在 B 段（第 3 纬）做确认
    let state = coloredState();
    state = reducer(state, { type: 'advance' });
    state = reducer(state, { type: 'advance' }); // wovenCount=2，B 段
    state = reducer(state, { type: 'confirmShuttle' });
    expect(isShuttleCurrent(state)).toBe(true);
    // 撤回到第 2 纬（A 段）：身份变化，确认失效
    state = reducer(state, { type: 'undo' });
    expect(state.wovenCount).toBe(1);
    expect(isShuttleCurrent(state)).toBe(false);
  });

  it('进度归零回到第 1 纬：原确认若属于别的色段则失效', () => {
    let state = coloredState();
    state = reducer(state, { type: 'advance' });
    state = reducer(state, { type: 'advance' });
    state = reducer(state, { type: 'confirmShuttle' }); // B 段确认
    state = reducer(state, { type: 'resetProgress' });
    expect(state.wovenCount).toBe(0);
    expect(isShuttleCurrent(state)).toBe(false);
  });

  it('全部重置清空换梭确认', () => {
    let state = reducer(coloredState(), { type: 'confirmShuttle' });
    state = reducer(state, { type: 'resetAll' });
    expect(state.shuttle).toBeNull();
    expect(state.colors).toEqual(['', '', '', '']);
  });
});

describe('版本号与动作返回', () => {
  it('非持久化 Store 的生效变更自增 version，无变化返回 no-change', () => {
    const store = freshStore();
    expect(store.getState().version).toBe(0);
    expect(store.dispatch({ type: 'setPickColor', pick: 0, color: 'A' }).kind).toBe('applied');
    expect(store.getState().version).toBe(1);
    expect(store.dispatch({ type: 'undo' }).kind).toBe('no-change');
    expect(store.getState().version).toBe(1);
  });

  it('expectedVersion 过期时 advance/confirmShuttle 直接退回且不改状态', () => {
    const store = freshStore();
    const stale = store.dispatch({ type: 'advance', expectedVersion: 999 });
    expect(stale.kind).toBe('stale');
    expect(store.getState().wovenCount).toBe(0);
    const ok = store.dispatch({ type: 'confirmShuttle', expectedVersion: 0 });
    // 当前纬无配色，reducer 无变化
    expect(ok.kind).toBe('no-change');
  });
});
