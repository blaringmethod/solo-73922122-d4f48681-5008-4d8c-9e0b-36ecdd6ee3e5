import { describe, expect, it } from 'vitest';
import { Store, canReportCurrent, createInitialState, isShuttleCurrent } from '../src/loom/store';
import {
  canWeave,
  findActions,
  findMinRetiePlan,
  maskLabel,
  treadleName,
} from '../src/loom/core';

/**
 * 端到端走查：用真实 Store 驱动一遍“录入 → 先织 → 卡住 → 改绑 → 再织”的完整会话，
 * 覆盖需求里的关键业务规则。掩码 bit0..3 对应综1..4。
 */
describe('端到端：先织再改绑完整会话', () => {
  it('按实绑指引报完前几纬，卡住后计算最少改绑，按清单改绑后继续织完', () => {
    const store = new Store(createInitialState());

    // —— ① 录入 4 纬纹板：综1 / 综2 / 综1＋综2 / 综1＋综2＋综3＋综4 ——
    store.dispatch({ type: 'setPickCount', count: 4 });
    const picks: number[] = [0b0001, 0b0010, 0b0011, 0b1111];
    picks.forEach((mask, pick) => {
      for (let bit = 0; bit < 4; bit += 1) {
        if (mask & (1 << bit)) {
          store.dispatch({ type: 'togglePickShaft', pick, shaftBit: bit });
        }
      }
    });
    expect(store.getState().picks).toEqual(picks);

    // —— ② 登记实绑：左1=综1，左2=综2，其余留空 ——
    store.dispatch({ type: 'toggleTreadleShaft', treadle: 0, shaftBit: 0 });
    store.dispatch({ type: 'toggleTreadleShaft', treadle: 1, shaftBit: 1 });

    const state0 = store.getState();
    expect(canWeave(state0.picks[0], state0.tieUp)).toBe(true);
    expect(canWeave(state0.picks[1], state0.tieUp)).toBe(true);
    expect(canWeave(state0.picks[2], state0.tieUp)).toBe(false);
    expect(canWeave(state0.picks[3], state0.tieUp)).toBe(false);

    // 第 1 纬指引应包含“单踩左1”
    const actions1 = findActions(state0.picks[0], state0.tieUp);
    expect(actions1.some((a) => a.kind === 'single' && treadleName(a.t) === '左1')).toBe(true);

    // —— ③ 报完第 1、2 纬 ——
    store.dispatch({ type: 'advance' });
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(2);

    // —— 第 3 纬（综1＋综2）当前实绑织不了 ——
    const state2 = store.getState();
    expect(canWeave(state2.picks[2], state2.tieUp)).toBe(false);

    // 计算改绑清单（针对余纬：第 3、4 纬）
    const remaining = state2.picks.slice(state2.wovenCount);
    const plan = findMinRetiePlan(remaining, state2.tieUp);
    expect(plan.feasible).toBe(true);
    if (!plan.feasible) return;
    store.dispatch({ type: 'setPlan', plan });
    expect(store.getState().plan).not.toBeNull();

    // 方案必须真的能配齐两条余纬
    for (const t of remaining) {
      expect(canWeave(t, plan.tieUp)).toBe(true);
    }

    // —— ④ 规则：实绑一变，旧清单立即撤下 ——
    store.dispatch({ type: 'toggleTreadleShaft', treadle: 2, shaftBit: 0 });
    expect(store.getState().plan).toBeNull();
    // 撤下后重新计算仍可得到新清单
    const replan = findMinRetiePlan(remaining, store.getState().tieUp);
    expect(replan.feasible).toBe(true);
    if (replan.feasible) {
      store.dispatch({ type: 'setPlan', plan: replan });
      // 规则：锁定一变，清单同样撤下
      store.dispatch({ type: 'toggleTreadleLock', treadle: 0 });
      expect(store.getState().plan).toBeNull();
      store.dispatch({ type: 'toggleTreadleLock', treadle: 0 });
    }

    // —— ⑤ 按最终清单据实更新实绑 ——
    const latestPlan = findMinRetiePlan(remaining, store.getState().tieUp);
    expect(latestPlan.feasible).toBe(true);
    if (!latestPlan.feasible) return;
    latestPlan.tieUp.treadles.forEach((t, idx) => {
      const current = store.getState().tieUp.treadles[idx];
      if (current.mask !== t.mask) {
        for (let bit = 0; bit < 4; bit += 1) {
          const hasCurrent = Boolean(current.mask & (1 << bit));
          const hasTarget = Boolean(t.mask & (1 << bit));
          if (hasCurrent !== hasTarget) {
            store.dispatch({ type: 'toggleTreadleShaft', treadle: idx, shaftBit: bit });
          }
        }
      }
    });

    const state3 = store.getState();
    // 改绑后第 3、4 纬都可织，且进度仍是 2（没有被清零）
    expect(state3.wovenCount).toBe(2);
    expect(canWeave(state3.picks[2], state3.tieUp)).toBe(true);
    expect(canWeave(state3.picks[3], state3.tieUp)).toBe(true);

    // 第 3 纬的指引踩法合提必须恰好等于要求
    const actions3 = findActions(state3.picks[2], state3.tieUp);
    expect(actions3.length).toBeGreaterThan(0);
    for (const a of actions3) {
      if (a.kind === 'single') {
        const idx = a.t.side === 'L' ? a.t.index - 1 : 3 + a.t.index - 1;
        expect(state3.tieUp.treadles[idx].mask).toBe(state3.picks[2]);
      } else {
        const li = a.left.index - 1;
        const ri = 3 + a.right.index - 1;
        expect(state3.tieUp.treadles[li].mask | state3.tieUp.treadles[ri].mask).toBe(
          state3.picks[2],
        );
      }
    }

    // —— ⑥ 报完剩余两纬 ——
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(3);
    expect(store.getState().plan).toBeNull(); // 进度变化撤下清单
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(4);

    // —— ⑦ 撤回可以更正 ——
    store.dispatch({ type: 'undo' });
    expect(store.getState().wovenCount).toBe(3);
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(4);
  });

  it('配不齐时保留实绑与进度，当前能织的一纬仍可报完', () => {
    const store = new Store(createInitialState());
    store.dispatch({ type: 'setPickCount', count: 2 });
    // 第 1 纬：综1；第 2 纬：综2
    store.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 0 });
    store.dispatch({ type: 'togglePickShaft', pick: 1, shaftBit: 1 });

    // 六块踏板全部锁定为综1：综2 永远配不齐
    for (let i = 0; i < 6; i += 1) {
      store.dispatch({ type: 'toggleTreadleShaft', treadle: i, shaftBit: 0 });
      store.dispatch({ type: 'toggleTreadleLock', treadle: i });
    }

    const state0 = store.getState();
    expect(canWeave(state0.picks[0], state0.tieUp)).toBe(true);
    expect(canWeave(state0.picks[1], state0.tieUp)).toBe(false);

    // 余纬（两纬）在全锁定下配不齐
    const plan = findMinRetiePlan(state0.picks, state0.tieUp);
    expect(plan.feasible).toBe(false);
    store.dispatch({ type: 'setPlan', plan });

    // 实绑与进度原样保留
    expect(store.getState().tieUp.treadles.every((t) => t.mask === 0b0001 && t.locked)).toBe(true);
    expect(store.getState().wovenCount).toBe(0);

    // 当前第 1 纬仍可织、可报完
    expect(canWeave(store.getState().picks[0], store.getState().tieUp)).toBe(true);
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(1);
    expect(store.getState().plan).toBeNull();

    // 报完后再算：只剩综2，依旧配不齐
    const state1 = store.getState();
    const replan = findMinRetiePlan(state1.picks.slice(1), state1.tieUp);
    expect(replan.feasible).toBe(false);
  });

  it('纹板未选框（掩码 0）时不可报完且不允许计算清单', () => {
    const store = new Store(createInitialState());
    store.dispatch({ type: 'setPickCount', count: 1 });
    const state = store.getState();
    expect(state.picks[0]).toBe(0);
    expect(canWeave(0, state.tieUp)).toBe(false);
    expect(findMinRetiePlan([0], state.tieUp).feasible).toBe(false);
    expect(maskLabel(0)).toBe('空绑');
  });

  it('带配色完整会话：归段→确认→报完→换段重确认→改色失效→再确认→织完', () => {
    const store = new Store(createInitialState());
    store.dispatch({ type: 'setPickCount', count: 5 });
    // 色号：A A B B B；纹板全部要求综1；左1 绑综1 → 全程可织
    ['A', 'A', 'B', 'B', 'B'].forEach((color, pick) => {
      store.dispatch({ type: 'setPickColor', pick, color });
      store.dispatch({ type: 'togglePickShaft', pick, shaftBit: 0 });
    });
    store.dispatch({ type: 'toggleTreadleShaft', treadle: 0, shaftBit: 0 });

    // 有配色但未确认：第 1 纬不能报完
    expect(canReportCurrent(store.getState())).toBe(false);
    store.dispatch({ type: 'confirmShuttle' });
    expect(canReportCurrent(store.getState())).toBe(true);

    // A 段两纬：确认照用，连续报完
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(1);
    expect(isShuttleCurrent(store.getState())).toBe(true);
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(2);

    // 进入 B 段：确认失效，必须重新确认
    expect(isShuttleCurrent(store.getState())).toBe(false);
    expect(canReportCurrent(store.getState())).toBe(false);
    store.dispatch({ type: 'confirmShuttle' });
    expect(canReportCurrent(store.getState())).toBe(true);

    // 织到 B 段中段时改“当前纬”色号（第 4 纬 B→C）：当前段色号变化，确认立即失效
    store.dispatch({ type: 'advance' }); // 第 3 纬报完，wovenCount=3，当前为第 4 纬（B 段）
    expect(isShuttleCurrent(store.getState())).toBe(true);
    store.dispatch({ type: 'setPickColor', pick: 3, color: 'C' });
    expect(isShuttleCurrent(store.getState())).toBe(false);
    expect(canReportCurrent(store.getState())).toBe(false);

    // 重新确认后织完当前段（第 4 纬 C）
    store.dispatch({ type: 'confirmShuttle' });
    expect(canReportCurrent(store.getState())).toBe(true);
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(4);

    // 第 5 纬是独立的 B 段：进入新段需重新确认，未确认不能报完
    expect(isShuttleCurrent(store.getState())).toBe(false);
    expect(canReportCurrent(store.getState())).toBe(false);
    store.dispatch({ type: 'confirmShuttle' });
    expect(canReportCurrent(store.getState())).toBe(true);
    store.dispatch({ type: 'advance' });
    expect(store.getState().wovenCount).toBe(5);

    // 撤回报完回到第 5 纬：报完最后一纬时确认已随“无当前纬”清空，需重新确认
    store.dispatch({ type: 'undo' });
    expect(store.getState().wovenCount).toBe(4);
    expect(isShuttleCurrent(store.getState())).toBe(false);
    expect(canReportCurrent(store.getState())).toBe(false);
    store.dispatch({ type: 'confirmShuttle' });
    expect(canReportCurrent(store.getState())).toBe(true);
  });
});
