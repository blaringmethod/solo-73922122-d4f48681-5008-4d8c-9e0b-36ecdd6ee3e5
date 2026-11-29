import { h, on, type Child } from './dom';
import { Store, type LoomState, canReportCurrent, isShuttleCurrent } from '../loom/store';
import {
  MAX_PICKS,
  MIN_PICKS,
  SHAFT_COUNT,
  SIDE_SIZE,
  TREADLE_COUNT,
  canWeave,
  findActions,
  findMinRetiePlan,
  makeTreadleRef,
  maskLabel,
  treadleName,
  type PressAction,
  type RetiePlan,
} from '../loom/core';
import {
  findColorSegments,
  nextShuttleChangeIndex,
  remainingInSegment,
  segmentAt,
} from '../loom/segments';

function shaftPills(
  mask: number,
  onToggle: (bit: number) => void,
  size: 'sm' | 'md' = 'md',
): HTMLElement {
  const wrap = h('div', { class: `shaft-pills ${size === 'sm' ? 'sm' : ''}` });
  for (let bit = 0; bit < SHAFT_COUNT; bit += 1) {
    const active = Boolean(mask & (1 << bit));
    const btn = h(
      'button',
      {
        class: `shaft-pill ${active ? 'on' : ''}`,
        text: `${bit + 1}`,
        ariaLabel: `综框${bit + 1}`,
      },
    );
    on(btn, 'click', () => onToggle(bit));
    wrap.appendChild(btn);
  }
  return wrap;
}

function sectionCard(title: string, intro: string, body: Child): HTMLElement {
  return h('section', { class: 'card' },
    h('h2', {}, title),
    h('p', { class: 'intro' }, intro),
    h('div', { class: 'card-body' }, body),
  );
}

function renderPicks(store: Store, state: LoomState): HTMLElement {
  const segmentStarts = new Set(findColorSegments(state.colors).map((s) => s.start));
  const pickRows = state.picks.map((mask, i) => {
    const woven = i < state.wovenCount;
    const isNext = i === state.wovenCount;
    const invalid = mask === 0;
    const color = state.colors[i];
    const rowCls = [
      'pick-row',
      woven ? 'woven' : '',
      isNext ? 'next' : '',
      invalid ? 'invalid' : '',
    ].filter(Boolean).join(' ');

    const status = woven
      ? h('span', { class: 'tag tag-done', text: '已织' })
      : isNext
        ? h('span', { class: 'tag tag-next', text: '下一纬' })
        : h('span', { class: 'tag tag-pending', text: '待织' });

    const colorInput = on(
      h('input', {
        class: 'color-input',
        type: 'text',
        value: color,
        placeholder: '色号',
        ariaLabel: `第 ${i + 1} 纬色号`,
      }),
      'change',
      (e) => {
        store.dispatch({
          type: 'setPickColor',
          pick: i,
          color: (e.target as HTMLInputElement).value,
        });
      },
    );

    const colorTags: Child[] = [colorInput];
    if (color) {
      colorTags.push(h('span', { class: 'tag tag-color', text: `色号 ${color}` }));
    }
    if (segmentStarts.has(i)) {
      colorTags.push(h('span', { class: 'tag tag-seg', text: '色段起点' }));
    }

    return h('div', { class: rowCls },
      h('div', { class: 'pick-head' },
        h('span', { class: 'pick-no', text: `第 ${i + 1} 纬` }),
        status,
      ),
      h('div', { class: 'pick-color' }, colorTags),
      shaftPills(mask, (bit) => store.dispatch({ type: 'togglePickShaft', pick: i, shaftBit: bit })),
      h('div', { class: 'pick-req' },
        invalid
          ? h('span', { class: 'warn', text: '尚未选综框，至少选一框' })
          : h('span', { text: `要求提起：${maskLabel(mask)}` }),
      ),
    );
  });

  const countCtl = h('div', { class: 'count-ctl' },
    h('span', { class: 'count-label', text: '纬数（1–24）' }),
    on(
      h('button', { class: 'btn', text: '−', disabled: state.pickCount <= MIN_PICKS }),
      'click',
      () => store.dispatch({ type: 'setPickCount', count: state.pickCount - 1 }),
    ),
    h('span', { class: 'count-value', text: String(state.pickCount) }),
    on(
      h('button', { class: 'btn', text: '＋', disabled: state.pickCount >= MAX_PICKS }),
      'click',
      () => store.dispatch({ type: 'setPickCount', count: state.pickCount + 1 }),
    ),
  );

  const body = h('div', {},
    countCtl,
    h('div', { class: 'pick-list' }, pickRows),
  );
  return sectionCard(
    '① 纹板与配色',
    '最多 24 纬；每纬点选本纬需要提起的综框（综 1–4，至少选一框）并填色号。连续同色号的纬自动归为一个色段，已织纬仍可更正。',
    body,
  );
}

function renderTreadles(store: Store, state: LoomState): HTMLElement {
  const groups: Child[] = [];
  for (let sideStart = 0; sideStart < TREADLE_COUNT; sideStart += SIDE_SIZE) {
    const sideName = sideStart === 0 ? '左踏板' : '右踏板';
    const rows: Child[] = [];
    for (let offset = 0; offset < SIDE_SIZE; offset += 1) {
      const idx = sideStart + offset;
      const t = state.tieUp.treadles[idx];
      const ref = makeTreadleRef(idx);
      const lockBtn = on(
        h(
          'button',
          {
            class: `btn lock-btn ${t.locked ? 'locked' : ''}`,
            text: t.locked ? '🔒 已锁定' : '🔓 可改绑',
            title: t.locked ? '该踏板不能改绑，点击解除标记' : '标记为不能改绑的踏板',
          },
        ),
        'click',
        () => store.dispatch({ type: 'toggleTreadleLock', treadle: idx }),
      );
      rows.push(h('div', { class: `treadle-row ${t.locked ? 'locked' : ''}` },
        h('div', { class: 'treadle-head' },
          h('span', { class: 'treadle-name', text: treadleName(ref) }),
          lockBtn,
        ),
        shaftPills(t.mask, (bit) =>
          store.dispatch({ type: 'toggleTreadleShaft', treadle: idx, shaftBit: bit }), 'sm'),
        h('div', { class: 'treadle-mask' },
          t.mask === 0
            ? h('span', { class: 'muted', text: '留空（未绑综框）' })
            : h('span', { text: `实绑：${maskLabel(t.mask)}` }),
        ),
      ));
    }
    groups.push(h('div', { class: 'treadle-group' },
      h('h3', { text: sideName }),
      h('div', {}, rows),
    ));
  }
  return sectionCard(
    '② 踏板实绑',
    '登记左右各 3 个踏板实际绑了哪些综框，可留空；可锁定不能改绑的踏板，锁定项不参与改绑计算。',
    h('div', { class: 'treadle-grid' }, groups),
  );
}

function actionText(action: PressAction, state: LoomState): { main: string; sub: string } {
  if (action.kind === 'single') {
    const idx = action.t.side === 'L' ? action.t.index - 1 : SIDE_SIZE + action.t.index - 1;
    return {
      main: `单踩 ${treadleName(action.t)}`,
      sub: `该板实绑：${maskLabel(state.tieUp.treadles[idx].mask)}`,
    };
  }
  const li = action.left.index - 1;
  const ri = SIDE_SIZE + action.right.index - 1;
  const combined = state.tieUp.treadles[li].mask | state.tieUp.treadles[ri].mask;
  return {
    main: `${treadleName(action.left)} ＋ ${treadleName(action.right)}`,
    sub: `合提：${maskLabel(combined)}`,
  };
}

/**
 * 换梭提示面板：当前色号、本段还剩几纬、下一次在哪一纬换梭，以及换梭确认。
 */
function renderShuttlePanel(
  store: Store,
  state: LoomState,
  onStale: (text: string) => void,
): HTMLElement {
  const index = state.wovenCount;
  const color = state.colors[index];

  if (!color) {
    return h('div', { class: 'shuttle-panel' },
      h('div', { class: 'alert alert-muted' },
        h('strong', { text: '本纬未填色号。' }),
        h('span', { class: 'muted small', text: '无配色时不要求换梭确认，沿用原规则：当前实绑能织出本纬即可报完。' }),
      ),
    );
  }

  const segment = segmentAt(state.colors, index);
  const remaining = remainingInSegment(state.colors, index);
  const nextIdx = nextShuttleChangeIndex(state.colors, index);
  const confirmed = isShuttleCurrent(state);

  const infoItems: Child[] = [
    h('li', { text: `当前色号：${color}` }),
    segment
      ? h('li', {
          text: `本段范围：第 ${segment.start + 1}–${segment.end + 1} 纬（共 ${segment.end - segment.start + 1} 纬）`,
        })
      : null,
    h('li', { text: `本段还剩 ${remaining} 纬（含本纬）` }),
    nextIdx === null
      ? h('li', { text: '本段之后没有其它色号的纬了，无需再换梭。' })
      : h('li', {
          text: `下一次换梭：第 ${nextIdx + 1} 纬，由色号 ${color} 换为色号 ${state.colors[nextIdx]}。`,
        }),
  ];

  const confirmBox = confirmed
    ? h('div', { class: 'alert alert-ok' },
        h('strong', { text: '换梭已确认。' }),
        h('span', {
          class: 'small',
          text: `已于第 ${state.shuttle?.pick !== undefined ? state.shuttle.pick + 1 : index + 1} 纬确认梭色与本段（起点第 ${state.shuttle?.segmentStart !== undefined ? state.shuttle.segmentStart + 1 : '?'} 纬、色号 ${state.shuttle?.color ?? color}）一致。`,
        }),
      )
    : h('div', { class: 'alert alert-bad' },
        h('strong', { text: '尚未确认梭色。' }),
        h('span', { class: 'small', text: '请核对当前梭内色号与本段色号一致后确认；有配色时未确认不能报完。' }),
        on(
          h('button', {
            class: 'btn btn-primary',
            text: '确认梭色与本段一致',
          }),
          'click',
          () => {
            // 版本取自本次渲染快照：若另一标签页已抢先改动，本页快照即过期，CAS 会退回
            const outcome = store.dispatch({
              type: 'confirmShuttle',
              expectedVersion: state.version,
            });
            if (outcome.kind === 'stale') {
              onStale('另一处（如另一标签页）已改动纹板、配色或进度，请按下方最新的当前纬、色段起点、色号与确认状态核对后再操作。');
            }
          },
        ),
      );

  return h('div', { class: 'shuttle-panel' },
    h('ul', { class: 'shuttle-info' }, infoItems),
    confirmBox,
  );
}

function renderGuide(
  store: Store,
  state: LoomState,
  notice: { text: string } | null,
  onStale: (text: string) => void,
): HTMLElement {
  let body: Child;
  if (state.wovenCount >= state.pickCount) {
    body = h('div', { class: 'alert alert-ok' },
      h('strong', { text: '全部纬数已报完。' }),
      h('span', { text: '可在上方更正纹板、配色或继续调整实绑；如需重织可撤回报完。' }),
    );
  } else {
    const target = state.picks[state.wovenCount];
    const invalid = target === 0;
    const actions = invalid ? [] : findActions(target, state.tieUp);
    const weavable = !invalid && canWeave(target, state.tieUp);
    const reportable = canReportCurrent(state);
    const color = state.colors[state.wovenCount];

    const actionCards = actions.map((action) => {
      const { main, sub } = actionText(action, state);
      return h('li', { class: 'action-item' },
        h('span', { class: 'action-main', text: main }),
        h('span', { class: 'action-sub', text: sub }),
      );
    });

    const missingConfirm = Boolean(color) && !isShuttleCurrent(state);
    const advanceTitle = invalid
      ? '该纬纹板未选综框，不能报完'
      : !weavable
        ? '只有当前实绑能织出本纬时才能报完'
        : missingConfirm
          ? '有配色时需先确认梭色与当前色段一致才能报完'
          : '';

    body = h('div', {},
      notice ? h('div', { class: 'alert alert-stale', role: 'alert' },
        h('strong', { text: '操作已退回：' }),
        h('span', { class: 'small', text: notice.text }),
      ) : null,
      h('div', { class: 'guide-head' },
        h('div', {},
          h('div', { class: 'guide-title', text: `第 ${state.wovenCount + 1} 纬` }),
          invalid
            ? h('div', { class: 'warn', text: '该纬纹板未选综框，请先回到①补全。' })
            : h('div', { class: 'guide-req', text: `要求提起：${maskLabel(target)}` }),
        ),
        h('div', { class: 'progress-text', text: `进度 ${state.wovenCount} / ${state.pickCount}` }),
      ),
      renderShuttlePanel(store, state, () => {
        onStale('另一处（如另一标签页）已改动纹板、配色或进度，请按下方最新的当前纬、色段起点、色号与确认状态核对后再操作。');
      }),
      weavable
        ? h('div', { class: 'alert alert-ok' },
            h('strong', { text: '可以织：' }),
            h('span', { text: '按实绑，下列任一踩法合提的综框与本纬要求完全相同。' }),
            h('ul', { class: 'action-list' }, actionCards),
          )
        : h('div', { class: 'alert alert-bad' },
            h('strong', { text: '现在不能织这一纬。' }),
            h('span', {
              text: invalid
                ? '纹板尚未选框。'
                : '当前实绑下，无论单踩一板还是左右各踩一板，都无法恰好合提出本纬要求的综框。可先在④计算改绑清单。',
            }),
          ),
      h('div', { class: 'guide-actions' },
        on(
          h('button', {
            class: 'btn btn-primary',
            text: '报完本纬',
            disabled: !reportable,
            title: advanceTitle,
          }),
          'click',
          () => {
            const outcome = store.dispatch({
              type: 'advance',
              expectedVersion: state.version,
            });
            if (outcome.kind === 'stale') {
              onStale('另一处（如另一标签页）已改动当前纬、色段起点、色号、确认状态或进度，本纬报完未记录；请按页面最新状态核对后再操作。');
            }
          },
        ),
        on(
          h('button', {
            class: 'btn',
            text: '撤回上一纬报完',
            disabled: state.wovenCount === 0,
          }),
          'click',
          () => store.dispatch({ type: 'undo' }),
        ),
        on(
          h('button', {
            class: 'btn btn-ghost',
            text: '进度归零',
            disabled: state.wovenCount === 0,
          }),
          'click',
          () => store.dispatch({ type: 'resetProgress' }),
        ),
      ),
    );
  }
  return sectionCard(
    '③ 下一纬踩法与换梭指引',
    '按连续同色号归段，提示本段剩余纬数与下一次换梭位置；有配色时，须先确认梭色与当前色段一致、且当前实绑能织出本纬，才可报完。',
    body,
  );
}

function planSummary(plan: RetiePlan, state: LoomState): HTMLElement {
  const rows = plan.changes.map((c) =>
    h('tr', {},
      h('td', { text: `${c.side === 'L' ? '左' : '右'}${c.index}` }),
      h('td', { text: maskLabel(c.from) }),
      h('td', { class: 'arrow', text: '→' }),
      h('td', { text: maskLabel(c.to) }),
    ),
  );

  const fullTie = plan.tieUp.treadles.map((t, i) => {
    const ref = makeTreadleRef(i);
    return h('li', {
      class: `plan-tie-item ${t.locked ? 'locked' : ''}`,
      text: `${treadleName(ref)}${t.locked ? '（锁定）' : ''}：${maskLabel(t.mask)}`,
    });
  });

  return h('div', {},
    plan.cost === 0
      ? h('div', { class: 'alert alert-ok' },
          h('strong', { text: '无需改绑：' }),
          h('span', { text: '当前实绑已能配齐全部余纬。' }),
        )
      : h('div', { class: 'alert alert-plan' },
          h('strong', { text: `最少改绑 ${plan.cost} 个踏板（仅计未锁定踏板）。` }),
          h('table', { class: 'change-table' },
            h('thead', {},
              h('tr', {},
                h('th', { text: '踏板' }),
                h('th', { text: '实绑' }),
                h('th', { text: '' }),
                h('th', { text: '改为' }),
              ),
            ),
            h('tbody', {}, rows),
          ),
        ),
    h('details', { class: 'plan-detail' },
      h('summary', { text: '查看改绑后的完整绑法' }),
      h('ul', { class: 'plan-tie-list' }, fullTie),
    ),
    h('p', { class: 'muted small', text: `清单基于当前进度（已织 ${state.wovenCount} 纬）与未织纬要求生成；改绑后请在②据实更新实绑。` }),
  );
}

function renderPlan(store: Store, state: LoomState): HTMLElement {
  const remaining = state.picks.slice(state.wovenCount);
  const hasInvalidPick = remaining.some((m) => m === 0);

  const computeBtn = on(
    h('button', {
      class: 'btn btn-primary',
      text: '计算最少改绑清单',
      disabled: hasInvalidPick,
      title: hasInvalidPick ? '还有未选综框的纬，请先补全纹板' : '',
    }),
    'click',
    () => {
      const result = findMinRetiePlan(remaining, state.tieUp);
      store.dispatch({ type: 'setPlan', plan: result });
    },
  );

  let panel: Child;
  if (remaining.length === 0) {
    panel = h('div', { class: 'alert alert-ok' },
      h('span', { text: '没有未织的纬，无需改绑。' }),
    );
  } else if (state.plan === null) {
    panel = h('div', { class: 'plan-toolbar' },
      computeBtn,
      h('p', {
        class: 'muted small',
        text: '实绑、锁定、织造进度或纹板一旦变动，旧清单会立即撤下；这里只显示最近一次针对当前数据的计算结果。',
      }),
    );
  } else if (!state.plan.feasible) {
    panel = h('div', {},
      h('div', { class: 'alert alert-bad' },
        h('strong', { text: '余纬配不齐。' }),
        h('span', {
          text: '在现有锁定踏板的限制下，不存在能配齐全部未织纬的绑法。实绑与织造进度均已保留，未做任何改动；若当前这一纬在③仍可织，依旧可以报完，之后可再重算。',
        }),
      ),
      on(h('button', { class: 'btn btn-ghost', text: '收起清单' }), 'click',
        () => store.dispatch({ type: 'dismissPlan' })),
    );
  } else {
    panel = h('div', {},
      planSummary(state.plan, state),
      h('div', { class: 'plan-toolbar' },
        on(h('button', { class: 'btn btn-ghost', text: '收起清单' }), 'click',
          () => store.dispatch({ type: 'dismissPlan' })),
      ),
    );
  }

  return sectionCard(
    '④ 改绑清单（未织纬）',
    '在尊重锁定踏板的前提下，为全部未织纬寻找需要改绑踏板数最少的一份绑法。',
    h('div', {}, panel),
  );
}

export function mountApp(root: HTMLElement, store: Store): void {
  // 过期退回提示只存活在当前页面视图里：任何成功的状态变更（含跨标签页同步）
  // 触发的重渲染都会把它清掉；只有显式的 stale 退回会重新设置。
  let notice: { text: string } | null = null;

  // 退回回调操作的是 mountApp 作用域内的 notice 绑定，保证随后 render 能读到
  const onStale = (text: string): void => {
    notice = { text };
    render();
  };

  const render = (): void => {
    const state = store.getState();
    const header = h('header', { class: 'app-header' },
      h('div', {},
        h('h1', { text: '四综手织机 · 织纬指引' }),
        h('p', { class: 'subtitle', text: '四综框、左右各三踏板：看色段换梭、看踩法织纬，再为余纬算最少改绑。' }),
      ),
      on(
        h('button', {
          class: 'btn btn-ghost',
          text: '全部重置',
          title: '清空纹板、配色、实绑、锁定与进度',
        }),
        'click',
        () => {
          if (window.confirm('确定清空全部录入与进度吗？')) {
            store.dispatch({ type: 'resetAll' });
          }
        },
      ),
    );

    root.replaceChildren(
      header,
      renderPicks(store, state),
      renderTreadles(store, state),
      renderGuide(store, state, notice, onStale),
      renderPlan(store, state),
      h('footer', { class: 'app-footer' },
        h('span', { class: 'muted small', text: '数据仅保存在本机浏览器（localStorage），不上传；同一浏览器的多个标签页共用一份记录，过期操作会自动退回并显示最新状态。' }),
      ),
    );
  };

  // 任何成功写入（含跨标签页 storage 同步）都会清掉旧的退回提示并重渲染
  store.subscribe(() => {
    notice = null;
    render();
  });
  render();
}
