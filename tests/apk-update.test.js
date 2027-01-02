import test from 'node:test';
import assert from 'node:assert/strict';
import { isOfficialApkUrl } from '../services/apkUpdate.js';

test('only the official release APK can be installed over the app', () => {
  assert.equal(isOfficialApkUrl('https://github.com/Boyapati13/Gold-ai-commander/releases/download/latest-apk/AurumGoldDesk.apk'), true);
  assert.equal(isOfficialApkUrl('https://github.com/Boyapati13/Gold-ai-commander/releases/latest/download/AurumGoldDesk.apk'), true);
  assert.equal(isOfficialApkUrl('https://github.com/Boyapati13/Gold-ai-commander/releases/download/latest-apk/Other.apk'), false);
  assert.equal(isOfficialApkUrl('http://github.com/Boyapati13/Gold-ai-commander/releases/download/latest-apk/AurumGoldDesk.apk'), false);
  assert.equal(isOfficialApkUrl('https://example.com/AurumGoldDesk.apk'), false);
});
