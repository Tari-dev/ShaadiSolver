import assert from 'node:assert/strict';

function matches(actual, expected) {
  if (expected instanceof RegExp) {
    return typeof actual === 'string' && expected.test(actual);
  }
  if (typeof expected === 'string') {
    return typeof actual === 'string' && actual.includes(expected);
  }
  return false;
}

export function expect(actual) {
  const make = (negated) => ({
    toBe(expected) {
      if (negated) assert.notStrictEqual(actual, expected);
      else assert.strictEqual(actual, expected);
    },
    toEqual(expected) {
      if (negated) assert.notDeepStrictEqual(actual, expected);
      else assert.deepStrictEqual(actual, expected);
    },
    toContain(expected) {
      let found;
      if (typeof actual === 'string') found = actual.includes(expected);
      else if (actual instanceof Set) found = actual.has(expected);
      else found = Array.from(actual ?? []).includes(expected);
      assert.strictEqual(found, !negated, `Expected ${JSON.stringify(actual)} ${negated ? 'not ' : ''}to contain ${String(expected)}`);
    },
    toHaveLength(expected) {
      assert.strictEqual(actual?.length, expected);
    },
    toMatch(expected) {
      assert.strictEqual(matches(actual, expected), !negated, `Expected ${String(actual)} ${negated ? 'not ' : ''}to match ${String(expected)}`);
    },
    toBeDefined() {
      assert.notStrictEqual(actual, undefined);
    },
    toBeUndefined() {
      assert.strictEqual(actual, undefined);
    },
    toBeTruthy() {
      assert.ok(negated ? !actual : actual);
    },
    toBeFalsy() {
      assert.ok(negated ? actual : !actual);
    },
    toBeNull() {
      assert.strictEqual(actual, null);
    },
    toBeLessThan(expected) {
      assert.ok(actual < expected, `Expected ${actual} < ${expected}`);
    },
    toBeLessThanOrEqual(expected) {
      assert.ok(actual <= expected, `Expected ${actual} <= ${expected}`);
    },
    toBeGreaterThan(expected) {
      assert.ok(actual > expected, `Expected ${actual} > ${expected}`);
    },
  });
  return { ...make(false), not: make(true) };
}

export default expect;
