// Whether this run may deploy Depot: `node .github/scripts/ready.mjs`. It
// refuses a commit that is not the newest of `main`, names all that is missing
// at once, and never sees a secret: HAS_API_TOKEN and HAS_ACCOUNT_ID only say
// whether there is one.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unstable_readConfig as readConfig } from 'wrangler';

/** What is missing, by name. */
export function missing(config, environment) {
    const copies = config.kv_namespaces.find(({ binding }) => binding === 'COPIES');
    const variables = ['RELEASE_KEY', 'ACCESS_TEAM', 'ACCESS_AUDIENCE'];
    const secrets = { HAS_API_TOKEN: 'CLOUDFLARE_API_TOKEN', HAS_ACCOUNT_ID: 'CLOUDFLARE_ACCOUNT_ID' };
    return [
        ...(copies?.id ? [] : ['the id of COPIES in wrangler.toml']),
        ...variables.filter((name) => !config.vars[name]).map((name) => `${name} in wrangler.toml`),
        ...Object.keys(secrets)
            .filter((name) => environment[name] !== 'true')
            .map((name) => `the secret ${secrets[name]} of the environment "cloudflare"`),
    ];
}

/**
 * Whether `commit` is the newest of the branch `main` of `repository`. A run
 * that is started again keeps its commit, and would bring back old settings.
 */
export function isNewest(commit, repository) {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
    const options = { encoding: 'utf8', env, timeout: 60_000 };
    const heads = execFileSync('git', ['ls-remote', repository, 'refs/heads/main'], options);
    return heads.split('\t')[0] === commit;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const commit = process.env.GITHUB_SHA;
    let said = `${commit} is not the newest commit of main: start a new run`;
    let isGood = false;
    try {
        isGood = isNewest(commit, 'origin');
    } catch {
        said = 'GitHub does not say which commit of main is the newest: try again';
    }
    if (!isGood) {
        console.log(`::error::Depot is not deployed, because ${said}`);
        process.exit(1);
    }
    const gone = missing(readConfig({ config: 'wrangler.toml' }), process.env);
    if (gone.length > 0) {
        console.log(`::error::Depot is not deployed, because this is missing: ${gone.join('; ')} (docs/depot.md, section 7)`);
        process.exit(1);
    }
}
