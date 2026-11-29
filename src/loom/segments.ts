/**
 * 配色与色段（换梭提示）纯逻辑，无 DOM 依赖，可单测。
 *
 * 约定：
 * - colors 与 picks 等长，每项是该纬的色号字符串，'' 表示该纬尚未填色号。
 * - 连续相同的“非空”色号归为一个色段；未填色号的纬不属于任何色段。
 * - 色段身份 = 起点纬（0-based）+ 色号；只要二者之一变化，旧的换梭确认即失效。
 */

export interface ColorSegment {
  /** 起点纬索引（0-based，含） */
  start: number;
  /** 终点纬索引（0-based，含） */
  end: number;
  color: string;
}

export interface SegmentIdentity {
  start: number;
  color: string;
}

/** 把连续同色号（非空）的纬归成色段；空色号纬跳过，不产生色段。 */
export function findColorSegments(colors: readonly string[]): ColorSegment[] {
  const segments: ColorSegment[] = [];
  let i = 0;
  while (i < colors.length) {
    const color = colors[i];
    if (!color) {
      i += 1;
      continue;
    }
    let end = i;
    while (end + 1 < colors.length && colors[end + 1] === color) {
      end += 1;
    }
    segments.push({ start: i, end, color });
    i = end + 1;
  }
  return segments;
}

/** 某一纬所属的色段；该纬未填色号或越界时返回 null。 */
export function segmentAt(colors: readonly string[], index: number): ColorSegment | null {
  if (index < 0 || index >= colors.length) return null;
  if (!colors[index]) return null;
  for (const segment of findColorSegments(colors)) {
    if (index >= segment.start && index <= segment.end) return segment;
  }
  return null;
}

/** 当前纬的色段身份（起点 + 色号），无配色段时为 null。 */
export function segmentIdentityAt(
  colors: readonly string[],
  index: number,
): SegmentIdentity | null {
  const segment = segmentAt(colors, index);
  return segment ? { start: segment.start, color: segment.color } : null;
}

export function sameSegmentIdentity(
  a: SegmentIdentity | null,
  b: SegmentIdentity | null,
): boolean {
  if (a === null || b === null) return false;
  return a.start === b.start && a.color === b.color;
}

/** 本段还剩几纬（含当前纬）；当前纬不在色段中时返回 0。 */
export function remainingInSegment(colors: readonly string[], index: number): number {
  const segment = segmentAt(colors, index);
  return segment ? segment.end - index + 1 : 0;
}

/**
 * 下一次换梭所在纬的索引（0-based）：本段结束后，第一个“色号不同且非空”的纬。
 * 段尾后的空色号纬不计为换梭（尚未填色号），继续向后找；若后续没有不同色号的纬，
 * 返回 null（本段已是最后一个有效色段）。
 */
export function nextShuttleChangeIndex(
  colors: readonly string[],
  index: number,
): number | null {
  const segment = segmentAt(colors, index);
  if (!segment) return null;
  for (let i = segment.end + 1; i < colors.length; i += 1) {
    if (colors[i] && colors[i] !== segment.color) return i;
  }
  return null;
}

/** 是否存在任何已填色号（用于区分“有配色”与旧存档/未配色场景）。 */
export function hasColorScheme(colors: readonly string[]): boolean {
  return colors.some((color) => color !== '');
}
