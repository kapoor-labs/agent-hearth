/** The steps that do work, with where each one sits. A repeat holds steps; it isn't one itself. */
export const eachStep = (steps) => steps.flatMap((step, index) => (step.type === 'repeat'
  ? step.steps.map((inner, at) => ({ step: inner, key: `steps.${index}.steps.${at}`, repeat: step }))
  : [{ step, key: `steps.${index}` }]));

export const hasRepeat = (definition) => definition.steps.some((step) => step.type === 'repeat');

/**
 * Every place a step can run, in order. A repeat keeps a place for each round up front,
 * so the number of a step never changes and folders, logs and Skip can rely on it.
 */
export function planSlots(definition) {
  const slots = [];
  definition.steps.forEach((step, position) => {
    if (step.type !== 'repeat') { slots.push({ idx: slots.length, step, position }); return; }
    for (let round = 1; round <= step.max; round++) {
      step.steps.forEach((inner, at) => slots.push({ idx: slots.length, step: inner, position, at, round, rounds: step.max, reviews: at === step.steps.length - 1, tests: inner.role === 'test' }));
    }
  });
  return slots;
}
