import { describe, expect, it } from 'vitest';
import { Store, createInitialState, reducer } from '../src/loom/store';

function freshStore(): Store {
  return new Store(createInitialState());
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
