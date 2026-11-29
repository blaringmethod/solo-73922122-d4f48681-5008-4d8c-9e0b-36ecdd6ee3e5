import { describe, expect, it } from 'vitest';
import {
  findColorSegments,
  hasColorScheme,
  nextShuttleChangeIndex,
  remainingInSegment,
  sameSegmentIdentity,
  segmentAt,
  segmentIdentityAt,
} from '../src/loom/segments';

describe('色段归并', () => {
  it('连续同色号归为一段，空色号不产生色段', () => {
    const colors = ['A', 'A', '', 'B', 'B', 'B', 'A'];
    expect(findColorSegments(colors)).toEqual([
      { start: 0, end: 1, color: 'A' },
      { start: 3, end: 5, color: 'B' },
      { start: 6, end: 6, color: 'A' },
    ]);
  });

  it('全空色号没有色段、不算有配色', () => {
    const colors = ['', '', ''];
    expect(findColorSegments(colors)).toEqual([]);
    expect(hasColorScheme(colors)).toBe(false);
  });

  it('首尾空色号与单纬色段处理正确', () => {
    const colors = ['', 'X', '', 'Y', ''];
    expect(findColorSegments(colors)).toEqual([
      { start: 1, end: 1, color: 'X' },
      { start: 3, end: 3, color: 'Y' },
    ]);
    expect(hasColorScheme(colors)).toBe(true);
  });

  it('segmentAt 越界与空色号返回 null', () => {
    const colors = ['A', 'A', ''];
    expect(segmentAt(colors, 0)).toEqual({ start: 0, end: 1, color: 'A' });
    expect(segmentAt(colors, 1)).toEqual({ start: 0, end: 1, color: 'A' });
    expect(segmentAt(colors, 2)).toBeNull();
    expect(segmentAt(colors, 9)).toBeNull();
    expect(segmentAt(colors, -1)).toBeNull();
  });
});

describe('本段剩余与换梭位置', () => {
  const colors = ['A', 'A', 'A', 'B', 'B', ''];

  it('remainingInSegment 含当前纬并随推进递减', () => {
    expect(remainingInSegment(colors, 0)).toBe(3);
    expect(remainingInSegment(colors, 1)).toBe(2);
    expect(remainingInSegment(colors, 2)).toBe(1);
    expect(remainingInSegment(colors, 3)).toBe(2);
    expect(remainingInSegment(colors, 5)).toBe(0); // 空色号
  });

  it('nextShuttleChangeIndex 指向下一不同色号纬；跳过空色号，末段返回 null', () => {
    expect(nextShuttleChangeIndex(colors, 0)).toBe(3);
    expect(nextShuttleChangeIndex(colors, 2)).toBe(3);
    // B 段（3-4）之后第 5 纬是空色号，不算换梭目标 → null
    expect(nextShuttleChangeIndex(colors, 3)).toBeNull();
    expect(nextShuttleChangeIndex(colors, 4)).toBeNull();
    expect(nextShuttleChangeIndex(colors, 5)).toBeNull();
  });

  it('段尾隔着空色号纬才到下一色段时，换梭位置跳过空纬', () => {
    const withGap = ['A', 'A', '', 'B'];
    expect(nextShuttleChangeIndex(withGap, 0)).toBe(3);
    expect(nextShuttleChangeIndex(withGap, 1)).toBe(3);
  });
});

describe('色段身份', () => {
  it('身份只看起点与色号，段尾变化不影响身份相等', () => {
    const colors = ['A', 'A', 'B'];
    expect(segmentIdentityAt(colors, 0)).toEqual({ start: 0, color: 'A' });
    expect(segmentIdentityAt(colors, 2)).toEqual({ start: 2, color: 'B' });
    expect(segmentIdentityAt(colors, 3)).toBeNull();

    expect(
      sameSegmentIdentity({ start: 0, color: 'A' }, { start: 0, color: 'A' }),
    ).toBe(true);
    expect(
      sameSegmentIdentity({ start: 0, color: 'A' }, { start: 1, color: 'A' }),
    ).toBe(false);
    expect(
      sameSegmentIdentity({ start: 0, color: 'A' }, { start: 0, color: 'B' }),
    ).toBe(false);
    expect(sameSegmentIdentity(null, { start: 0, color: 'A' })).toBe(false);
  });
});
