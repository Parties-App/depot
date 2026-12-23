// Tries what deploy.yml does before and after a deployment, with stand-ins on
// this computer: `node --test .github/scripts/deploy.test.mjs`.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, test } from 'node:test';

import { look, versionOf } from './look.mjs';
import { missing } from './ready.mjs';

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

test('the version is read from what wrangler wrote', () => {
    const session = JSON.stringify({ type: 'wrangler-session', version: 1 });
    const deploy = JSON.stringify({ type: 'deploy', version: 1, version_id: '1234' });
    assert.equal(versionOf(`${session}\n${deploy}\n`), '1234');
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
const seen = (features, admin, tries = 3) => {
    answers = { '/client/features': features, '/admin': admin };
    asked = 0;
    return look(ADDRESS, TEAM, tries, 1);
};

test('Depot with Access in front of it is as it should be', async () => {
    const [features, admin] = await seen([LIST], [SIGN_IN]);
    assert.match(features, /list of features/);
    assert.match(admin, /leads to the sign-in/);
});

test('it is looked at again until it is there', async () => {
    await seen([[530, ''], LIST], [[503, ''], SIGN_IN]);
    assert.equal(asked, 5);
});

test('it is not looked at for ever', async () => {
    await assert.rejects(seen([[503, '']], [SIGN_IN]), /features answers 503/);
    assert.equal(asked, 6);
    await assert.rejects(seen([[200, 'a page of somebody else']], [SIGN_IN]), /not the list/);
    await assert.rejects(look('http://127.0.0.1:1', TEAM, 2, 1), /fetch failed/);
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
