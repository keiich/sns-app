const test = require('node:test');
const assert = require('node:assert/strict');

process.env.KV_REST_API_URL = process.env.KV_REST_API_URL || 'https://example.invalid';
process.env.KV_REST_API_TOKEN = process.env.KV_REST_API_TOKEN || 'test-token';

const app = require('../server');
const { normalizeRoomCode, roomHashForCode, toPublicPost, ALLOWED_EVENTS } = app._test;

test('room code validation accepts invite codes and rejects unsafe input', () => {
  assert.equal(normalizeRoomCode('Abc_123-xyz'), 'Abc_123-xyz');
  assert.equal(normalizeRoomCode(' short '), '');
  assert.equal(normalizeRoomCode('bad/code'), '');
  assert.equal(normalizeRoomCode(null), '');
});

test('room hash is deterministic and does not expose the code', () => {
  const hash = roomHashForCode('invite-code-123');
  assert.equal(hash, roomHashForCode('invite-code-123'));
  assert.notEqual(hash, roomHashForCode('invite-code-456'));
  assert.equal(hash.includes('invite-code-123'), false);
});

test('public post strips secrets and marks room posts', () => {
  const post = toPublicPost(
    {
      id: 'post-1',
      username: 'けい',
      tasks: [{ text: '走る', done: false }],
      ownerTokenHash: 'secret-owner',
      roomHash: 'secret-room',
    },
    3,
    2
  );
  assert.equal(post.ownerTokenHash, undefined);
  assert.equal(post.roomHash, undefined);
  assert.equal(post.inRoom, true);
  assert.equal(post.likes, 3);
  assert.equal(post.shares, 2);
});

test('analytics allowlist only contains monetization validation events', () => {
  assert.equal(ALLOWED_EVENTS.has('pricing_interest'), true);
  assert.equal(ALLOWED_EVENTS.has('room_created'), true);
  assert.equal(ALLOWED_EVENTS.has('user_identified'), false);
});
