import { expect, test, vi } from 'vitest';
import { isShown, onShownChange, setNativeVisible } from './shown';

test('a covered or minimised window counts as not shown, and listeners hear each change once', () => {
  const cb = vi.fn();
  const off = onShownChange(cb);
  setNativeVisible(false);
  expect(isShown()).toBe(false);
  setNativeVisible(false);
  setNativeVisible(true);
  expect(isShown()).toBe(true);
  expect(cb.mock.calls).toEqual([[false], [true]]);
  off();
});
