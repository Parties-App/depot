// Tries what deploy.yml does before and after a deployment, with stand-ins on
// this computer: `node --test .github/scripts/deploy.test.mjs`.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { look, report, versionIn } from './look.mjs';
import { isNewest, missing } from './ready.mjs';

const folder = mkdtempSync(join(tmpdir(), 'depot-'));
after(() => rmSync(folder, { recursive: true, force: true }));

const VARS = { RELEASE_KEY: 'a', ACCESS_TEAM: 'b', ACCESS_AUDIENCE: 'c' };
const COPIES = [{ binding: 'COPIES', id: 'd' }];
const SECRETS = { HAS_API_TOKEN: 'true', HAS_ACCOUNT_ID: 'true' };

test('nothing is missing when all is there', () => {
    assert.deepEqual(missing({ vars: VARS, kv_namespaces: COPIES }, SECRETS), []);
});

test('all that is missing is named at once', () => {
    const vars = { RELEASE_KEY: '', ACCESS_TEAM: '' };
    const gone = missing({ vars, kv_namespaces: [{ binding: 'COPIES' }] }, { HAS_API_TOKEN: 'false' });
    const names = ['COPIES', 'RELEASE_KEY', 'ACCESS_TEAM', 'ACCESS_AUDIENCE', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'];
    assert.equal(gone.length, names.length);
    names.forEach((name, at) => assert.ok(gone[at].includes(name), gone[at]));
});

test('only the newest commit of main is deployed', () => {
    const git = (...words) => execFileSync('git', ['-C', folder, ...words], { encoding: 'utf8' }).trim();
    const commit = (text) => {
        git('-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '--allow-empty', '-qm', text);
        return git('rev-parse', 'HEAD');
    };
    git('init', '-q', '-b', 'main');
    const old = commit('one');
    assert.ok(isNewest(old, folder));
    const newest = commit('two');
    assert.ok(isNewest(newest, folder));
    assert.ok(!isNewest(old, folder));
    // Another branch does not count, and no answer is no permission.
    git('checkout', '-qb', 'other');
    assert.ok(!isNewest(commit('three'), folder));
    assert.throws(() => isNewest(newest, join(folder, 'nothing')));
});

test('the version is read from what wrangler wrote', () => {
    const file = join(folder, 'deployed');
    const session = JSON.stringify({ type: 'wrangler-session', version: 1 });
    const deploy = JSON.stringify({ type: 'deploy', version: 1, version_id: '1234' });
    writeFileSync(file, `${session}\n${deploy}\n`);
    assert.equal(versionIn(file), '1234');
    assert.match(report('abc', '1234'), /is deployed[^]*`abc`[^]*`1234`[^]*wrangler rollback/);
});

test('after a deployment that failed the page says that a version may be out', () => {
    const file = join(folder, 'failed');
    assert.equal(versionIn(file), undefined);
    writeFileSync(file, `${JSON.stringify({ type: 'wrangler-session', version: 1 })}\n`);
    assert.equal(versionIn(file), undefined);
    assert.match(report('abc', undefined), /may be out[^]*`abc`[^]*deployments list[^]*wrangler rollback/);
});

// Depot from outside. `answers` has what each path gives, one after the other;
// the last one stays.
let answers = {};
let asked = 0;
const server = createServer((request, response) => {
    asked += 1;
    const left = answers[request.url];
    const [status, body, headers] = left.length > 1 ? left.shift() : left[0];
    response.writeHead(status, headers).end(body);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
after(() => server.close());
const ADDRESS = `http://127.0.0.1:${server.address().port}`;
const TEAM = 'https://team.cloudflareaccess.com';

const LIST = [200, 'PARTIES-FEATURES 1\n'];
const to = (location) => [302, '', { Location: location }];
const SIGN_IN = to(`${TEAM}/cdn-cgi/access/login/depot`);
const TIMES = { longest: 200, pause: 20, again: 20, request: 1000 };
const seen = (features, admin) => {
    answers = { '/client/features': features, '/admin': admin };
    asked = 0;
    return look(ADDRESS, TEAM, TIMES);
};

test('Depot with Access in front of it is as it should be, twice', async () => {
    const [features, admin] = await seen([LIST], [SIGN_IN]);
    assert.equal(asked, 4);
    assert.match(features, /list of features/);
    assert.match(admin, /leads to the sign-in/);
});

test('it is looked at again until it is there', async () => {
    await seen([[530, ''], LIST], [[503, ''], SIGN_IN]);
    assert.equal(asked, 7);
});

test('one good look between bad ones is not enough', async () => {
    await seen([LIST, [500, ''], LIST], [SIGN_IN]);
    assert.equal(asked, 8);
    // The version before was closed, and the new one is open.
    await assert.rejects(seen([LIST], [SIGN_IN, [200, 'the page']]), /without a sign-in/);
});

test('it is not looked at for ever', async () => {
    await assert.rejects(seen([[503, '']], [SIGN_IN]), /features answers 503/);
    assert.ok(asked > 2, `${asked}`);
    await assert.rejects(seen([[200, 'a page of somebody else']], [SIGN_IN]), /not the list/);
    await assert.rejects(look('http://127.0.0.1:1', TEAM, TIMES), /fetch failed/);
});

test('requests that hang count as time', async () => {
    const silent = createServer(() => {});
    await new Promise((done) => silent.listen(0, '127.0.0.1', done));
    const began = Date.now();
    const times = { longest: 1500, pause: 20, again: 20, request: 400 };
    await assert.rejects(look(`http://127.0.0.1:${silent.address().port}`, TEAM, times), /timeout/);
    silent.closeAllConnections();
    silent.close();
    const took = Date.now() - began;
    assert.ok(took >= 1400 && took < 4000, `${took} ms`);
});

test('a page that is open to everybody ends it at once', async () => {
    await assert.rejects(seen([LIST], [[200, 'the page']]), /without a sign-in/);
    assert.equal(asked, 1);
});

test('Depot refuses by itself, and that is said', async () => {
    for (const status of [401, 403]) {
        const [, admin] = await seen([LIST], [[status, '']]);
        assert.match(admin, /Access is not in front/);
    }
});

test('a sign-in somewhere else is none', async () => {
    for (const location of ['https://example.org/login', '/login', `${TEAM}.example.org/`]) {
        await assert.rejects(seen([LIST], [to(location)]), /leads to/);
    }
});
