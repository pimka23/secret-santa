# Тайный Санта

Семейный розыгрыш подарков без регистрации, рекламы, трекеров и cookies. Код поддерживает GitHub Pages с Cloudflare и самостоятельное размещение на Yandex Cloud.

## Закрытый розыгрыш

[Открыть демо на GitHub Pages](https://pimka23.github.io/secret-santa/room.html)

В закрытом режиме организатор тоже участвует. При создании он записывается под своим именем и вводит своё пожелание. Остальные записываются по общему приглашению и сохраняют личные ссылки.

Организатор видит список имён и запускает жеребьёвку. По личной ссылке каждый участник, включая организатора, видит имя и пожелание только своего получателя. Если участников двое или трое, собственное назначение раскрывает остальные пары, поэтому для закрытой жеребьёвки нужны хотя бы четыре человека.

Демо на GitHub Pages хранит комнаты в Cloudflare Durable Objects. При самостоятельном размещении на Yandex Cloud комнаты хранятся в YDB, а жеребьёвку проводит Cloud Functions. Через 90 дней доступ к комнате закрывается, а её запись удаляется из рабочего хранилища.

Ссылки организатора и участников содержат разные ключи. Для них сервер возвращает разные данные. Доступ к управлению хостингом и исходным кодом остаётся у владельцев инфраструктуры. Если организатору нельзя доверять такой доступ, хостинг должен находиться у доверенного человека вне розыгрыша.

## Локальный запуск и публикация

Для разработки запустите сайт командой `python3 -m http.server 3000` и в другом терминале запустите Worker.

```sh
npx wrangler@4 dev --port 8787 --var APP_ORIGIN:http://localhost:3000
```

Откройте `http://localhost:3000/room.html`.

Чтобы разместить свою копию интерфейса в GitHub, откройте **Settings → Pages** и выберите **Deploy from a branch**, ветку `main` и папку `/ (root)`. Укажите адрес своего Worker в `productionApiOrigin` в `room.js` и в правиле `connect-src` в `room.html`. В `wrangler.toml` укажите адрес своего GitHub Pages в `APP_ORIGIN`.

## Развёртывание в Yandex Cloud

API Gateway отдаёт сайт и передаёт запросы в Cloud Functions. Данные хранятся в YDB Serverless. Для небольшого семейного розыгрыша предусмотрены [нетарифицируемые месячные лимиты](https://yandex.cloud/ru/docs/billing/concepts/serverless-free-tier). Для создания ресурсов нужен платёжный аккаунт. Превышение лимитов оплачивается по тарифу.

### Через Cloud Shell

Откройте [Cloud Shell](https://yandex.cloud/ru/docs/console/quickstart/cloud-shell) в консоли Yandex Cloud. Впишите ID каталога, в котором нужно создать ресурсы.

```sh
santa_dir=$(mktemp -d /tmp/secret-santa.XXXXXX) &&
git clone --depth 1 https://github.com/pimka23/secret-santa.git "$santa_dir" &&
cd "$santa_dir" &&
npm_config_cache="$santa_dir/.npm-cache" bash server/deploy-yandex.sh 'ID_КАТАЛОГА' --site
```

Скрипт подготовит YDB Serverless, сервисный аккаунт, функцию и шлюз. В конце появится **Адрес сайта** вида `https://<id>.<суффикс>.apigw.yandexcloud.net/`. Ссылки на комнаты, созданные через ту же базу YDB, можно открыть на новом домене, сохранив часть адреса после символа `#`. У [API Gateway](https://yandex.cloud/ru/docs/api-gateway/pricing) есть лимит в 100 000 бесплатных запросов в месяц.

Если версия функции уже загружена, а публикация остановилась на API Gateway, используйте `--gateway-only` вместо `--site`, чтобы повторить только этот шаг.

### Через консоль управления

1. Создайте YDB в режиме **Serverless** и выполните `server/rooms.yql` в редакторе YDB.
2. Создайте сервисный аккаунт с ролью `ydb.editor` на эту базу. Выберите его в настройках версии Cloud Functions, чтобы функция получала временные учётные данные через сервис метаданных.
3. Создайте функцию на **Node.js 22** с точкой входа `server/yandex-function.handler`. Загрузите ZIP с `package.json`, `package-lock.json`, `draw.mjs`, `server/worker.mjs`, `server/ydb-storage.mjs` и `server/yandex-function.js`. Установите тайм-аут 10 секунд.
4. Укажите переменную `YDB_CONNECTION_STRING` со значением Endpoint базы, включая путь в параметре `database`. Переменная `APP_ORIGIN` по умолчанию равна `https://pimka23.github.io`. Включите публичный вызов функции для приглашённых участников.
5. Создайте API Gateway из `server/site-gateway.yaml`, подставив ID функции вместо `__FUNCTION_ID__`. Для этого способа публикации в архиве функции должны быть также `room.html`, `room.js`, `style.css` и `assets/star.svg`.
