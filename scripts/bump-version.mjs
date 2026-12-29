import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VALID_BUMP_MODES = new Set(['auto', 'major', 'minor', 'patch', 'none']);
const ZERO_SHA = /^0{40}$/;
const FULL_SHA = /^[0-9a-f]{40}$/i;
const RELEASE_COMMIT_SUBJECT = /^chore\(release\):/i;
const MAJOR_SUBJECT = /^[a-z]+(\([^)]+\))?!:/i;
const BREAKING_BODY = /^BREAKING[- ]CHANGE:/m;
const MINOR_SUBJECT = /^feat(\([^)]+\))?:/i;
const SEMVER_REGEX = /^(\d+)\.(\d+)\.(\d+)$/;

/**
 * Determines the semver bump type from an array of full git commit messages.
 * Ignores automated release commits (`chore(release):` or `[skip ci]`).
 */
export function determineBumpType(messages) {
  const relevant = messages
    .map((msg) => msg.trim())
    .filter((msg) => {
      if (!msg) return false;
      const subject = msg.split(/\r?\n/, 1)[0] ?? '';
      return !RELEASE_COMMIT_SUBJECT.test(subject) && !subject.includes('[skip ci]');
    });

  if (relevant.length === 0) {
    return 'none';
  }

  for (const msg of relevant) {
    const subject = msg.split(/\r?\n/, 1)[0] ?? '';
    if (MAJOR_SUBJECT.test(subject) || BREAKING_BODY.test(msg)) {
      return 'major';
    }
  }

  for (const msg of relevant) {
    const subject = msg.split(/\r?\n/, 1)[0] ?? '';
    if (MINOR_SUBJECT.test(subject)) {
      return 'minor';
    }
  }

  return 'patch';
}

/**
 * Increments a strict `X.Y.Z` semantic version string.
 */
export function incrementSemver(version, bumpType) {
  const match = SEMVER_REGEX.exec(version.trim());
  if (!match) {
    throw new Error(`Invalid semver version: "${version}"`);
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);

  if (bumpType === 'major') return `${major + 1}.0.0`;
  if (bumpType === 'minor') return `${major}.${minor + 1}.0`;
  if (bumpType === 'patch') return `${major}.${minor}.${patch + 1}`;
  return `${major}.${minor}.${patch}`;
}

function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

function tryGit(args, cwd) {
  try {
    return runGit(args, cwd);
  } catch {
    return null;
  }
}

function getCommitMessages(cwd) {
  const latestTag = tryGit(
    ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*.[0-9]*.[0-9]*'],
    cwd,
  );
  let rangeArgs;

  if (latestTag) {
    rangeArgs = [`${latestTag}..HEAD`];
  } else {
    const beforeSha = process.env.GITHUB_EVENT_BEFORE?.trim() ?? '';
    if (
      FULL_SHA.test(beforeSha) &&
      !ZERO_SHA.test(beforeSha) &&
      tryGit(['cat-file', '-e', `${beforeSha}^{commit}`], cwd) !== null
    ) {
      rangeArgs = [`${beforeSha}..HEAD`];
    } else if (tryGit(['cat-file', '-e', 'HEAD~1^{commit}'], cwd) !== null) {
      rangeArgs = ['HEAD~1..HEAD'];
    } else {
      rangeArgs = ['-n', '1', 'HEAD'];
    }
  }

  const raw = tryGit(['log', '--format=%B%x1e', ...rangeArgs], cwd) ?? '';
  const messages = raw
    .split('\x1e')
    .map((entry) => entry.trim())
    .filter(Boolean);

  return { rangeLabel: rangeArgs.join(' '), messages };
}

function writeGithubOutputs(outputs) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(outputs)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  fs.appendFileSync(outputPath, `${lines}\n`, 'utf8');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function updateVersionFiles(rootDir, previousVersion, nextVersion) {
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  pkg.version = nextVersion;
  fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

  const lockPath = path.join(rootDir, 'package-lock.json');
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.version = nextVersion;
    if (lock.packages && typeof lock.packages === 'object' && lock.packages['']) {
      lock.packages[''].version = nextVersion;
    }
    fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`, 'utf8');
  }

  const escapedPrev = escapeRegExp(previousVersion);

  const versionTsPath = path.join(rootDir, 'src', 'shared', 'version.ts');
  const versionTs = fs.readFileSync(versionTsPath, 'utf8').replace(/\r\n/g, '\n');
  const versionTsPattern = new RegExp(
    `(export const APP_VERSION =[\\s\\S]*?:\\s*')${escapedPrev}(';?)`,
  );
  if (!versionTsPattern.test(versionTs)) {
    throw new Error(
      `Could not locate fallback APP_VERSION '${previousVersion}' in ${versionTsPath}`,
    );
  }
  fs.writeFileSync(
    versionTsPath,
    versionTs.replace(versionTsPattern, `$1${nextVersion}$2`),
    'utf8',
  );

  const viteConfigPath = path.join(rootDir, 'vite.config.ts');
  const viteConfig = fs.readFileSync(viteConfigPath, 'utf8').replace(/\r\n/g, '\n');
  const vitePattern = new RegExp(`(let appVersion = ')${escapedPrev}(';?)`);
  if (!vitePattern.test(viteConfig)) {
    throw new Error(`Could not locate appVersion '${previousVersion}' in ${viteConfigPath}`);
  }
  fs.writeFileSync(viteConfigPath, viteConfig.replace(vitePattern, `$1${nextVersion}$2`), 'utf8');
}

function parseCliArgs(argv) {
  let bump = 'auto';
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--bump') {
      bump = argv[i + 1] ?? '';
      i += 1;
    } else if (arg.startsWith('--bump=')) {
      bump = arg.slice('--bump='.length);
    }
  }

  if (!VALID_BUMP_MODES.has(bump)) {
    throw new Error(
      `Invalid --bump value "${bump}". Expected one of: ${Array.from(VALID_BUMP_MODES).join(', ')}`,
    );
  }

  return { bump, dryRun };
}

function main() {
  const { bump, dryRun } = parseCliArgs(process.argv.slice(2));
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(scriptDir, '..');
  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const previousVersion = String(pkg.version ?? '').trim();

  if (!SEMVER_REGEX.test(previousVersion)) {
    throw new Error(`package.json version "${previousVersion}" is not a valid X.Y.Z semver.`);
  }

  let bumpType = bump;
  let rangeLabel = 'explicit';
  if (bump === 'auto') {
    const info = getCommitMessages(rootDir);
    rangeLabel = info.rangeLabel;
    bumpType = determineBumpType(info.messages);
  }

  if (bumpType === 'none') {
    writeGithubOutputs({
      bumped: 'false',
      previous_version: previousVersion,
      new_version: previousVersion,
      bump_type: 'none',
    });
    console.log(
      `Version bump skipped (mode=${bump}, range=${rangeLabel}, version=v${previousVersion}).`,
    );
    return;
  }

  const nextVersion = incrementSemver(previousVersion, bumpType);
  if (!dryRun) {
    updateVersionFiles(rootDir, previousVersion, nextVersion);
  }

  writeGithubOutputs({
    bumped: dryRun ? 'false' : 'true',
    previous_version: previousVersion,
    new_version: nextVersion,
    bump_type: bumpType,
  });

  console.log(
    `${dryRun ? '[dry-run] ' : ''}Version bump (${bumpType}, range=${rangeLabel}): v${previousVersion} -> v${nextVersion}`,
  );
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main();
}
