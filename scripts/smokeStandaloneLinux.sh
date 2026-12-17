#!/usr/bin/env sh
# Keep the existing Linux command and positional arguments available.
exec sh "$(dirname "$0")/smokeStandaloneUnix.sh" "$@"
