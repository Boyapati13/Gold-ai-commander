import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sealApiKey,openApiKey,vaultStorageKey,validApiKey} from '../utils/localApiVault.js';
const key='test-only-credential-abcdef',pass='personal unlock phrase for test';
test('vault encrypts key, randomizes records and binds ciphertext to profile',async()=>{
  const a=await sealApiKey(key,pass,'account:a'),b=await sealApiKey(key,pass,'account:a');
  assert.notEqual(a,b);assert.equal(a.includes(key),false);assert.equal(a.includes(pass),false);
  assert.equal(await openApiKey(a,pass,'account:a'),key);
  assert.notEqual(vaultStorageKey('account:a'),vaultStorageKey('account:b'));
  await assert.rejects(openApiKey(a,pass,'account:b'));
  await assert.rejects(openApiKey(a,'wrong secret passphrase','account:a'));
  const r=JSON.parse(a);r.ciphertext=(r.ciphertext[0]==='A'?'B':'A')+r.ciphertext.slice(1);
  await assert.rejects(openApiKey(JSON.stringify(r),pass,'account:a'));
});
test('vault rejects unsafe keys, short passwords, malformed or oversized records',async()=>{
  assert.equal(validApiKey('x\r\nAuthorization: Bearer abc'),false);
  await assert.rejects(sealApiKey(key,'short','guest'));
  await assert.rejects(openApiKey('{"v":9}',pass,'guest'));
  await assert.rejects(openApiKey('x'.repeat(2001),pass,'guest'));
});
