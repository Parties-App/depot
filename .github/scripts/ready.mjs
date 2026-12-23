// Whether Depot can be deployed: `node .github/scripts/ready.mjs`. It names all
// that is missing at once, and never sees a secret: HAS_API_TOKEN and
// HAS_ACCOUNT_ID only say whether there is one.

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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const gone = missing(readConfig({ config: 'wrangler.toml' }), process.env);
    if (gone.length > 0) {
        console.log(`::error::Depot is not deployed, because this is missing: ${gone.join('; ')} (docs/depot.md, section 7)`);
        process.exit(1);
    }
}
