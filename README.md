# Age Timeline Helper PWA

PWA-приложение для писателей: оно показывает возраст персонажей в выбранный месяц, размещает события на временной линии и помогает хранить хронологию книги без противоречий.

Веб-версия создана на React + TypeScript + Vite. Она работает локально и офлайн без регистрации. Подключение Supabase добавляет вход по email и ручную синхронизацию между устройствами, а Cloudflare Pages используется для публикации.

Исходная Java/Swing-версия оставлена в папках `src` и `data` для истории. PWA находится в `src-web`.

## Возможности

- выбор года и месяца;
- расчёт возраста каждого персонажа на выбранную дату;
- события на горизонтальной временной линии;
- создание, изменение и удаление персонажей и событий;
- настройка диапазона лет;
- автоматическое локальное сохранение в IndexedDB;
- работа без интернета после первого открытия;
- импорт и экспорт резервной копии JSON;
- необязательный вход по magic link и синхронизация через Supabase;
- интерфейс для альбомной ориентации iPhone;
- установка на домашний экран как самостоятельное приложение.

## 1. Запуск на компьютере

Требуется Node.js 20.19 или новее (также подходит Node.js 22.12+).

```bash
npm install
npm run dev
```

Vite покажет локальный адрес, обычно `http://localhost:5173`. Откройте его в браузере.

Проверка production-сборки:

```bash
npm run build
npm run preview
```

Готовая сборка создаётся в папке `dist`.

Supabase для локального запуска не обязателен. Если переменные окружения отсутствуют, приложение продолжает полноценно работать только с IndexedDB и JSON-резервными копиями.

## 2. Создание проекта Supabase

1. Зарегистрируйтесь на [supabase.com](https://supabase.com/) и нажмите **New project**.
2. Выберите организацию, имя проекта, регион и задайте пароль базы данных.
3. Дождитесь создания проекта.
4. Откройте **SQL Editor** → **New query**.
5. Выполните следующий SQL целиком:

```sql
create table if not exists public.timeline_documents (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.timeline_documents enable row level security;

create policy "Users can read their own timeline"
on public.timeline_documents
for select
to authenticated
using ((select auth.uid()) = user_id);

create policy "Users can create their own timeline"
on public.timeline_documents
for insert
to authenticated
with check ((select auth.uid()) = user_id);

create policy "Users can update their own timeline"
on public.timeline_documents
for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy "Users can delete their own timeline"
on public.timeline_documents
for delete
to authenticated
using ((select auth.uid()) = user_id);
```

Если запрос запускается повторно и Supabase сообщает, что policy уже существует, удалять таблицу не нужно: политики уже созданы.

### Получение адреса и ключа

В Supabase откройте **Project Settings** → **API** (в некоторых версиях панели: **Connect** → **App Frameworks**). Скопируйте:

- Project URL вида `https://abcdefgh.supabase.co`;
- Publishable key вида `sb_publishable_...`.

Если проект показывает старые ключи, можно использовать `anon public` key. Никогда не добавляйте в PWA ключ `service_role` или secret key: он обходит Row Level Security.

В корне проекта создайте файл `.env.local`:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME
```

Шаблон уже находится в `.env.example`. После создания или изменения `.env.local` перезапустите `npm run dev`.

### Создание единственного пользователя

1. Откройте **Authentication** → **Users**.
2. Нажмите **Add user** → **Create new user**.
3. Введите свой email и надёжный пароль.
4. Включите **Auto Confirm User**, если этот переключатель показывается, и создайте пользователя.
5. Откройте **Authentication** → **Providers** → **Email** и убедитесь, что вход по email включён.
6. В общих настройках Auth отключите **Allow new users to sign up**. После этого входить сможет только уже созданный пользователь.

Приложение не содержит формы регистрации и не отправляет magic link. Оно выполняет только вход существующего пользователя по email и паролю.

### Проверка Supabase

1. Перезапустите приложение.
2. Откройте нижний пункт **Проект** и найдите раздел **Облачная копия**.
3. Введите email и пароль созданного пользователя.
4. Сразу после входа приложение автоматически проверит облачную копию. Если строка уже существует, её данные заменят локальную временную линию. Если строки ещё нет, текущая локальная линия будет сохранена как первая облачная копия.
5. Измените название, героя, событие или настройки и подождите появления статуса **Синхронизировано**.
6. В Supabase откройте **Table Editor** → `timeline_documents`: там должна быть одна строка с обновлённым полем `data`.

После первоначальной загрузки каждое изменение сохраняется в IndexedDB на устройстве и автоматически отправляется в Supabase с небольшой задержкой. При временной потере сети локальная работа продолжается; после восстановления соединения приложение повторяет синхронизацию. Один аккаунт хранит одну временную линию, как и исходное Java-приложение.

## 3. Публикация на Cloudflare Pages

### Вариант через GitHub

1. Создайте репозиторий GitHub и отправьте в него проект.
2. Зарегистрируйтесь в [Cloudflare](https://dash.cloudflare.com/).
3. Откройте **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
4. Выберите репозиторий.
5. Укажите параметры сборки:

```text
Framework preset: Vite
Build command: npm run build
Build output directory: dist
Root directory: /
```

6. В разделе **Environment variables** добавьте для Production и Preview:

```text
VITE_SUPABASE_URL = https://YOUR_PROJECT_ID.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY = sb_publishable_REPLACE_ME
```

7. Нажмите **Save and Deploy**.

Cloudflare выдаст адрес вида `https://PROJECT_NAME.pages.dev`. Файлы `_redirects` и `_headers` уже включены в проект и при сборке попадут в `dist`.

### После первого деплоя

Вернитесь в Supabase → **Authentication** → **URL Configuration** и:

1. добавьте адрес `https://PROJECT_NAME.pages.dev` в Redirect URLs;
2. замените Site URL на этот адрес либо на собственный production-домен;
3. выполните в Cloudflare новый deploy, если меняли переменные окружения.

Если вы подключаете собственный домен, добавьте его и в Cloudflare Pages → **Custom domains**, и в список Redirect URLs Supabase.

### Обновление приложения

После каждого push в подключённую ветку Cloudflare автоматически собирает и публикует новую версию. Service worker использует стратегию автоматического обновления. Если iPhone некоторое время показывает старую версию, полностью закройте PWA и откройте её снова.

## 4. Установка на iPhone

1. Откройте опубликованный HTTPS-адрес в Safari.
2. Нажмите кнопку **Поделиться**.
3. Выберите **На экран «Домой»**.
4. Запустите приложение с появившейся иконки.
5. Поверните iPhone горизонтально.

В манифесте запрошена ориентация `landscape`, однако iOS и пользовательская блокировка поворота могут влиять на результат. Поэтому приложение не ломается в портретном режиме, а показывает подсказку повернуть устройство.

Для проверки офлайн-режима один раз откройте опубликованное приложение с интернетом, дождитесь загрузки, затем включите авиарежим и откройте его повторно. Облачная синхронизация без сети недоступна, но локальное редактирование продолжит работать.

## 5. Резервные копии и перенос старых данных

Исходные примеры из `data/characters.json` и `data/events.json` уже добавлены в начальное состояние PWA. При первом запуске приложение сохраняет их в IndexedDB.

Кнопка **Экспорт** остаётся независимой резервной копией: она создаёт единый JSON-файл со всеми персонажами, событиями и настройками. Кнопка **Импорт** принимает файл такого формата, заменяет текущую линию после подтверждения и, если выполнен вход, автоматически синхронизирует импортированные данные с Supabase.

Перед очисткой данных Safari, сменой телефона или загрузкой облачной версии рекомендуется сделать экспорт JSON.

## Структура проекта

```text
src-web/
  App.tsx          основной интерфейс
  cloud.ts         авторизация и Supabase
  localDb.ts       IndexedDB
  dateUtils.ts     расчёт возраста и дат
  initialData.ts   начальные данные из Java-версии
  styles.css       portrait-first дизайн
public/
  apple-touch-icon.png  иконка PWA и домашнего экрана iPhone
  _headers         заголовки Cloudflare
  _redirects       маршрутизация SPA
src/               исходная Java/Swing-версия
data/              исходные JSON-файлы
```

## Безопасность

- `.env.local` исключён из Git.
- В клиенте допустим только publishable/anon key.
- Доступ к строке ограничен политиками RLS через `auth.uid()`.
- `service_role`, secret key и пароль базы данных нельзя помещать в исходный код или настройки Cloudflare для клиентской сборки.
- Экспортированный JSON содержит данные вашей книги; храните резервные копии в безопасном месте.
