# CSR-WO-3004 R5 (release/RULES.md RI-42): run by ci.yml's bundle-offline job inside a network namespace with loopback
# only, as the runner's user. It fails unless the namespace has no route out and resolves no name, then installs the
# bundle as the README's recipe writes it and runs the start-side suite with no network.
test -z "$(ip -4 route show default)" && test -z "$(ip -6 route show default)" && test -z "$(ip -4 route show scope global)"
echo "bundle-offline: no route out of the namespace: $(ip -o addr show | awk '{print $2, $4}' | tr '\n' ' ')"
node -e 'require("node:dns").lookup("registry.npmjs.org", (e) => { if (e === null) { console.log("bundle-offline: the namespace resolves a name"); process.exit(1); } console.log(`bundle-offline: no name resolves (${e.code})`); });'
cd "$RUNNER_TEMP/root"
npm ci --offline --omit=dev --no-bin-links --ignore-scripts --no-update-notifier
rm node_modules/.package-lock.json
test -f node_modules/@clearseal/core/dist/node/cli.js
test -f node_modules/@clearseal/teaching/package.json
cd "$GITHUB_WORKSPACE"
node scripts/test.mjs "packages/core/test/node/bundle.test.ts"
