#!/usr/bin/env bash
# Concurrency sweep against the Integration API, one workload run per level.
#
#   scripts/benchmark-sweep.sh OUT_DIR "1:120 5:500 10:1000 20:1000 50:1000 100:1000"
#
# Each "C:N" pair sends N fresh events at concurrency C (npm run workload), then waits
# until every event has settled, plus a pause, so runs don't overlap in the host's
# metrics. The sweep stops with a non-zero exit if a run fails, or if any event was not
# accepted, not settled within SETTLE_TIMEOUT_S (default 900) or ended `failed`: later
# levels would measure a backlog, not a clean run. Needs PAXAFE_API_URL and LOAD_TEST_API_KEY (or
# ENV_FILE pointing at a gitignored file that sets it).
#
# If SQS_QUEUE_URL is set and the AWS CLI is signed in, queue depth is sampled every 2 s
# into OUT_DIR/sqs.csv (epoch_s,visible,in_flight). Nothing secret is printed.
set -euo pipefail
# Written for bash 3.2 too (macOS /bin/bash): under `set -u` an empty array must be expanded
# as ${a[@]+"${a[@]}"}.

out=${1:?output directory}
levels=${2:-"1:120 5:500 10:1000 20:1000 50:1000 100:1000"}
pause=${PAUSE_SECONDS:-45}
mkdir -p "$out"
env_args=()
[[ -n "${ENV_FILE:-}" ]] && env_args=(--env-file "$ENV_FILE")

sampler=""
if [[ -n "${SQS_QUEUE_URL:-}" ]] && command -v aws >/dev/null; then
  region=$(cut -d. -f2 <<<"${SQS_QUEUE_URL#https://}")
  (
    while :; do
      read -r visible inflight < <(aws sqs get-queue-attributes --region "$region" --queue-url "$SQS_QUEUE_URL" \
        --attribute-names ApproximateNumberOfMessages ApproximateNumberOfMessagesNotVisible \
        --query 'Attributes.[ApproximateNumberOfMessages,ApproximateNumberOfMessagesNotVisible]' --output text 2>/dev/null || echo "? ?")
      echo "$(date +%s),$visible,$inflight" >> "$out/sqs.csv"
      sleep 2
    done
  ) &
  sampler=$!
  trap '[[ -n "$sampler" ]] && kill "$sampler" 2>/dev/null || true' EXIT
fi

# Warm the API (a free Render service sleeps when idle).
curl -s -m 120 -o /dev/null -w "warm-up: %{http_code} in %{time_total}s\n" "${PAXAFE_API_URL%/}/health"

for level in $levels; do
  c=${level%%:*}
  n=${level##*:}
  echo "$(date -u +%H:%M:%S) concurrency $c, $n events"
  # Remove a report from an earlier sweep, so a failed run can't be judged by it.
  rm -f "$out/c$c.json"
  if ! npm run -s workload -- --events "$n" --concurrency "$c" --timeout-s "${SETTLE_TIMEOUT_S:-900}" \
    ${env_args[@]+"${env_args[@]}"} --label "c$c n$n ${LABEL:-}" --out "$out/c$c.json" > /dev/null 2> "$out/c$c.log"; then
    echo "stopping: the workload at concurrency $c failed; see $out/c$c.log" >&2
    exit 1
  fi
  problem=$(node -e '
    const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const p = r.processing;
    if (r.errorRate > 0) console.log(`${r.events - r.send.accepted} not accepted, ${p.unsettled} unsettled, ${p.byStatus.failed ?? 0} failed, of ${r.events} events`);
  ' "$out/c$c.json")
  if [[ -n "$problem" ]]; then
    echo "stopping: unclean run at concurrency $c ($problem); see $out/c$c.json" >&2
    exit 1
  fi
  echo "$(date -u +%H:%M:%S) done; pausing ${pause}s"
  sleep "$pause"
done
