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
