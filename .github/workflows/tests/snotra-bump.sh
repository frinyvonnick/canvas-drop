#!/usr/bin/env bash
# Plays .github/workflows/snotra-bump.sh against a local bare repository that stands for
# Snotra, with a fake `gh` (the compare API) and a fake `curl` (production), one case per
# behaviour, and checks the exit code and what Snotra's main became.
# The guarding tests of the fake Snotra pass, or fail when FAKE_SNOTRA_TESTS=red.
#
# Run from anywhere: bash .github/workflows/tests/snotra-bump.sh
# Exit 0 when every case gives the expected result, 1 otherwise.
set -uo pipefail

tests_dir=$(cd "$(dirname "$0")" && pwd)
script="$tests_dir/../snotra-bump.sh"
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
# The scratch repositories keep the files byte for byte, whatever the git config says.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.autocrlf GIT_CONFIG_VALUE_0=false

old_commit=0123456789ab
build_commit=89abcdef0123456789abcdef0123456789abcdef
other_commit=fedcba9876543210fedcba9876543210fedcba98
failures=0

mkdir -p "$work_dir/bin"
printf '#!%s\nprintf "%%s\\n" "$FAKE_COMPARE_STATUS"\n' "$BASH" > "$work_dir/bin/gh"
# Each call answers the next line of FAKE_CURL_ANSWERS (the last one repeats).
printf '#!%s\nn=$(cat "$FAKE_CURL_COUNT" 2>/dev/null || echo 0); echo $((n + 1)) > "$FAKE_CURL_COUNT"\nline=$(sed -n "$((n + 1))p" "$FAKE_CURL_ANSWERS"); [[ -n "$line" ]] || line=$(tail -n1 "$FAKE_CURL_ANSWERS")\nprintf "%%s" "$line"\n' \
  "$BASH" > "$work_dir/bin/curl"
chmod +x "$work_dir/bin/gh" "$work_dir/bin/curl"

# A fresh bare "Snotra" whose main names the old images; prints its path.
make_snotra() {
  local seed="$work_dir/seed" bare="$work_dir/snotra-$RANDOM$RANDOM.git" test_file
  rm -rf "$seed" && mkdir -p "$seed/librechat/brand" "$seed/canvas-drop" "$seed/scripts"
  # Snotra builds LibreChat from brand/Dockerfile (Coolify application, build pack Dockerfile).
  printf '%s\n' '# ARG LIBRECHAT_IMAGE_TAG=v0.8.9-snotra-000000000000 in a comment' 'ARG LIBRECHAT_VERSION=v0.8.9' \
    "ARG LIBRECHAT_IMAGE_TAG=v0.8.9-snotra-$old_commit" 'FROM ghcr.io/frinyvonnick/librechat-api:${LIBRECHAT_IMAGE_TAG}' \
    > "$seed/librechat/brand/Dockerfile"
  printf '%s\n' '# FROM ghcr.io/frinyvonnick/canvas-drop:snotra-000000000000 in a comment' \
    "FROM ghcr.io/frinyvonnick/canvas-drop:snotra-$old_commit" 'HEALTHCHECK NONE' \
    > "$seed/canvas-drop/Dockerfile"
  for test_file in librechat/librechat-base-image.test.mjs librechat/librechat-base-image-published.test.mjs \
    scripts/check-served-versions.test.ts; do
    printf '%s\n' "import { test } from 'node:test';" "import assert from 'node:assert/strict';" \
      "test('guard', () => assert.notEqual(process.env.FAKE_SNOTRA_TESTS, 'red'));" > "$seed/$test_file"
  done
  git -C "$seed" init --quiet --initial-branch=main
  git -C "$seed" add . && git -C "$seed" -c user.name=t -c user.email=t@t commit --quiet -m seed
  git clone --quiet --bare "$seed" "$bare"
  printf '%s\n' "$bare"
}

# run_script <subcommand> <target> [VAR=value...]: runs the script, output in $work_dir/out.
run_script() {
  local subcommand=$1 target=$2
  shift 2
  env PATH="$work_dir/bin:$PATH" SNOTRA_TARGET="$target" BUILD_COMMIT=$build_commit \
    SNOTRA_DIR="$work_dir/clone" FORK_REPOSITORY=frinyvonnick/canvas-drop \
    RUN_URL=https://github.com/frinyvonnick/canvas-drop/actions/runs/20123456789 \
    FAKE_COMPARE_STATUS=ahead FAKE_CURL_COUNT="$work_dir/curl-count" FAKE_CURL_ANSWERS="$work_dir/answers" \
    SNOTRA_DEPLOY_POLL_SECONDS=0 SNOTRA_DEPLOY_TIMEOUT_SECONDS=0 \
    "$@" bash "$script" "$subcommand" > "$work_dir/out" 2>&1
}

image_tag_of() {
  [[ $1 == librechat ]] && echo "v0.8.9-snotra-${build_commit::12}" || echo "snotra-${build_commit::12}"
}

# play_bump <name> <target> <expected exit> <expected new commits on main> [VAR=value...]
play_bump() {
  local name=$1 target=$2 expected_exit=$3 expected_commits=$4
  shift 4
  local bare exit_code before after
  bare=$(make_snotra)
  rm -rf "$work_dir/clone"
  run_script clone "$target" SNOTRA_REPOSITORY="$bare" > /dev/null
  before=$(git -C "$bare" rev-list --count main)
  if [[ -n "${INTRUDER:-}" ]]; then
    # Another commit lands on main between the clone and the push.
    git clone --quiet "$bare" "$work_dir/intruder" && echo note > "$work_dir/intruder/NOTE" &&
      git -C "$work_dir/intruder" add NOTE &&
      git -C "$work_dir/intruder" -c user.name=t -c user.email=t@t commit --quiet -m intruder &&
      git -C "$work_dir/intruder" push --quiet origin main && rm -rf "$work_dir/intruder"
    before=$((before + 1))
  fi
  if [[ -n "${REFUSE_PUSH:-}" ]]; then
    printf '#!/bin/sh\nexit 1\n' > "$bare/hooks/pre-receive" && chmod +x "$bare/hooks/pre-receive"
  fi
  run_script bump "$target" SNOTRA_REPOSITORY="$bare" IMAGE_TAG="${TAG:-$(image_tag_of "$target")}" "$@"
  exit_code=$?
  after=$(git -C "$bare" rev-list --count main)
  if [[ $exit_code -ne $expected_exit || $((after - before)) -ne $expected_commits ]]; then
    echo "FAIL: $name (exit $exit_code, expected $expected_exit; new commits $((after - before)), expected $expected_commits)"
    sed 's/^/    /' "$work_dir/out"
    failures=$((failures + 1))
    return
  fi
  if ((expected_commits > 0)) && ! check_bump_commit "$bare" "$target"; then
    echo "FAIL: $name (the commit on main is not the expected bump)"
    failures=$((failures + 1))
    return
  fi
  echo "ok: $name"
}

# The commit on top of main changes one line, written by the bot, with a valid header.
check_bump_commit() {
  local bare=$1 target=$2 file tag
  tag=$(image_tag_of "$target")
  [[ $target == librechat ]] && file=librechat/brand/Dockerfile || file=canvas-drop/Dockerfile
  [[ "$(git -C "$bare" log -1 --format=%ae main)" == snotra-image-bump@users.noreply.github.com ]] &&
    [[ "$(git -C "$bare" log -1 --format=%s main)" == "chore($target): servir l'image du fork $tag" ]] &&
    [[ "$(git -C "$bare" diff --numstat main~1 main)" == "1"$'\t'"1"$'\t'"$file" ]] &&
    # Snotra's commit-msg hook refuses a line over 100 characters.
    ! git -C "$bare" log -1 --format=%B main | grep -q '.\{101\}' &&
    git -C "$bare" show main:"$file" | grep -qx "\(ARG LIBRECHAT_IMAGE_TAG=\|FROM ghcr.io/frinyvonnick/canvas-drop:\)$tag"
}

# play_skip <name> <messages> <expected output>
play_skip() {
  run_script skip librechat PUSHED_MESSAGES="$2"
  if grep -qx "$3" "$work_dir/out"; then echo "ok: $1"; else
    echo "FAIL: $1"
    sed 's/^/    /' "$work_dir/out"
    failures=$((failures + 1))
  fi
}

# play_wait <name> <target> <expected exit> <answers, one per line>
play_wait() {
  local name=$1 target=$2 expected_exit=$3 exit_code
  printf '%s\n' "$4" > "$work_dir/answers" && rm -f "$work_dir/curl-count"
  run_script wait "$target" IMAGE_TAG="$(image_tag_of "$target")" SERVED_BASE_URL=https://example.invalid \
    SNOTRA_DEPLOY_TIMEOUT_SECONDS="${TIMEOUT:-0}"
  exit_code=$?
  if [[ $exit_code -ne $expected_exit ]] || grep -q '^::warning\|^::notice' "$work_dir/out"; then
    echo "FAIL: $name (exit $exit_code, expected $expected_exit)"
    sed 's/^/    /' "$work_dir/out"
    failures=$((failures + 1))
  else
    echo "ok: $name"
  fi
}

play_skip "a commit with the manual line skips" $'feat: x\n\nSnotra-Deploy: manual' 'skip=true'
play_skip "a commit without it does not" $'feat: x\n\nmentions Snotra-Deploy: manual inline' 'skip=false'

play_bump "LibreChat: one line, one commit on main" librechat 0 1
play_bump "canvas-drop: the FROM line, not the comment" canvas-drop 0 1
play_bump "red Snotra tests leave main unchanged" librechat 1 0 FAKE_SNOTRA_TESTS=red
play_bump "an older build never takes production back" librechat 1 0 FAKE_COMPARE_STATUS=behind
play_bump "a build on another history is refused" canvas-drop 1 0 FAKE_COMPARE_STATUS=diverged
TAG="v0.8.9-snotra-${other_commit::12}" play_bump "a tag that names another commit is refused" librechat 1 0
TAG="snotra" play_bump "a moving tag is refused" canvas-drop 1 0
INTRUDER=1 play_bump "a push refused by a newer main starts again from it" librechat 0 1
REFUSE_PUSH=1 play_bump "a push refused every time fails after the attempts" librechat 1 0 SNOTRA_PUSH_ATTEMPTS=2

# Already served: bump twice on the same Snotra.
bare=$(make_snotra)
rm -rf "$work_dir/clone" && run_script clone librechat SNOTRA_REPOSITORY="$bare" &&
  run_script bump librechat SNOTRA_REPOSITORY="$bare" IMAGE_TAG="$(image_tag_of librechat)"
before=$(git -C "$bare" rev-list --count main)
rm -rf "$work_dir/clone" && run_script clone librechat SNOTRA_REPOSITORY="$bare" &&
  run_script bump librechat SNOTRA_REPOSITORY="$bare" IMAGE_TAG="$(image_tag_of librechat)"
if [[ $? -eq 0 && "$(git -C "$bare" rev-list --count main)" == "$before" ]]; then
  echo "ok: a tag already on main is not committed again"
else
  echo "FAIL: a tag already on main is not committed again"
  failures=$((failures + 1))
fi

served_config="{\"buildInfo\":{\"commit\":\"$build_commit\",\"branch\":\"snotra\"}}"
old_config="{\"buildInfo\":{\"commit\":\"${old_commit}0000000000000000000000000000\",\"branch\":\"snotra\"}}"
TIMEOUT=5 play_wait "LibreChat: waits until the new commit is served" librechat 0 "$old_config"$'\n'"$served_config"
play_wait "LibreChat: another branch is not the build" librechat 1 \
  "{\"buildInfo\":{\"commit\":\"$build_commit\",\"branch\":\"main\"}}"
play_wait "LibreChat: still the old commit at the deadline fails" librechat 1 "$old_config"
play_wait "canvas-drop: /healthz serves the full commit" canvas-drop 0 "{\"commit\":\"$build_commit\"}"
play_wait "canvas-drop: a short commit is not proof" canvas-drop 1 "{\"commit\":\"${build_commit::12}\"}"
play_wait "an unreadable answer is never success, nor echoed" canvas-drop 1 $'not json\n::notice::injected'

echo
if ((failures > 0)); then
  echo "$failures case(s) failed."
  exit 1
fi
echo "Every case passed."
