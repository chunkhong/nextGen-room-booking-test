import { loadModules } from './modules';

/**
 * Prints the check result of the Dashboard modules: no HTTP server is started, Playwright is not run.
 * Usage: npm run modules            (human readable)
 *       npm run modules -- --json  (full JSON)
 */
const result = loadModules();

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`config file    : ${result.configFile}`);
  console.log(`config projects: ${result.configProjects.join(', ') || '(none)'}`);
  console.log(`modules shown  : ${result.modules.length}\n`);
  for (const m of result.modules) {
    const loop = m.testCases.filter((t) => t.inLoop).length;
    const projects =
      m.projectResolution === 'resolved'
        ? m.projects
            .map((p) => `${p.name} (${p.matchedBy}${p.dependencies.length ? `; deps: ${p.dependencies.join(',')}` : ''})`)
            .join(' | ') || '(none matched)'
        : 'UNRESOLVED';
    console.log(`- [${m.id}] ${m.name}`);
    console.log(`    name from   : ${m.nameSource}`);
    console.log(`    file        : ${m.file}`);
    console.log(`    ticket      : ${m.ticketId ?? '(none)'}${m.ticketIdSource ? `  [${m.ticketIdSource}]` : ''}`);
    const others = m.ticketCandidates.filter((c) => c.value !== m.ticketId);
    if (others.length) console.log(`    other refs  : ${others.map((c) => `${c.value} [${c.source}]`).join('; ')}`);
    console.log(`    projects    : ${projects}`);
    console.log(`    test cases  : ${m.testCases.length}${loop ? ` (${loop} in loops)` : ''}`);
    console.log(`    safety      : ${m.safety.level}`);
    console.log(`    dry-run     : ${m.runnable ? 'yes' : `no — ${m.notRunnableReason}`}`);
    for (const n of m.projectNotes) console.log(`    note        : ${n}`);
  }
  console.log(`\nregistered but hidden: ${result.hiddenRegistered.length}`);
  for (const h of result.hiddenRegistered) console.log(`  - ${h.file}: ${h.reason}`);
  console.log(`\nunregistered files with test declarations: ${result.unregistered.length}`);
  for (const u of result.unregistered) console.log(`  - ${u.file} (${u.testCount}): ${u.reason}`);
  for (const w of result.warnings) console.log(`WARNING: ${w}`);
}
