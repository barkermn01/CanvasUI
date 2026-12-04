#!/usr/bin/env node
/**
 * check-ca-key.js — Confirm tools/ca.key is the private half of the public key in tools/ca.json.
 *
 * Usage: node tools/check-ca-key.js
 *
 * Used by CI before signing built-in modules: a wrong key would sign every .cumod with a
 * signature that doesn't match ca.json, and the app would treat those modules as tampered.
 * Never prints the key. Exits 0 on match, 1 on mismatch or bad input.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CA_KEY_PATH = path.join(__dirname, 'ca.key');
const CA_JSON_PATH = path.join(__dirname, 'ca.json');

// Ed25519 PKCS8 DER prefix for a raw 32-byte seed (same as build-cumods.js)
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function fail(message) {
    console.error(`❌ ${message}`);
    process.exit(1);
}

if (!fs.existsSync(CA_KEY_PATH)) fail('tools/ca.key not found.');
if (!fs.existsSync(CA_JSON_PATH)) fail('tools/ca.json not found.');

const seedHex = fs.readFileSync(CA_KEY_PATH, 'utf8').trim();
if (!/^[0-9a-fA-F]{64}$/.test(seedHex)) {
    fail('tools/ca.key is not a 64-character hex Ed25519 seed.');
}

let derivedPubHex;
try {
    const privateKey = crypto.createPrivateKey({
        key: Buffer.concat([PKCS8_PREFIX, Buffer.from(seedHex, 'hex')]),
        format: 'der',
        type: 'pkcs8'
    });
    // Ed25519 SPKI DER is a 12-byte prefix + the 32-byte public key (same as ca-init.js)
    derivedPubHex = crypto.createPublicKey(privateKey)
        .export({ type: 'spki', format: 'der' })
        .subarray(12)
        .toString('hex');
} catch (e) {
    fail(`tools/ca.key could not be loaded as an Ed25519 key: ${e.message}`);
}

let expectedPubHex;
try {
    expectedPubHex = String(JSON.parse(fs.readFileSync(CA_JSON_PATH, 'utf8')).publicKey || '').toLowerCase();
} catch (e) {
    fail(`tools/ca.json could not be read: ${e.message}`);
}

if (derivedPubHex !== expectedPubHex) {
    fail('tools/ca.key does not match the public key in tools/ca.json.');
}

console.log(`✅ CA key matches tools/ca.json (public key ${expectedPubHex.slice(0, 16)}…)`);
