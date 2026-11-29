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
    expect(root.textContent).toContain('① 纹板录入');
    expect(root.textContent).toContain('② 踏板实绑');
    expect(root.textContent).toContain('③ 下一纬踩法指引');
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
