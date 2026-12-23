// After a deployment, also one that failed: `node .github/scripts/look.mjs
// <file>`. It writes onto the page of the run what was deployed, as `wrangler`
// said it in <file>, and then looks at Depot from outside.

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { unstable_readConfig as readConfig } from 'wrangler';

const TIMES = {
    // A new address has no certificate for the first minutes. By the clock: a
    // request that hangs counts as well.
    longest: 10 * 60_000,
    pause: 10_000,
    // Right after a deployment the version before may still answer somewhere, so
    // one good look is not enough.
    again: 30_000,
    request: 20_000,
};

/** What nobody has to wait for: it will not get better. */
class Open extends Error {}

const ask = (address, time) => fetch(address, { redirect: 'manual', signal: AbortSignal.timeout(time) });

async function features(address, time) {
    const answer = await ask(`${address}/client/features`, time);
    if (answer.status !== 200 || !(await answer.text()).startsWith('PARTIES-FEATURES ')) {
        throw new Error(`/client/features answers ${answer.status} and not the list of features`);
    }
    return '`/client/features` answers with the list of features.';
}

async function admin(address, team, time) {
    const answer = await ask(`${address}/admin`, time);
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

/**
 * Looks until both are as they should be twice in a row. Returns what it saw,
 * or throws.
 */
export async function look(address, team, times = TIMES) {
    const until = Date.now() + times.longest;
    let wasGood = false;
    for (;;) {
        const time = Math.min(times.request, Math.max(until - Date.now(), 1000));
        try {
            // First, because of all that can be wrong this is the worst.
            const page = await admin(address, team, time);
            const seen = [await features(address, time), page];
            if (wasGood) {
                return seen;
            }
            wasGood = true;
        } catch (error) {
            wasGood = false;
            if (error instanceof Open || Date.now() + times.pause >= until) {
                throw error;
            }
            console.log(`Not yet: ${error.message}${error.cause ? ` (${error.cause.message})` : ''}`);
        }
        await sleep(wasGood ? times.again : times.pause);
    }
}

/**
 * The version of the Worker, out of what `wrangler` wrote: JSON, a line each.
 * It writes that line when all is done, so after a failure there is none, or
 * no file at all, although the upload before it may have worked.
 */
export function versionIn(file) {
    const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
    const written = lines.filter((line) => line.trim() !== '').map((line) => JSON.parse(line));
    return written.find(({ type }) => type === 'deploy')?.version_id;
}

/** What the page of the run says of the deployment itself. */
export function report(commit, version) {
    const clone = 'in a clone of this repository after `npm ci` and `npx wrangler login`';
    const back = 'Then take the commit back on `main`, or the next deployment brings it again.';
    if (version) {
        return (
            `### Depot is deployed\n\nCommit \`${commit}\`, version \`${version}\` of the Worker.\n\n` +
            `To go back to the version before, ${clone}: \`npx wrangler rollback\`. ${back}`
        );
    }
    return (
        `### The deployment failed, and a new version may be out\n\nCommit \`${commit}\`. \`wrangler\` uploads the Worker ` +
        `before it sees to the domain, and does not take it back.\n\n${clone[0].toUpperCase()}${clone.slice(1)}, ` +
        '`npx wrangler deployments list` says what is out. If the newest is of this run, `npx wrangler rollback` goes back ' +
        `to the version before. ${back}`
    );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const say = (text) => appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n\n`);
    const version = versionIn(process.argv[2]);
    say(report(process.env.GITHUB_SHA, version));
    if (!version) {
        console.log('::error::The deployment failed, and a new version may be out: the page of the run says how to go back');
        process.exitCode = 1;
    }
    const { ADDRESS, ACCESS_TEAM } = readConfig({ config: 'wrangler.toml' }).vars;
    try {
        say((await look(ADDRESS, ACCESS_TEAM)).map((line) => `- ${line}`).join('\n'));
    } catch (error) {
        console.log(`::error::Depot does not look right from outside: ${error.message}`);
        process.exitCode = 1;
    }
}
