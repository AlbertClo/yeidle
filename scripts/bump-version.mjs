#!/usr/bin/env node
/**
 * Increments the Yeidle app version across desktop (Electron) and mobile
 * (Capacitor + Android Gradle versionCode / versionName).
 *
 * Usage:
 *   node scripts/bump-version.mjs           # bumps patch (e.g. 0.2.0 -> 0.2.1)
 *   node scripts/bump-version.mjs minor     # bumps minor (e.g. 0.2.0 -> 0.3.0)
 *   node scripts/bump-version.mjs major     # bumps major (e.g. 0.2.0 -> 1.0.0)
 *   node scripts/bump-version.mjs 0.5.0     # sets explicit semver
 */
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const electronPkgPath = path.join(root, 'apps/electron/package.json');
const mobilePkgPath = path.join(root, 'apps/mobile/package.json');
const gradlePath = path.join(root, 'apps/mobile/android/app/build.gradle');

function parseSemver(version) {
    const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());

    if (!match) {
        throw new Error(`Invalid semver version: ${version}`);
    }

    return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function nextVersion(current, arg) {
    if (!arg || arg === 'patch') {
        const [major, minor, patch] = parseSemver(current);

        return `${major}.${minor}.${patch + 1}`;
    }

    if (arg === 'minor') {
        const [major, minor] = parseSemver(current);

        return `${major}.${minor + 1}.0`;
    }

    if (arg === 'major') {
        const [major] = parseSemver(current);

        return `${major + 1}.0.0`;
    }

    parseSemver(arg);

    return arg;
}

function updateJsonVersion(filePath, version) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const updated = raw.replace(
        /("version"\s*:\s*")[^"]+(")/,
        `$1${version}$2`,
    );

    if (updated === raw) {
        throw new Error(`Could not find "version" field in ${filePath}`);
    }

    fs.writeFileSync(filePath, updated, 'utf8');
}

function updateGradleVersion(filePath, version) {
    const raw = fs.readFileSync(filePath, 'utf8');
    const codeMatch = /(versionCode\s+)(\d+)/.exec(raw);

    if (!codeMatch) {
        throw new Error(`Could not find versionCode in ${filePath}`);
    }

    const nextCode = Number(codeMatch[2]) + 1;
    const updated = raw
        .replace(/(versionCode\s+)\d+/, `$1${nextCode}`)
        .replace(/(versionName\s+")[^"]+(")/, `$1${version}$2`);

    fs.writeFileSync(filePath, updated, 'utf8');

    return nextCode;
}

const electronPkg = JSON.parse(fs.readFileSync(electronPkgPath, 'utf8'));
const previous = electronPkg.version;
const target = nextVersion(previous, process.argv[2]);

updateJsonVersion(electronPkgPath, target);
updateJsonVersion(mobilePkgPath, target);
const versionCode = updateGradleVersion(gradlePath, target);

console.log(`Version bumped: ${previous} -> ${target} (Android versionCode ${versionCode})`);
