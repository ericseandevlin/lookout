---
title: Run your own copy
section: more
order: 2
description: "{brand} is open source. Run it on your own machine with Docker and your own AI key."
updated: 2026-12-15
---

Your profile, resume and finds stay in your own database. The only things that leave are search queries and calls to the AI provider you pick.

You need Docker with Compose v2, about 2 GB of free memory for the first build, and an API key for a model (or Ollama running on your machine).

## 1. Get the code

```
git clone https://github.com/ericseandevlin/lookout.git
cd lookout
scripts/selfhost-env.sh you@example.com
```

The script writes a `.env` file with random secrets and makes you the admin.

## 2. Add your AI key

Open `.env` and set `AI_API_KEY`. The defaults use OpenRouter. Anthropic, Ollama and any OpenAI-compatible provider work too. You can also skip this and set it later in **Admin**, **AI settings**, which has a Test button for each provider.

## 3. Start it

```
docker compose up -d --build
```

The first build takes a few minutes.

## 4. Sign in

Open http://localhost:3000 and enter the email you gave the script. There's no email server yet, so get the sign-in link from the log:

```
docker compose logs app | grep auth/verify
```

## 5. First search

Answer the five questions under **Search profile**, add your resume, then press **Search now** on **Finds**.

## Good to know

- **Update:** `git pull && docker compose up -d --build`.
- **Spend limits:** `DAILY_BUDGET_USD` and `USER_DAILY_BUDGET_USD` in `.env`, or in Admin.
- **Only search when you press the button:** set `SCHEDULER=off`.
- **Searches find nothing?** Open **See search report**. Usually the search engines are limiting requests. Try again later, or set `SEARCH_PROVIDER=brave` with a `BRAVE_API_KEY`.
- **Letting other people in** needs HTTPS and an email server. The [full guide on GitHub](https://github.com/ericseandevlin/lookout/blob/main/docs/self-host.md) covers it, along with backups and fixes.
