# Sourced by build.sh. Exports the public (non-secret) T3 Connect Clerk key and relay URL
# from $build_root/source/.env.example (the values ship inside every APK's app.config).
while IFS='=' read -r key value; do
  case "$key" in
    T3CODE_CLERK_PUBLISHABLE_KEY|T3CODE_CLERK_JWT_TEMPLATE|T3CODE_CLERK_CLI_OAUTH_CLIENT_ID|T3CODE_RELAY_URL)
      export "$key=$value" ;;
  esac
done < "$build_root/source/.env.example"
# app.config.ts reads the Clerk values under their EXPO_PUBLIC_ names.
export EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY="$T3CODE_CLERK_PUBLISHABLE_KEY" EXPO_PUBLIC_CLERK_JWT_TEMPLATE="$T3CODE_CLERK_JWT_TEMPLATE"
test -n "${T3CODE_CLERK_PUBLISHABLE_KEY:-}" && test -n "${T3CODE_RELAY_URL:-}"
