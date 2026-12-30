import test from 'node:test';
import assert from 'node:assert/strict';
import { readMongoUri } from '../src/config.js';

const good = 'mongodb+srv://rae:s3cret@cluster0.abc.mongodb.net/?retryWrites=true&w=majority';
test('finds the connection string, whatever is around it', () => {
  for (const v of [good, `"${good}"`, `'${good}'`, `“${good}”`, `  ${good}\n`, `MONGODB_URI=${good}`, `MONGODB_URI="${good}"`, `mongosh "${good}" --username rae`])
    assert.deepEqual(readMongoUri(v), { uri: good, problem: null });
  assert.equal(readMongoUri('mongodb://127.0.0.1:27017').uri, 'mongodb://127.0.0.1:27017');
});
test('explains what is wrong without showing the value', () => {
  for (const v of ['', undefined, 's3cret', 'rae:s3cret@cluster0.abc.mongodb.net/', 'https://cloud.mongodb.com/s3cret', 'mongodb+srv://rae:<db_password>@cluster0.s3cret.mongodb.net/']) {
    const { uri, problem } = readMongoUri(v);
    assert.equal(uri, null); assert.ok(problem); assert.ok(!problem.includes('s3cret'));
  }
});
