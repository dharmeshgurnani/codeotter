#!/bin/bash
# CodeOtter StackScript for Akamai/Linode.
# <UDF name="domain" label="Domain with an A record pointing at this Linode. Blank uses the Linode's own hostname." default="" example="review.example.com" />
# <UDF name="gh_token_password" label="GitHub token (optional, can be set in the app)" default="" />
# <UDF name="llm_api_key_password" label="Language model API key (optional, can be set in the app)" default="" />
set -euo pipefail
ref=v0.15.0
sha256=a213abe230578c007df902fdc09b30af88de97d6ffb26c8f99cd3fe609184249
domain="${DOMAIN:-}"
if [ -z "$domain" ]; then
  ip="$(curl -4fsS --max-time 10 --retry 5 --retry-connrefused https://checkip.amazonaws.com | tr -d '[:space:]')"
  domain="${ip//./-}.ip.linodeusercontent.com"
fi
script="$(mktemp)"
curl -fsSL "https://raw.githubusercontent.com/dharmeshgurnani/CodeOtter/$ref/bin/install.sh" -o "$script"
echo "$sha256  $script" | sha256sum -c -
CODEOTTER_REF="$ref" CODEOTTER_DOMAIN="$domain" GH_TOKEN="${GH_TOKEN_PASSWORD:-}" LLM_API_KEY="${LLM_API_KEY_PASSWORD:-}" bash "$script"
rm -f "$script"
