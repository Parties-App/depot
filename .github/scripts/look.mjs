// After a deployment: `node .github/scripts/look.mjs <file>`. It writes onto the
// page of the run what was deployed, as `wrangler` said it in <file>, and then
// looks at Depot from outside.

import { appendFileSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { unstable_readConfig as readConfig } from 'wrangler';

// A new address has no certificate for the first minutes: ten of them.
const TRIES = 60;
const PAUSE = 10_000;

/** What nobody has to wait for: it will not get better. */
class Open extends Error {}

async function features(address) {
    const answer = await ask(`${address}/client/features`);
    if (answer.status !== 200 || !(await answer.text()).startsWith('PARTIES-FEATURES ')) {
        throw new Error(`/client/features answers ${answer.status} and not the list of features`);
    }
    return '`/client/features` answers with the list of features.';
}

async function admin(address, team) {
    const answer = await ask(`${address}/admin`);
    if (answer.ok) {
        throw new Open(`/admin answers ${answer.status} without a sign-in: go back to the version before at once`);
    }
    if (answer.status === 401 || answer.status === 403) {
        return '**`/admin` is refused by Depot itself: Cloudflare Access is not in front of it** (docs/depot.md, section 7).';
    }
    const to = answer.headers.get('Location');
    if (to && new URL(to, address).origin === new URL(team).origin) {
        return '`/admin` leads to the sign-in of Cloudflare Access.';
    }
    throw new Error(`/admin answers ${answer.status}${to ? ` and leads to ${new URL(to, address).origin}` : ''}`);
}

const ask = (address) => fetch(address, { redirect: 'manual', signal: AbortSignal.timeout(20_000) });

/** Looks until both are as they should be. Returns what it saw, or throws. */
export async function look(address, team, tries = TRIES, pause = PAUSE) {
    for (let left = tries - 1; ; left -= 1) {
        try {
            // First, because of all that can be wrong this is the worst.
            const page = await admin(address, team);
            return [await features(address), page];
        } catch (error) {
            if (error instanceof Open || left <= 0) {
                throw error;
            }
            console.log(`Not yet: ${error.message}${error.cause ? ` (${error.cause.message})` : ''}`);
        }
        await sleep(pause);
    }
}

/** The version of the Worker, out of what `wrangler` wrote: JSON, a line each. */
export function versionOf(written) {
    const lines = written.split('\n').filter((line) => line.trim() !== '');
    return lines.map((line) => JSON.parse(line)).find(({ type }) => type === 'deploy')?.version_id ?? 'unknown';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const say = (text) => appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
    const version = versionOf(readFileSync(process.argv[2], 'utf8'));
    say(`### Depot is deployed\n\nCommit \`${process.env.GITHUB_SHA}\`, version \`${version}\` of the Worker.`);
    say(
        'To go back to the version before, in a clone of this repository after `npm ci` and `npx wrangler login`: ' +
            '`npx wrangler rollback`. Then take the commit back on `main`, or the next deployment brings it again.',
    );
    const { ADDRESS, ACCESS_TEAM } = readConfig({ config: 'wrangler.toml' }).vars;
    try {
        say((await look(ADDRESS, ACCESS_TEAM)).map((line) => `- ${line}`).join('\n'));
    } catch (error) {
        console.log(`::error::Depot is deployed, but it does not look right from outside: ${error.message}`);
        process.exit(1);
    }
}
