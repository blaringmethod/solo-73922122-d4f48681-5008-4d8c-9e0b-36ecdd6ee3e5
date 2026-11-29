import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STORAGE_KEY, Store, createInitialState } from '../src/loom/store';

/**
 * 跨标签页语义测试：两个持久化 Store 共享同一 localStorage，
 * 模拟同一浏览器两个标签页共用一份记录。
 */
describe('跨标签页：共用记录、CAS 退回与 storage 同步', () => {
  let stores: Store[];

  beforeEach(() => {
    localStorage.clear();
    stores = [];
  });

  afterEach(() => {
    stores.forEach((s) => s.destroy());
    localStorage.clear();
  });

  function openTab(): Store {
    const store = new Store(); // 无参 → 持久化 + CAS + storage 监听
    stores.push(store);
    return store;
  }

  function seedPersistence(state: ReturnType<typeof createInitialState>): void {
    const { plan: _plan, ...persisted } = state;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  }

  /** happy-dom 下手动派发 storage 事件（真实浏览器由另一标签页写入触发）。 */
  function fireStorage(): void {
    const event = new StorageEvent('storage', { key: STORAGE_KEY });
    window.dispatchEvent(event);
  }

  it('两个标签页共用一份记录：A 页写入后 B 页经 storage 事件同步', () => {
    const tabA = openTab();
    const tabB = openTab();

    tabA.dispatch({ type: 'setPickColor', pick: 0, color: '红' });
    expect(tabA.getState().version).toBe(1);
    expect(tabB.getState().version).toBe(0); // 事件未派发前仍是旧视图

    fireStorage();
    expect(tabB.getState().version).toBe(1);
    expect(tabB.getState().colors[0]).toBe('红');
  });

  it('刷新（重新打开）恢复配色、换梭确认与进度，清单不恢复', () => {
    const tab = openTab();
    tab.dispatch({ type: 'setPickCount', count: 3 });
    tab.dispatch({ type: 'setPickColor', pick: 0, color: 'A' });
    tab.dispatch({ type: 'setPickColor', pick: 1, color: 'A' });
    tab.dispatch({ type: 'setPickColor', pick: 2, color: 'B' });
    tab.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 0 });
    tab.dispatch({ type: 'togglePickShaft', pick: 1, shaftBit: 0 });
    tab.dispatch({ type: 'toggleTreadleShaft', treadle: 0, shaftBit: 0 });
    tab.dispatch({ type: 'confirmShuttle' });
    tab.dispatch({ type: 'advance' });
    tab.dispatch({ type: 'setPlan', plan: { feasible: false } });
    const before = tab.getState();
    expect(before.shuttle).not.toBeNull();
    expect(before.plan).not.toBeNull();

    // 模拟刷新：新 Store 从同一份 localStorage 读取
    const reopened = openTab();
    const restored = reopened.getState();
    expect(restored.colors).toEqual(['A', 'A', 'B']);
    expect(restored.wovenCount).toBe(1);
    expect(restored.plan).toBeNull(); // 清单按既有设计不持久化
    expect(restored.shuttle).toEqual(before.shuttle);
    expect(restored.version).toBe(before.version);
  });

  it('旧存档（无 colors/shuttle/version）照常加载并可报织', () => {
    const legacy = createInitialState();
    const { plan: _plan, ...persisted } = legacy;
    // 删掉新字段，模拟 v1 旧存档
    const raw = JSON.parse(JSON.stringify(persisted)) as Record<string, unknown>;
    delete raw.colors;
    delete raw.shuttle;
    delete raw.version;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(raw));

    const tab = openTab();
    const state = tab.getState();
    expect(state.colors).toEqual(['', '', '', '']);
    expect(state.shuttle).toBeNull();
    expect(state.version).toBe(0);

    // 无配色：选框 + 绑板后能织即可报完，不要求换梭确认
    tab.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 0 });
    tab.dispatch({ type: 'toggleTreadleShaft', treadle: 0, shaftBit: 0 });
    // 两次编辑已推进版本，报完时携带“当前所见版本”，不应误判为过期
    const outcome = tab.dispatch({
      type: 'advance',
      expectedVersion: tab.getState().version,
    });
    expect(outcome.kind).toBe('applied');
    expect(tab.getState().wovenCount).toBe(1);
  });

  it('两个标签页同时报完同一纬：CAS 只允许一次，另一次退回并同步最新状态', () => {
    // 预置：第 1 纬能织、有配色且已确认，版本 v0
    let state = createInitialState();
    state = {
      ...state,
      colors: ['A', 'A', '', ''],
      picks: [0b0001, 0b0001, 0, 0],
    };
    state = {
      ...state,
      tieUp: {
        treadles: state.tieUp.treadles.map((t, i) =>
          i === 0 ? { ...t, mask: 0b0001 } : t,
        ),
      },
      shuttle: { pick: 0, color: 'A', segmentStart: 0 },
    };
    seedPersistence(state);

    const tabA = openTab();
    const tabB = openTab();
    expect(tabA.getState().version).toBe(0);
    expect(tabB.getState().version).toBe(0);

    // A 先报完成功（版本 0→1 落盘）
    const a = tabA.dispatch({ type: 'advance', expectedVersion: 0 });
    expect(a.kind).toBe('applied');
    expect(tabA.getState().wovenCount).toBe(1);
    expect(tabA.getState().version).toBe(1);

    // B 仍拿着旧视图（version 0）尝试报完同一纬 → CAS 失败、退回
    const b = tabB.dispatch({ type: 'advance', expectedVersion: 0 });
    expect(b.kind).toBe('stale');
    if (b.kind !== 'stale') throw new Error('应当 stale');
    expect(b.latest.wovenCount).toBe(1); // 退回时带回最新状态
    expect(tabB.getState().wovenCount).toBe(1); // 本页已同步为最新
    expect(tabB.getState().version).toBe(1);

    // 落盘记录只推进了一次
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as {
      wovenCount: number;
      version: number;
    };
    expect(stored.wovenCount).toBe(1);
    expect(stored.version).toBe(1);
  });

  it('换梭确认遇到过期版本被退回，状态保持最新页的结果', () => {
    let state = createInitialState();
    state = { ...state, colors: ['A', '', '', ''] };
    seedPersistence(state);

    const tabA = openTab();
    const tabB = openTab();

    // A 改了色号（版本推进），B 拿着旧版本确认
    tabA.dispatch({ type: 'setPickColor', pick: 0, color: 'B' });
    const stale = tabB.dispatch({ type: 'confirmShuttle', expectedVersion: 0 });
    expect(stale.kind).toBe('stale');
    expect(tabB.getState().colors[0]).toBe('B'); // 已同步最新
    expect(tabB.getState().shuttle).toBeNull(); // 退回的确认未写入
  });

  it('storage 事件只处理本应用的 key，其它 key 不触发同步', () => {
    const tabA = openTab();
    const tabB = openTab();
    tabA.dispatch({ type: 'setPickColor', pick: 0, color: 'A' });

    const event = new StorageEvent('storage', { key: 'some-other-key' });
    window.dispatchEvent(event);
    expect(tabB.getState().version).toBe(0);
  });
});
