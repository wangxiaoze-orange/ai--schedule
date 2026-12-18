import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sendWithDraftGuard} from '../desktop/src/composer-draft.ts';

test('sending clears an unchanged draft only after success', async () => {
  let draft='first task';
  let resolve!:()=>void;
  const pending=sendWithDraftGuard(() => new Promise<void>(done => {resolve=done;}), () => 0, () => {draft='';});
  assert.equal(draft,'first task');
  resolve();
  await pending;
  assert.equal(draft,'');
});

test('a successful send preserves the next draft even when its text matches', async () => {
  let draft='same text';
  let revision=0;
  let resolve!:()=>void;
  const pending=sendWithDraftGuard(() => new Promise<void>(done => {resolve=done;}), () => revision, () => {draft='';});
  revision++; // The user opened a different conversation or changed the composer.
  resolve();
  await pending;
  assert.equal(draft,'same text');
});

test('a failed send never clears the draft', async () => {
  let cleared=false;
  await assert.rejects(sendWithDraftGuard(async () => {throw new Error('IPC failed');}, () => 0, () => {cleared=true;}), /IPC failed/);
  assert.equal(cleared,false);
});
