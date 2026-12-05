# Frost — Advent Calendar Announcer

A standalone Discord bot that announces when each Advent Calendar door becomes available (December 1–24).

## Setup

1. Create a Discord application and bot in the [Developer Portal](https://discord.com/developers/applications).
2. Invite it to your server with the `bot` and `applications.commands` scopes and permission to View Channels, Send Messages, and Embed Links.
3. Set these environment variables on your host:
   - `DISCORD_TOKEN` — the bot token
   - `CLIENT_ID` — the application ID
4. Use Node.js 20 or newer and run `npm install` followed by `npm start` (or use `npm start` on a Node.js host).
5. In Discord, run `/adventannounce setup` and choose the channel, daily time, timezone (for example `Europe/London`), and calendar URL.

## Commands

- `/adventannounce setup` — configure channel, time, timezone, and calendar link
- `/adventannounce test` — send a preview immediately
- `/adventannounce status` — view current settings
- `/adventannounce disable` — stop automatic announcements

Commands are restricted to members with **Manage Server** permission. Settings and sent-door records are stored in `data.json`, so keep persistent storage enabled on your host.

Frost checks the configured local time and announces each date from December 1 through December 24. It records successful announcements to avoid duplicates after restarts.

## Shared Snowflakes with Rux

Frost's `/snowflakes` balance, staff grants, and shop purchases use the same per-server Snowflake wallet as Rux. Rux is the source of truth; Frost needs to be able to reach Rux's dashboard API.

Set these environment variables:

- `RUX_API_URL` — the public base URL of the Rux dashboard, without `/api` at the end
- `RUX_API_KEY` — the same private key configured as `RUX_INTERNAL_API_KEY` on Rux

On the Rux host, set `RUX_INTERNAL_API_KEY` to a long random secret and make sure the Rux dashboard is enabled. Set `RUX_API_URL` and `RUX_API_KEY` on the Frost host, then restart both bots.

Frost verifies that the member belongs to the selected Discord server before reading or changing their wallet. Existing Frost-only balances are imported into Rux once when that member first checks their balance, receives a grant, or makes a purchase. Keep Frost's `data.json` persistent until those legacy balances have been migrated.
