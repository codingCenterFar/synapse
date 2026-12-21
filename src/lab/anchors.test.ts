import { expect, it } from 'vitest';
import { parameterInputs } from '../assistant/form-parameters';
import { createOperationNode, OPERATIONS } from '../workflow/catalog';
import { labelCenters, pinsFor } from './anchors';
import { partFor, pathsForPart } from './device-parts';

it.each(OPERATIONS.map((op) => [op.code]))(
  'uses visible field keys on the matching instrument %s',
  (code) => {
    const fields = parameterInputs(createOperationNode(code, { x: 0, y: 0 }));
    const pins = pinsFor(code, fields);
    expect(pins.length).toBeGreaterThanOrEqual(2);
    expect(pins.length).toBeLessThanOrEqual(3);
    for (const pin of pins) {
      expect(partFor(code, pin.field.id)).toBe(pin.part);
      expect(pathsForPart(code, pin.part)).toContain(pin.field.id);
    }
    for (const field of fields) {
      // Even fields which have no physical anchor must be selectable.
      const focused = pinsFor(code, fields, field.id);
      expect(focused.some((pin) => pin.field.id === field.id)).toBe(true);
      expect(
        Math.max(...['left', 'right'].map((s) => focused.filter((pin) => pin.side === s).length)),
      ).toBeLessThanOrEqual(2);
    }
  },
);

it('retains a visible proposal, supports explicit field focus, never invents parts', () => {
  const code = 'ACT-REP-TASK';
  const fields = parameterInputs(createOperationNode(code, { x: 0, y: 0 }));
  const proposed = 'outcome_params.evaporator_time';
  const pins = pinsFor(code, fields, undefined, [{ id: proposed, before: '', after: '40 min' }]);
  expect(pins.find((pin) => pin.part === '旋转瓶')).toMatchObject({
    field: { id: proposed },
    after: '40 min',
  });
  expect(
    pinsFor(code, fields, 'container_type', [{ id: proposed, before: '', after: '40 min' }]).find(
      (pin) => pin.part === '旋转瓶',
    )?.field.id,
  ).toBe('container_type');
  expect(pinsFor('ACT-unknown', fields)).toMatchObject([{ part: '操作参数' }]);
  expect(pinsFor('ACT-unknown', [])).toHaveLength(0);
  expect(pathsForPart(code, 'constructor')).toEqual([]);
});

it('keeps the labels separate when anchors cross or collapse in an overhead view', () => {
  const code = 'ACT-REP-TASK';
  const pins = pinsFor(code, parameterInputs(createOperationNode(code, { x: 0, y: 0 })));
  for (const [height, h] of [
    [100, 43],
    [180, 54],
    [300, 54],
  ]) {
    for (const y of [-50, 0, 45, 75, 160, 280, 440]) {
      const points = pins.map((_, i) => ({ x: 120, y: i === 2 ? 80 : y, visible: true }));
      const centers = labelCenters(pins, points, height, h);
      expect(centers[2] - centers[0]).toBeGreaterThanOrEqual(h);
      for (const center of centers) {
        expect(center - h / 2).toBeGreaterThanOrEqual(0);
        expect(center + h / 2).toBeLessThanOrEqual(height);
      }
    }
  }
});
