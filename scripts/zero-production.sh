#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
work="${RUNNER_TEMP:?Set RUNNER_TEMP}"
site=zerofoods.id
version=9.18.0
cli="$work/zero-hostinger/hostinger"
release="$work/zero-source"
case "${1:-}" in
  prepare)
    [[ "${RELEASE_SHA:?Missing revision}" =~ ^[0-9a-f]{40}$ ]]
    [[ "$(git rev-parse HEAD)" == "$RELEASE_SHA" ]]
    mkdir "$release"
    # Tracked source only. Vite rebuilds dist at Hostinger.
    git archive "$RELEASE_SHA" | tar -xf - -C "$release"
    rm -rf -- "$release/dist"
    printf '{"revision":"%s"}\n' "$RELEASE_SHA" > "$release/public/zero-release.json"
    npm ci
    npm run test:articles
    npm run test:article-indexing
    npm run test:attribution
    npm run test:marketing
    npm run build
    npm run test:video-pages
    for f in .htaccess articles.php article-delivery.php sitemap-articles.php \
      marketing-feed.php marketing-clean.php marketing-articles.php marketing-site.php \
      landing.php landing-delivery.php sitemap-landing.php go.php go-delivery.php; do
      test -s "dist/$f"
      cmp "public/$f" "$release/public/$f"
    done
    test -s dist/landing.html
    ;;
  install)
    mkdir -p "$(dirname "$cli")"
    archive="hostinger-$version-linux-amd64.tar.gz"
    base="https://github.com/hostinger/api-cli/releases/download/v$version"
    curl --proto '=https' --tlsv1.2 -fsSL --retry 2 "$base/$archive" -o "$work/$archive"
    printf '%s  %s\n' 45666436acca7bc840c0d0bac65d1315febb3f4df52881439d5bdb2bafaf1ebc "$work/$archive" | sha256sum --check --strict
    tar -xzf "$work/$archive" -C "$(dirname "$cli")" hostinger
    "$cli" version
    ;;
  release)
    : "${HOSTINGER_API_TOKEN:?Add ZERO_HOSTINGER_API_TOKEN to the zero-production environment}"
    [[ "${RELEASE_SHA:?Missing revision}" =~ ^[0-9a-f]{40}$ ]]
    [[ "$(git rev-parse HEAD)" == "$RELEASE_SHA" ]]
    [[ "$(git ls-remote https://github.com/Radish-Labs/official-zero-website.git refs/heads/master | cut -f1)" == "$RELEASE_SHA" ]] ||
      { echo 'Master advanced; only the newest revision may deploy.' >&2; exit 1; }
    grep -Fq "\"$RELEASE_SHA\"" "$release/public/zero-release.json"
    opts=(up "$release" --domain "$site" --source upload --type nodejs --app-type vite
      --root-directory . --package-manager npm --node-version 22 --build-script build
      --output-directory dist --no-input --format json --message "Deploy ZERO ${RELEASE_SHA:0:12}")
    "$cli" "${opts[@]}" --dry-run > "$work/zero-hosting-plan.json"
    python3 - "$work/zero-hosting-plan.json" <<'PY'
import json, sys
with open(sys.argv[1]) as f:
    p = json.load(f)
d = p.get('data', {})
if not (p.get('dryRun') is True and p.get('target') == 'zerofoods.id'
        and d.get('domain') == 'zerofoods.id' and d.get('created') is False
        and d.get('type') == 'nodejs' and d.get('source') == 'upload'):
    sys.exit('Hostinger dry run did not confirm upload to the existing ZERO site; no deployment attempted.')
PY
    "$cli" "${opts[@]}" --yes > "$work/zero-hosting-result.json"
    unset HOSTINGER_API_TOKEN
    python3 scripts/zero-verify-release.py "$RELEASE_SHA"
    ;;
  *) echo 'Usage: zero-production.sh prepare|install|release' >&2; exit 2 ;;
esac
