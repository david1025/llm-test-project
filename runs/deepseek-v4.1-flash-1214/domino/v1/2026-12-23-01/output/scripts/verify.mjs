// Headless verification of the full AUREUM domino chain (Node + Rapier, no rendering).
//   node scripts/verify.mjs            -> full 319-domino chain + removal scenarios
import { createSim } from '../src/physics.js';

async function runFull(label, mutate) {
  const sim = await createSim();
  if (mutate) mutate(sim);
  sim.stepN(240);                         // 2 s settle
  const rest = sim.toppleCount;
  sim.launch(0, 30);                      // same trigger the UI uses when the first domino is clicked
  let done = null;
  for (let s = 1; s <= 150; s++) {
    sim.stepN(120);
    const rs = sim.regionStats();
    if (rs.core.toppled >= 1) { done = s; break; }
  }
  const rs = sim.regionStats();
  const total = Object.values(rs).reduce((a, v) => a + v.toppled, 0);
  console.log(`[${label}] restToppled=${rest} toppled=${total}/${sim.route.dominoes.length} core=${rs.core.toppled} time=${done ?? '>150'}s`);
  console.log('   ' + Object.entries(rs).map(([k, v]) => `${k}:${v.toppled}/${v.total}`).join('  '));
  return { sim, done, rs };
}

await runFull('full chain #1');
const r2 = await runFull('full chain #2');
if (r2.done === null) { console.error('FAILED: chain did not complete'); process.exit(1); }
// removal scenarios: removing a domino must physically break / divert the chain
await runFull('remove #90 (ascent)', (sim) => sim.removeDomino(90));
await runFull('remove #45 (upper fork)', (sim) => sim.removeDomino(45));
console.log('verify done');
