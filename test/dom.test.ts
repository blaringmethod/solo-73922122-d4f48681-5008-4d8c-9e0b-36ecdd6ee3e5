import { describe, expect, it, beforeEach } from 'vitest';
import { mountApp } from '../src/ui/app';
import { Store, createInitialState } from '../src/loom/store';

/** 按可见文字找按钮。 */
function findButton(root: HTMLElement, text: string): HTMLButtonElement {
  const btn = [...root.querySelectorAll('button')].find((b) =>
    (b.textContent ?? '').includes(text),
  ) as HTMLButtonElement | undefined;
  if (!btn) throw new Error(`找不到按钮：${text}`);
  return btn;
}

function findButtons(root: HTMLElement, text: string): HTMLButtonElement[] {
  return [...root.querySelectorAll('button')].filter((b) =>
    (b.textContent ?? '').includes(text),
  ) as HTMLButtonElement[];
}

describe('真实 DOM 交互', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    localStorage.clear();
  });

  it('渲染四个分区与初始 4 纬', () => {
    const root = document.getElementById('app') as HTMLElement;
    mountApp(root, new Store(createInitialState()));
    expect(root.textContent).toContain('① 纹板与配色');
    expect(root.textContent).toContain('② 踏板实绑');
    expect(root.textContent).toContain('③ 下一纬踩法与换梭指引');
    expect(root.textContent).toContain('④ 改绑清单（未织纬）');
    expect(root.querySelectorAll('.pick-row').length).toBe(4);
    expect(root.querySelectorAll('.treadle-row').length).toBe(6);
  });

  it('未选综框时不能报完；选框并绑板后可报完且进度推进', () => {
    const root = document.getElementById('app') as HTMLElement;
    const store = new Store(createInitialState());
    mountApp(root, store);

    // 初始第 1 纬未选框，报完按钮禁用
    expect(findButton(root, '报完本纬').disabled).toBe(true);

    // 第 1 纬选综1（第一行的第一个综框按钮）
    const firstPick = root.querySelector('.pick-row') as HTMLElement;
    (firstPick.querySelectorAll('.shaft-pill')[0] as HTMLButtonElement).click();
    // 左1 绑综1（第一个踏板行的第一个综框按钮）
    const firstTreadle = root.querySelector('.treadle-row') as HTMLElement;
    (firstTreadle.querySelectorAll('.shaft-pill')[0] as HTMLButtonElement).click();

    // 现在可织，报完按钮可用；指引出现“单踩 左1”
    expect(findButton(root, '报完本纬').disabled).toBe(false);
    expect(root.textContent).toContain('单踩 左1');

    findButton(root, '报完本纬').click();
    expect(store.getState().wovenCount).toBe(1);
    expect(root.textContent).toContain('进度 1 / 4');
    // 重渲染后重新查询第 1 纬，应标记为已织
    const firstPickAfter = root.querySelector('.pick-row') as HTMLElement;
    expect(firstPickAfter.textContent).toContain('已织');
  });

  it('合提不精确时提示不能织；计算清单后改动实绑会撤下清单', () => {
    const root = document.getElementById('app') as HTMLElement;
    const store = new Store(createInitialState());
    mountApp(root, store);
    store.dispatch({ type: 'setPickCount', count: 1 });

    // 第 1 纬要求 综1＋综2
    const firstPick = root.querySelector('.pick-row') as HTMLElement;
    const pickPills = firstPick.querySelectorAll('.shaft-pill');
    (pickPills[0] as HTMLButtonElement).click();
    (pickPills[1] as HTMLButtonElement).click();

    // 左1 只绑综1 → 单踩不精确，不能织
    const firstTreadle = root.querySelector('.treadle-row') as HTMLElement;
    (firstTreadle.querySelectorAll('.shaft-pill')[0] as HTMLButtonElement).click();
    expect(findButton(root, '报完本纬').disabled).toBe(true);
    expect(root.textContent).toContain('现在不能织这一纬');

    // 计算改绑清单（此时按钮应可用）
    findButton(root, '计算最少改绑清单').click();
    expect(store.getState().plan).not.toBeNull();
    expect(root.textContent).toContain('最少改绑');

    // 改动任一实绑 → 旧清单撤下（含“无需改绑”结论在内的清单面板都应消失）
    const secondTreadle = root.querySelectorAll('.treadle-row')[1] as HTMLElement;
    (secondTreadle.querySelectorAll('.shaft-pill')[0] as HTMLButtonElement).click();
    expect(store.getState().plan).toBeNull();
    expect(root.querySelector('.change-table')).toBeNull();
    expect(root.textContent).not.toContain('无需改绑');
    expect(root.textContent).toContain('计算最少改绑清单');
  });

  it('锁定切换与配不齐提示：全锁定且无法配齐时保留进度并明确提示', () => {
    const root = document.getElementById('app') as HTMLElement;
    const store = new Store(createInitialState());
    mountApp(root, store);
    store.dispatch({ type: 'setPickCount', count: 1 });

    // 第 1 纬选综2
    const firstPick = root.querySelector('.pick-row') as HTMLElement;
    (firstPick.querySelectorAll('.shaft-pill')[1] as HTMLButtonElement).click();

    // 六块踏板全部绑综1 并锁定
    const treadleRows = root.querySelectorAll('.treadle-row');
    treadleRows.forEach((row) => {
      (row.querySelectorAll('.shaft-pill')[0] as HTMLButtonElement).click();
      findButton(row as HTMLElement, '可改绑').click();
    });
    expect(store.getState().tieUp.treadles.every((t) => t.locked)).toBe(true);
    expect(findButtons(root, '已锁定').length).toBe(6);

    // 计算清单 → 配不齐
    findButton(root, '计算最少改绑清单').click();
    expect(root.textContent).toContain('余纬配不齐');
    expect(store.getState().plan).not.toBeNull();

    // 实绑与进度未被改动
    expect(store.getState().wovenCount).toBe(0);
    expect(store.getState().tieUp.treadles.every((t) => t.mask === 0b0001 && t.locked)).toBe(true);
  });

  it('纬数增减限制在 1..24', () => {
    const root = document.getElementById('app') as HTMLElement;
    const store = new Store(createInitialState());
    mountApp(root, store);

    const ctl = (): HTMLElement => root.querySelector('.count-ctl') as HTMLElement;
    for (let i = 0; i < 30; i += 1) {
      (ctl().querySelectorAll('button')[1] as HTMLButtonElement).click();
    }
    expect(store.getState().pickCount).toBe(24);
    expect(ctl().querySelectorAll('button')[1].disabled).toBe(true);
    expect(root.querySelectorAll('.pick-row').length).toBe(24);

    for (let i = 0; i < 30; i += 1) {
      (ctl().querySelectorAll('button')[0] as HTMLButtonElement).click();
    }
    expect(store.getState().pickCount).toBe(1);
    expect(ctl().querySelectorAll('button')[0].disabled).toBe(true);
  });
});

describe('换梭提示与确认（真实 DOM）', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    localStorage.clear();
  });

  /** 配出 3 纬 A/A/B、第 1 纬综1、左1 绑综1 的可织场景。 */
  function setupColored(): { root: HTMLElement; store: Store } {
    const root = document.getElementById('app') as HTMLElement;
    const store = new Store(createInitialState());
    mountApp(root, store);
    store.dispatch({ type: 'setPickCount', count: 3 });
    store.dispatch({ type: 'setPickColor', pick: 0, color: 'A' });
    store.dispatch({ type: 'setPickColor', pick: 1, color: 'A' });
    store.dispatch({ type: 'setPickColor', pick: 2, color: 'B' });
    store.dispatch({ type: 'togglePickShaft', pick: 0, shaftBit: 0 });
    store.dispatch({ type: 'togglePickShaft', pick: 1, shaftBit: 0 });
    store.dispatch({ type: 'togglePickShaft', pick: 2, shaftBit: 0 });
    store.dispatch({ type: 'toggleTreadleShaft', treadle: 0, shaftBit: 0 });
    return { root, store };
  }

  it('色段提示显示本段剩余纬数与下一次换梭位置', () => {
    const { root } = setupColored();
    const text = root.textContent ?? '';
    expect(text).toContain('本段还剩 2 纬');
    expect(text).toContain('第 3 纬');
    expect(text).toContain('换为色号 B');
    expect(text).toContain('色段起点');
  });

  it('有配色未确认时报完禁用；确认后可报完，同段第二纬确认照用', () => {
    const { root, store } = setupColored();
    const reportBtn = (): HTMLButtonElement => findButton(root, '报完本纬');
    expect(reportBtn().disabled).toBe(true);
    expect(root.textContent).toContain('尚未确认梭色');

    findButton(root, '确认梭色与本段一致').click();
    expect(store.getState().shuttle).not.toBeNull();
    expect(root.textContent).toContain('换梭已确认');
    expect(reportBtn().disabled).toBe(false);

    reportBtn().click();
    expect(store.getState().wovenCount).toBe(1);
    // 进入同段第 2 纬：确认仍有效，无需再确认即可报完
    expect(root.textContent).toContain('本段还剩 1 纬');
    expect(findButtons(root, '确认梭色与本段一致').length).toBe(0);
    expect(reportBtn().disabled).toBe(false);

    reportBtn().click();
    expect(store.getState().wovenCount).toBe(2);
    // 进入 B 段：确认失效，必须重新确认
    expect(root.textContent).toContain('尚未确认梭色');
    expect(reportBtn().disabled).toBe(true);
  });

  it('改当前纬色号后确认失效（即使能织也不能报完），改回也不自动恢复', () => {
    const { root, store } = setupColored();
    findButton(root, '确认梭色与本段一致').click();
    expect(store.getState().shuttle).not.toBeNull();

    // 改当前纬（第 1 纬）色号 A→C：当前段色号改变
    const firstPick = root.querySelector('.pick-row') as HTMLElement;
    const input = firstPick.querySelector('.color-input') as HTMLInputElement;
    input.value = 'C';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.getState().shuttle).toBeNull();
    expect(findButton(root, '报完本纬').disabled).toBe(true);
    expect(root.textContent).toContain('尚未确认梭色');

    // 改回 A：确认不自动恢复，仍需重新确认
    input.value = 'A';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.getState().shuttle).toBeNull();
    expect(findButton(root, '报完本纬').disabled).toBe(true);
  });

  it('只改段尾/别段：当前确认照用，报完仍可用', () => {
    const { root, store } = setupColored();
    findButton(root, '确认梭色与本段一致').click();

    // 改别段（第 3 纬 B→C），当前 A 段身份不变
    const thirdPick = root.querySelectorAll('.pick-row')[2] as HTMLElement;
    const inputB = thirdPick.querySelector('.color-input') as HTMLInputElement;
    inputB.value = 'C';
    inputB.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.getState().shuttle).not.toBeNull();
    expect(findButton(root, '报完本纬').disabled).toBe(false);
  });

  it('无配色（空色号）时不要求确认，能织即可报完', () => {
    const root = document.getElementById('app') as HTMLElement;
    const store = new Store(createInitialState());
    mountApp(root, store);
    store.dispatch({ type: 'setPickCount', count: 1 });
    const firstPick = root.querySelector('.pick-row') as HTMLElement;
    (firstPick.querySelectorAll('.shaft-pill')[0] as HTMLButtonElement).click();
    const firstTreadle = root.querySelector('.treadle-row') as HTMLElement;
    (firstTreadle.querySelectorAll('.shaft-pill')[0] as HTMLButtonElement).click();

    expect(root.textContent).toContain('本纬未填色号');
    expect(findButtons(root, '确认梭色与本段一致').length).toBe(0);
    expect(findButton(root, '报完本纬').disabled).toBe(false);
  });
});

describe('两标签页：改色后旧标签页尝试报完被退回', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '<div id="tab-a"></div><div id="tab-b"></div>';
  });

  it('A 页改色后，B 页（旧视图）报完被退回并显示最新状态，进度只记一次', () => {
    // 预置共享存档：2 纬同色 A、能织、已确认，version=0
    const seed = createInitialState();
    const seeded: typeof seed = {
      ...seed,
      pickCount: 2,
      picks: [0b0001, 0b0001],
      colors: ['A', 'A'],
      tieUp: {
        treadles: seed.tieUp.treadles.map((t, i) =>
          i === 0 ? { ...t, mask: 0b0001 } : t,
        ),
      },
      shuttle: { pick: 0, color: 'A', segmentStart: 0 },
    };
    const { plan: _plan, ...persisted } = seeded;
    localStorage.setItem('four-shaft-loom-state-v1', JSON.stringify(persisted));

    const rootA = document.getElementById('tab-a') as HTMLElement;
    const rootB = document.getElementById('tab-b') as HTMLElement;
    const tabA = new Store();
    const tabB = new Store();
    mountApp(rootA, tabA);
    mountApp(rootB, tabB);

    // 两页初始一致：第 1 纬、色号 A、已确认、可报完
    expect(findButton(rootB, '报完本纬').disabled).toBe(false);
    expect(tabA.getState().version).toBe(0);
    expect(tabB.getState().version).toBe(0);

    // A 页把第 1 纬色号 A 改成 C：当前段身份变化、确认失效、版本推进到 1
    tabA.dispatch({ type: 'setPickColor', pick: 0, color: 'C' });
    expect(tabA.getState().shuttle).toBeNull();
    expect(tabA.getState().version).toBe(1);

    // B 页此时仍是旧渲染快照（真实浏览器里 storage 事件异步到达，织工可能先点击）。
    // 点击旧快照上的“报完本纬”：CAS 发现 localStorage 版本已领先，退回并同步最新状态。
    findButton(rootB, '报完本纬').click();

    // 退回：B 页进度没有推进，且已同步到 A 页的最新色号 C
    expect(tabB.getState().wovenCount).toBe(0);
    expect(tabB.getState().version).toBe(1);
    expect(tabB.getState().colors[0]).toBe('C');
    expect(tabB.getState().shuttle).toBeNull();

    // 界面给出退回提示并显示最新状态（新色号、需重新确认、报完禁用）
    expect(rootB.textContent).toContain('操作已退回');
    expect(rootB.textContent).toContain('当前色号：C');
    expect(rootB.textContent).toContain('尚未确认梭色');
    expect(findButton(rootB, '报完本纬').disabled).toBe(true);

    // 落盘只保留 A 页的改色结果，没有任何报完记录
    const stored = JSON.parse(localStorage.getItem('four-shaft-loom-state-v1') ?? '{}') as {
      wovenCount: number;
      version: number;
      colors: string[];
    };
    expect(stored.wovenCount).toBe(0);
    expect(stored.version).toBe(1);
    expect(stored.colors).toEqual(['C', 'A']);

    tabA.destroy();
    tabB.destroy();
  });
});
