#!/usr/bin/env node
/**
 * changelog-section.js — Pull one version's entry out of docs/wiki/Changelog.md.
 *
 * Usage: node tools/changelog-section.js <tag-or-version> [--out <file>]
 *
 *   <tag-or-version>  e.g. 1.5.1, v1.5.1 or 1.5.1-b2 (a "-suffix" uses the 1.5.1 entry)
 *   --out <file>      write the entry body there; otherwise it is printed after the title
 *
 * Prints the release title (the entry's heading, e.g. "v1.5.1 — Share Your Setup") on the
 * first line of stdout. Used by .github/workflows/release.yml for the release notes.
 * If the changelog has no entry for that version (or it's empty), it warns and produces
 * empty notes titled with the tag, so the draft release is still created.
 */

const fs = require('fs');
const path = require('path');

const CHANGELOG = path.join(__dirname, '..', 'docs', 'wiki', 'Changelog.md');

function fail(message) {
    console.error(`❌ ${message}`);
    process.exit(1);
}

const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outFile = outIndex >= 0 ? args[outIndex + 1] : null;
if (outIndex >= 0 && !outFile) fail('--out needs a file path.');
// The tag is the first argument that isn't --out or its value
const tag = args.find((a, i) => outIndex < 0 || (i !== outIndex && i !== outIndex + 1));
if (!tag) fail('Usage: node tools/changelog-section.js <tag-or-version> [--out <file>]');

// "v1.5.1-b2" -> "1.5.1"
const match = /^v?(\d+\.\d+\.\d+)(-.+)?$/.exec(tag.trim());
if (!match) fail(`"${tag}" is not a version like 1.5.1, v1.5.1 or 1.5.1-b2.`);
const version = match[1];
const suffix = match[2] || '';

// Warn without failing; on GitHub Actions this shows as a warning on the run.
function warn(message) {
    if (process.env.GITHUB_ACTIONS) console.error(`::warning::${message}`);
    else console.error(`⚠️  ${message}`);
}

const lines = fs.existsSync(CHANGELOG) ? fs.readFileSync(CHANGELOG, 'utf8').split(/\r?\n/) : [];

// Entry headings look like "## v1.5.1 — Share Your Setup" or "## v1.3.5"
const headingRe = /^##\s+v?(\d+\.\d+\.\d+)\b/;
const start = lines.findIndex(l => {
    const m = headingRe.exec(l);
    return m && m[1] === version;
});

let title = tag.trim();
let body = '';

if (start < 0) {
    warn(`docs/wiki/Changelog.md has no "## v${version}" entry, so the release notes are empty.`);
} else {
    let end = lines.findIndex((l, i) => i > start && headingRe.test(l));
    if (end < 0) end = lines.length;
    body = lines.slice(start + 1, end).join('\n').trim();
    if (!body) warn(`The v${version} changelog entry is empty, so the release notes are empty.`);

    title = lines[start].replace(/^##\s+/, '').trim();
    if (suffix) title += ` (${tag.trim().replace(/^v/, '')})`;
}

if (outFile) {
    fs.writeFileSync(outFile, body ? body + '\n' : '', 'utf8');
    console.log(title);
} else {
    console.log(title);
    if (body) {
        console.log('');
        console.log(body);
    }
}
