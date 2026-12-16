#!/usr/bin/env bash
# Plays the "Refuse an existing tag" step of snotra-image.yml against fake `docker`
# and `gh`, one case per registry answer, and checks the exit code of each.
# The step is read from the workflow itself, so this tests the committed step.
# The fakes sit alone on PATH: a case can make `docker` or `gh` truly absent.
#
# Run from anywhere: bash .github/workflows/tests/refuse-existing-tag.sh
# Exit 0 when every case gives the expected result, 1 otherwise.
set -uo pipefail

tests_dir=$(cd "$(dirname "$0")" && pwd)
workflow="$tests_dir/../snotra-image.yml"
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT

# The run: block of the step, without its YAML indentation.
awk '
  /- name: Refuse an existing tag$/ { in_step = 1; next }
  in_step && !in_run && /^[[:space:]]*run: [|]$/ {
    in_run = 1; match($0, /^[[:space:]]*/); run_indent = RLENGTH; next
  }
  in_run {
    if ($0 ~ /^[[:space:]]*$/) { print ""; next }
    match($0, /^[[:space:]]*/)
    if (RLENGTH <= run_indent) exit
    if (!block_indent) block_indent = RLENGTH
    print substr($0, block_indent + 1)
  }
' "$workflow" > "$work_dir/step.sh"
if ! grep -q 'docker buildx imagetools inspect' "$work_dir/step.sh"; then
  echo "Could not read the run: block of \"Refuse an existing tag\" in $workflow" >&2
  exit 1
fi

# The tools the step uses, each a wrapper to the real one; docker and gh are fakes,
# added per case.
mkdir -p "$work_dir/tools"
for tool in grep sed head; do
  printf '#!%s\nexec %q "$@"\n' "$BASH" "$(command -v "$tool")" > "$work_dir/tools/$tool"
done
printf '#!%s\nprintf "%%s\\n" "$FAKE_DOCKER_OUTPUT"; exit "$FAKE_DOCKER_EXIT"\n' "$BASH" \
  > "$work_dir/docker"
printf '#!%s\necho "gh $*" >> "$FAKE_GH_LOG"\nprintf "%%s\\n" "$FAKE_GH_OUTPUT"; exit "$FAKE_GH_EXIT"\n' "$BASH" \
  > "$work_dir/gh"
chmod +x "$work_dir"/tools/* "$work_dir/docker" "$work_dir/gh"

image=ghcr.io/owner/image
# The tag holds "403", which must not be read as a refused access.
tag=snotra-0403abcdef12
failures=0

# play_case <name> <expected exit> <gh called: yes|no> <docker: present|absent>
#           <docker output> <docker exit> <gh: present|absent> <gh output> <gh exit>
play_case() {
  local name=$1 expected_exit=$2 expected_gh=$3
  local case_bin="$work_dir/bin" gh_log="$work_dir/gh.log" output exit_code gh_called
  rm -rf "$case_bin" && cp -r "$work_dir/tools" "$case_bin" && : > "$gh_log"
  [[ $4 == present ]] && cp "$work_dir/docker" "$case_bin/"
  [[ $7 == present ]] && cp "$work_dir/gh" "$case_bin/"
  output=$(PATH="$case_bin" GHCR_IMAGE=$image IMAGE_TAG=$tag GITHUB_REPOSITORY_OWNER=owner \
    FAKE_DOCKER_OUTPUT=$5 FAKE_DOCKER_EXIT=$6 FAKE_GH_OUTPUT=$8 FAKE_GH_EXIT=$9 \
    FAKE_GH_LOG=$gh_log "$BASH" "$work_dir/step.sh" 2>&1)
  exit_code=$?
  gh_called=no && [[ -s $gh_log ]] && gh_called=yes
  local verdict=ok
  if [[ $exit_code != "$expected_exit" || $gh_called != "$expected_gh" ]] ||
    grep -q '^::warning::injected' <<< "$output"; then
    verdict=FAILED
    failures=$((failures + 1))
  fi
  echo "$verdict - $name: exit $exit_code (expected $expected_exit), gh called: $gh_called (expected $expected_gh)"
  sed 's/^/    /' <<< "$output"
  [[ -s $gh_log ]] && sed 's/^/    [call] /' "$gh_log"
}

play_case "the tag exists" 1 no \
  present "Name: $image:$tag" 0 present "" 0
play_case "the tag is not found" 0 no \
  present "ERROR: $image:$tag: not found" 1 present "" 0
play_case "manifest unknown" 0 no \
  present "ERROR: unexpected status from HEAD request: 404 Not Found: manifest unknown" 1 present "" 0
play_case "name unknown" 0 no \
  present "ERROR: unexpected status from HEAD request: 404 Not Found: name unknown: repository name not known to registry" 1 present "" 0
play_case "docker is absent" 1 no \
  absent "" 0 present "" 0
play_case "another thing is not found" 1 no \
  present "ERROR: failed to do request: Head \"https://ghcr.io/v2/\": proxyconnect tcp: proxy host not found" 1 present "" 0
play_case "403 then API 404" 0 yes \
  present "ERROR: failed to authorize: failed to fetch anonymous token: unexpected status from GET request to https://ghcr.io/token: 403 Forbidden" 1 \
  present $'HTTP/2.0 404 Not Found\n{"message":"Package not found."}' 1
play_case "denied then API 404" 0 yes \
  present "ERROR: denied: permission_denied: read_package" 1 \
  present $'HTTP/2.0 404 Not Found\n{"message":"Package not found."}' 1
play_case "403 then API 200" 1 yes \
  present "ERROR: unexpected status from HEAD request: 403 Forbidden" 1 \
  present $'HTTP/2.0 200 OK\n{"name":"image"}' 0
play_case "403 and gh is absent" 1 no \
  present "ERROR: unexpected status from HEAD request: 403 Forbidden" 1 absent "" 0
play_case "403 only inside the tag, on a 500" 1 no \
  present "ERROR: $image:$tag: unexpected status: 500 Internal Server Error" 1 \
  present $'HTTP/2.0 404 Not Found\n{"message":"Package not found."}' 1
play_case "a second output line reads as a workflow command" 1 no \
  present $'ERROR: unexpected status from HEAD request: 500 Internal Server Error\n::warning::injected' 1 present "" 0
play_case "network error" 1 no \
  present "ERROR: failed to do request: Head \"https://ghcr.io/v2/\": dial tcp: lookup ghcr.io: no such host" 1 present "" 0

if ((failures > 0)); then
  echo "$failures case(s) failed."
  exit 1
fi
echo "All cases passed."
