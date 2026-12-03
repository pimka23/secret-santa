#!/usr/bin/env bash
set -euo pipefail

if [[ $# < 1 || $# > 2 || ! "$1" =~ ^[a-z0-9]{20}$ || ( $# == 2 && "$2" != --site && "$2" != --gateway-only ) ]]; then
  echo "Укажите ID каталога Yandex Cloud: bash server/deploy-yandex.sh <ID> [--site|--gateway-only]" >&2
  exit 2
fi

folder_id=$1
resource_name=secret-santa-rooms
project_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_dir"

mode=${2:-}
required_tools=(yc jq curl)
if [[ "$mode" != --gateway-only ]]; then
  required_tools+=(node npm)
fi

for tool in "${required_tools[@]}"; do
  if ! command -v "$tool" >/dev/null; then
    echo "В Cloud Shell не найдена команда $tool." >&2
    exit 2
  fi
done

find_resource_id() {
  yc "$@" list --folder-id "$folder_id" --format json |
    jq -r --arg name "$resource_name" '.[]? | select(.name == $name) | .id'
}

publish_site() {
  local function_id=$1 gateway_id domain
  echo "Публикую сайт на API Gateway."
  sed "s/__FUNCTION_ID__/$function_id/g" server/site-gateway.yaml > "$work_dir/gateway.yaml"
  gateway_id=$(find_resource_id serverless api-gateway)
  if [[ -z "$gateway_id" ]]; then
    gateway_id=$(yc serverless api-gateway create --name "$resource_name" --folder-id "$folder_id" \
      --spec "$work_dir/gateway.yaml" --format json | jq -er .id)
  else
    yc serverless api-gateway update --id "$gateway_id" --spec "$work_dir/gateway.yaml"
  fi
  domain=$(yc serverless api-gateway get --id "$gateway_id" --format json | jq -er .domain)
  if [[ ! "$domain" =~ ^[a-z0-9-]+(\.[a-z0-9-]+)?\.apigw\.yandexcloud\.net$ ]]; then
    printf 'Не удалось подтвердить адрес API Gateway: %s\n' "$domain" >&2
    exit 1
  fi
  curl --silent --show-error --fail --retry 4 --retry-all-errors --max-time 10 \
    --output "$work_dir/site.html" "https://$domain/"
  grep -q 'room-form' "$work_dir/site.html"
  printf '\nАдрес сайта: https://%s/\n' "$domain"
}

if [[ "$mode" == --gateway-only ]]; then
  work_dir=$(mktemp -d)
  trap 'rm -rf -- "$work_dir"' EXIT
  function_id=$(find_resource_id serverless function)
  if [[ -z "$function_id" ]]; then
    echo "Функция $resource_name не найдена. Сначала запустите скрипт с параметром --site." >&2
    exit 1
  fi
  publish_site "$function_id"
  exit
fi

if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)'; then
  if [[ ${SANTA_NODE_BOOTSTRAPPED:-} == 1 ]]; then
    echo "Не удалось запустить Node.js 22 в Cloud Shell." >&2
    exit 2
  fi
  echo "Запускаю Node.js 22 для подготовки таблицы."
  export SANTA_NODE_BOOTSTRAPPED=1
  exec npm exec --yes --package=node@22 --package=npm@10 -- \
    bash "$project_dir/server/deploy-yandex.sh" "$@"
fi

work_dir=$(mktemp -d)
trap 'rm -rf -- "$work_dir"' EXIT

function_source="$work_dir/function"
mkdir -p "$function_source/server" "$function_source/assets"
cp package.json package-lock.json draw.mjs "$function_source/"
cp server/worker.mjs server/yandex-function.js server/ydb-storage.mjs "$function_source/server/"
cp room.html room.js style.css "$function_source/"
cp assets/star.svg "$function_source/assets/"
printf '%s\n' 'export { handler } from "./server/yandex-function.js";' > "$function_source/index.js"

echo "Устанавливаю зависимости для подготовки таблицы."
npm ci --ignore-scripts --no-audit --no-fund

echo "Подготавливаю YDB Serverless и сервисный аккаунт."
database_id=$(find_resource_id ydb database)
if [[ -z "$database_id" ]]; then
  database_id=$(yc ydb database create --name "$resource_name" --serverless \
    --folder-id "$folder_id" --format json | jq -er .id)
fi
database=$(yc ydb database get --id "$database_id" --format json)
database_endpoint=$(jq -er 'select(.serverless_database != null) | .endpoint' <<< "$database")

service_account_id=$(find_resource_id iam service-account)
if [[ -z "$service_account_id" ]]; then
  service_account_id=$(yc iam service-account create --name "$resource_name" \
    --folder-id "$folder_id" --format json | jq -er .id)
fi

bindings=$(yc ydb database list-access-bindings --id "$database_id" --format json)
if ! jq -e --arg id "$service_account_id" '.[]? | select(.role_id == "ydb.editor" and .subject.id == $id)' \
  >/dev/null <<< "$bindings"; then
  yc ydb database add-access-binding --id "$database_id" --role ydb.editor \
    --service-account-id "$service_account_id"
fi

YDB_CONNECTION_STRING="$database_endpoint" node --input-type=module <<'JS'
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { AccessTokenCredentialsProvider } from "@ydbjs/auth/access-token";
import { Driver } from "@ydbjs/core";
import { query } from "@ydbjs/query";

const endpoint = new URL(process.env.YDB_CONNECTION_STRING);
if (endpoint.protocol !== "grpcs:" || !endpoint.hostname.endsWith(".yandexcloud.net")) {
  throw new Error("Не удалось подтвердить адрес базы Yandex Cloud.");
}
const token = execFileSync("yc", ["iam", "create-token"], { encoding: "utf8" }).trim();
const driver = new Driver(endpoint.href, { credentialsProvider: new AccessTokenCredentialsProvider({ token }) });
try {
  await driver.ready(AbortSignal.timeout(30000));
  const sql = query(driver);
  const schema = await readFile("server/rooms.yql", "utf8");
  await sql(schema).idempotent(true).timeout(30000);
} finally {
  driver.close();
}
JS

echo "Публикую функцию."
function_id=$(find_resource_id serverless function)
if [[ -z "$function_id" ]]; then
  function_id=$(yc serverless function create --name "$resource_name" \
    --folder-id "$folder_id" --format json | jq -er .id)
fi

yc serverless function version create --function-id "$function_id" \
  --runtime nodejs22 --entrypoint index.handler --memory 256MB --execution-timeout 10s \
  --source-path "$function_source" --service-account-id "$service_account_id" \
  --environment "YDB_CONNECTION_STRING=$database_endpoint"
yc serverless function allow-unauthenticated-invoke --id "$function_id"

function_url="https://functions.yandexcloud.net/$function_id"
curl --silent --show-error --fail --retry 4 --retry-all-errors --max-time 10 \
  --get --request OPTIONS --data-urlencode 'path=/api/rooms' \
  --header 'Origin: https://pimka23.github.io' --header 'Access-Control-Request-Method: POST' \
  --dump-header "$work_dir/headers" --output /dev/null "$function_url"
if ! grep -qi '^access-control-allow-origin: https://pimka23\.github\.io' "$work_dir/headers"; then
  echo "Функция развёрнута, но браузер пока не получил разрешение на запросы: $function_url" >&2
  exit 1
fi
printf '\nАдрес функции: %s\n' "$function_url"

if [[ "$mode" == --site ]]; then
  publish_site "$function_id"
fi
