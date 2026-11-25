// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { bindSlider } from './useSlider';

const pointer = (type: string, clientX: number) =>
  Object.assign(new Event(type, { bubbles: true }), { button: 0, clientX, pointerId: 1 });

const track = () => {
  const node = document.createElement('div');
  node.getBoundingClientRect = () => ({ left: 0, width: 100, top: 0, height: 10, right: 100, bottom: 10, x: 0, y: 0, toJSON: () => ({}) });
  node.setPointerCapture = () => {};
  document.body.append(node);
  return node;
};

test('a drag reports every move and ends once, even when the options object is replaced mid-drag', () => {
  const node = track();
  const set = vi.fn();
  const onEnd = vi.fn();
  let opts = { min: 0, max: () => 200, step: 5, bigStep: 30, get: () => 0, set, onEnd };
  const unbind = bindSlider(node, () => opts);
  node.dispatchEvent(pointer('pointerdown', 10));
  opts = { ...opts }; // a re-render hands in fresh options
  node.dispatchEvent(pointer('pointermove', 50));
  node.dispatchEvent(pointer('pointerup', 50));
  expect(set.mock.calls.map((c) => c[0])).toEqual([20, 100]);
  expect(onEnd).toHaveBeenCalledTimes(1);
  unbind();
});
