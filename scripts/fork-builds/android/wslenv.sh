# Sourced by all.sh and run-apk.sh: forward the T3_APK_* build settings from Git Bash into wsl.exe.
# Values are WSL-side (T3_APK_OUT and T3_APK_TOOLCHAIN are Linux paths, e.g. /mnt/c/... or $HOME/...).
for name in T3_APK_VERSION_CODE T3_APK_LABEL T3_APK_OUT T3_APK_TOOLCHAIN T3_APK_GOOGLE_SERVICES \
  T3_APK_GOOGLE_SERVICES_SHA256 T3_APK_REPO T3_APK_CERT_PREFIX T3_APK_MARKERS_PRESENT T3_APK_MARKERS_ABSENT; do
  case ":${WSLENV:-}:" in *":$name:"*) ;; *) WSLENV="${WSLENV:+$WSLENV:}$name" ;; esac
done
export WSLENV
