/**
 * Local mock process used only to verify the Dashboard execution engine
 * (timeouts, cancellation, crashes and non-zero exit codes).
 *
 * - Pure Node.js, no imports, no network access, no file writes.
 * - The behaviour is chosen by the server from a fixed allowlist; it is never taken from user input.
 *
 * Usage: node mock-process.mjs <behaviour>
 *   exit-0   print a few lines and exit with code 0
 *   exit-3   print a few lines and exit with code 3
 *   crash    throw an uncaught error (exit code 1)
 *   hang     keep printing until killed (for timeout / cancel tests)
 */
const behaviour = process.argv[2];
const ALLOWED = new Set(['exit-0', 'exit-3', 'crash', 'hang']);

if (!ALLOWED.has(behaviour)) {
  console.error(`mock-process: unknown behaviour "${behaviour}"`);
  process.exit(64);
}

console.log(`mock-process: started (behaviour=${behaviour}, pid=${process.pid})`);
console.error('mock-process: this line is written to stderr');

if (behaviour === 'exit-0') {
  console.log('mock-process: done');
  process.exit(0);
}
if (behaviour === 'exit-3') {
  console.log('mock-process: exiting with code 3');
  process.exit(3);
}
if (behaviour === 'crash') {
  setTimeout(() => {
    throw new Error('mock-process: intentional crash');
  }, 100);
}
if (behaviour === 'hang') {
  let n = 0;
  setInterval(() => console.log(`mock-process: still running (${++n})`), 500);
}
