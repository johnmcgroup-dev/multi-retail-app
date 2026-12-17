// Runs automatically before `npm run dev`, `npm run build` and `npm test`.
//
// When project files are updated (for example from a zip), new packages may have
// been added to package.json that are not installed on this computer yet - which
// shows up as "Failed to resolve import ...". This finds any package that is
// declared but missing and installs it, so nobody has to remember `npm install`.
import { existsSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const declared = [...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})];
const missing = declared.filter((name) => !existsSync(`node_modules/${name}/package.json`));

if (missing.length === 0) process.exit(0);

console.log(`\nMissing packages: ${missing.join(', ')}`);
console.log('This happens after the project files are updated. Installing them now...\n');

if (process.env.ENSURE_DEPS_DRY_RUN) process.exit(1); // used only to test this script

try {
  execSync('npm install', { stdio: 'inherit' });
} catch {
  console.error('\nCould not install automatically. Open a terminal in this folder and run:  npm install\n');
  process.exit(1);
}
