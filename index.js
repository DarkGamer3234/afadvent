const {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder,
  PermissionFlagsBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder,
  ButtonStyle
} = require("discord.js");
const fs = require("node:fs");
const path = require("node:path");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
if (!TOKEN || !CLIENT_ID) {
  console.error("Missing DISCORD_TOKEN or CLIENT_ID environment variable.");
  process.exit(1);
}

const DATA_FILE = path.join(__dirname, "data.json");
const configs = loadData();
const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function loadData() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return { guilds: parsed.guilds || {}, sent: parsed.sent || {} };
  } catch {
    return { guilds: {}, sent: {} };
  }
}
function saveData() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(configs, null, 2));
}
function getLocalParts(date, timezone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(date);
  return Object.fromEntries(parts.map(p => [p.type, p.value]));
}
function validTimezone(zone) {
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; }
  catch { return false; }
}
function buildAnnouncement(day, url) {
  const embed = new EmbedBuilder()
    .setColor(0xF28C28)
    .setTitle(`🎄 Advent Calendar — Door ${day} is ready!`)
    .setDescription(`It's time to open **Door ${day}**! Head over to the Advent Calendar and claim today's surprise.\n\nDon't forget to keep your streak going! ❄️`)
    .setFooter({ text: "Frost • Advent Calendar Announcements" })
    .setTimestamp();
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel("Open Advent Calendar").setStyle(ButtonStyle.Link).setURL(url)
  );
  return { embeds: [embed], components: [row] };
}
async function announce(guildId, day, dateKey, channelOverride) {
  const cfg = configs.guilds[guildId];
  if (!cfg) throw new Error("Advent announcements are not configured.");
  const channel = channelOverride || await client.channels.fetch(cfg.channelId);
  if (!channel || !channel.isTextBased() || !channel.send) throw new Error("The announcement channel is unavailable.");
  await channel.send(buildAnnouncement(day, cfg.calendarUrl));
  if (dateKey) {
    configs.sent[guildId] ||= [];
    if (!configs.sent[guildId].includes(dateKey)) configs.sent[guildId].push(dateKey);
    saveData();
  }
}
async function schedulerTick() {
  const now = new Date();
  if (now.getUTCHours() !== 0 || now.getUTCMinutes() !== 0) return;
  const day = now.getUTCDate(), month = now.getUTCMonth() + 1, year = now.getUTCFullYear();
  if (month !== 12 || day < 1 || day > 24) return;
  const key = year + "-12-" + String(day).padStart(2, "0");
  for (const [guildId] of Object.entries(configs.guilds)) {
    try {
      if ((configs.sent[guildId] || []).includes(key)) continue;
      await announce(guildId, day, key);
      console.log("Announced Advent door " + day + " in guild " + guildId + " at 00:00 GMT");
    } catch (error) { console.error("Advent announcement failed for guild " + guildId + ":", error.message); }
  }
}

const commands = [
  new SlashCommandBuilder().setName("adventannounce").setDescription("Configure Frost's Advent Calendar announcements")
    .addSubcommand(s => s.setName("setup").setDescription("Set the daily announcement")
      .addChannelOption(o => o.setName("channel").setDescription("Where announcements should be posted").setRequired(true))
      .addStringOption(o => o.setName("time").setDescription("Daily time in 24-hour format, e.g. 09:00").setRequired(true))
      .addStringOption(o => o.setName("timezone").setDescription("Timezone, e.g. Europe/London").setRequired(true))
      .addStringOption(o => o.setName("calendar_url").setDescription("Link to your Advent Calendar").setRequired(true)))
    .addSubcommand(s => s.setName("test").setDescription("Send a preview announcement now"))
    .addSubcommand(s => s.setName("status").setDescription("Show the current announcement settings"))
    .addSubcommand(s => s.setName("disable").setDescription("Disable automatic announcements"))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .toJSON(),
  new SlashCommandBuilder().setName("snowflakes").setDescription("Frost snowflake rewards shop")
    .addSubcommand(s => s.setName("balance").setDescription("Check your balance"))
    .addSubcommand(s => s.setName("shop").setDescription("Browse role rewards"))
    .addSubcommand(s => s.setName("addrole").setDescription("Create a role and add it to the shop")
      .addStringOption(o => o.setName("name").setDescription("Role name").setMaxLength(80).setRequired(true))
      .addIntegerOption(o => o.setName("cost").setDescription("Snowflake cost").setMinValue(1).setMaxValue(1000000).setRequired(true))
      .addStringOption(o => o.setName("colour").setDescription("Hex colour, e.g. #ff9417").setMaxLength(7)))
    .addSubcommand(s => s.setName("remove").setDescription("Remove a shop listing")
      .addStringOption(o => o.setName("item").setDescription("Shop item ID").setRequired(true)))
    .addSubcommand(s => s.setName("grant").setDescription("Give a member snowflakes")
      .addUserOption(o => o.setName("member").setDescription("Member").setRequired(true))
      .addIntegerOption(o => o.setName("amount").setDescription("Amount").setMinValue(1).setMaxValue(1000000).setRequired(true)))
    .addSubcommand(s => s.setName("buy").setDescription("Buy a role reward")
      .addStringOption(o => o.setName("item").setDescription("Shop item ID").setRequired(true)))
    .setDefaultMemberPermissions(PermissionFlagsBits.SendMessages)
    .toJSON()
];

client.once("ready", async () => {
  console.log(`Frost is online as ${client.user.tag}`);
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  try {
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
    console.log("Registered /adventannounce");
  } catch (error) {
    console.error("Slash command registration failed:", error);
  }
  await schedulerTick();
  setInterval(schedulerTick, 15000);
});

client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName === "snowflakes") {
    if (!interaction.guild) return interaction.reply({ content: "Use this command in a server.", ephemeral: true });
    const g = configs.guilds[interaction.guildId] ||= {};
    g.shopRoles ||= []; g.balances ||= {};
    const sub = interaction.options.getSubcommand(), uid = interaction.user.id;
    g.balances[uid] ||= 0;
    if (sub === "balance") return interaction.reply({ content: "❄️ You have **" + g.balances[uid] + " snowflakes**.", ephemeral: true });
    if (sub === "shop") {
      const desc = g.shopRoles.length ? g.shopRoles.map(x => "**" + x.id + " — " + x.name + "**\n❄️ " + x.cost + " snowflakes").join("\n\n") : "The shop is empty. Staff can add roles with /snowflakes addrole.";
      return interaction.reply({ embeds: [new EmbedBuilder().setColor(0xF28C28).setTitle("❄️ Snowflake Shop").setDescription(desc)], ephemeral: true });
    }
    if (["addrole", "remove", "grant"].includes(sub) && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild))
      return interaction.reply({ content: "You need Manage Server to do that.", ephemeral: true });
    if (sub === "grant") {
      const member = interaction.options.getUser("member", true), amount = interaction.options.getInteger("amount", true);
      g.balances[member.id] = (g.balances[member.id] || 0) + amount; saveData();
      return interaction.reply({ content: "Added " + amount + " snowflakes to " + member + ".", ephemeral: true });
    }
    if (sub === "addrole") {
      const name = interaction.options.getString("name", true), cost = interaction.options.getInteger("cost", true), colour = interaction.options.getString("colour") || "#ff9417";
      if (!/^#[0-9a-fA-F]{6}$/.test(colour)) return interaction.reply({ content: "Use a hex colour such as #ff9417.", ephemeral: true });
      await interaction.deferReply({ ephemeral: true });
      try {
        const role = await interaction.guild.roles.create({ name, color: colour, reason: "Frost Snowflake Shop reward" });
        const item = { id: "role_" + role.id, roleId: role.id, name, cost };
        g.shopRoles.push(item); saveData();
        return interaction.editReply("Created role " + name + " and added it to the shop for " + cost + " snowflakes. Item ID: " + item.id);
      } catch (error) { return interaction.editReply("Couldn't create the role. Give Frost Manage Roles and move its highest role above reward roles. " + error.message); }
    }
    if (sub === "remove") {
      const id = interaction.options.getString("item", true), old = g.shopRoles.length;
      g.shopRoles = g.shopRoles.filter(x => x.id !== id);
      if (old === g.shopRoles.length) return interaction.reply({ content: "Shop item not found.", ephemeral: true });
      saveData(); return interaction.reply({ content: "Removed the shop listing. The Discord role was not deleted.", ephemeral: true });
    }
    if (sub === "buy") {
      const id = interaction.options.getString("item", true), item = g.shopRoles.find(x => x.id === id);
      if (!item) return interaction.reply({ content: "That item isn't in the shop. Use /snowflakes shop.", ephemeral: true });
      if (g.balances[uid] < item.cost) return interaction.reply({ content: "You need " + (item.cost - g.balances[uid]) + " more snowflakes.", ephemeral: true });
      await interaction.deferReply({ ephemeral: true });
      try {
        const role = await interaction.guild.roles.fetch(item.roleId).catch(() => null);
        if (!role || role.managed || role.position >= interaction.guild.members.me.roles.highest.position) return interaction.editReply("That role is unavailable. Contact a server admin.");
        const member = await interaction.guild.members.fetch(uid);
        if (member.roles.cache.has(role.id)) return interaction.editReply("You already have this role; you haven't been charged.");
        await member.roles.add(role, "Frost Snowflake Shop purchase");
        g.balances[uid] -= item.cost; saveData();
        return interaction.editReply("Purchase complete! You received " + role.name + " for " + item.cost + " snowflakes.");
      } catch (error) { return interaction.editReply("Purchase failed: " + error.message); }
    }
    return;
  }
  if (interaction.commandName !== "adventannounce") return;
  const sub = interaction.options.getSubcommand();
  const guildId = interaction.guildId;
  if (!guildId) return interaction.reply({ content: "Use this command in a server.", ephemeral: true });
  if (sub === "setup") {
    const channel = interaction.options.getChannel("channel");
    const time = interaction.options.getString("time");
    const timezone = interaction.options.getString("timezone");
    const calendarUrl = interaction.options.getString("calendar_url");
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      return interaction.reply({ content: "Invalid time. Use 24-hour format such as 09:00 or 18:30.", ephemeral: true });
    }
    if (!validTimezone(timezone)) {
      return interaction.reply({ content: "I don't recognise that timezone. Try Europe/London or UTC.", ephemeral: true });
    }
    try { new URL(calendarUrl); } catch {
      return interaction.reply({ content: "Please provide a valid calendar URL beginning with https://", ephemeral: true });
    }
    if (!channel.isTextBased() || !channel.send) {
      return interaction.reply({ content: "Choose a text channel I can send messages in.", ephemeral: true });
    }
    configs.guilds[guildId] = { channelId: channel.id, time, timezone, calendarUrl };
    saveData();
    return interaction.reply({ content: `❄️ Frost is set up! I'll announce doors 1–24 in ${channel} every day at **${time} (${timezone})** from December 1 to 24.`, ephemeral: true });
  }
  if (sub === "disable") {
    delete configs.guilds[guildId];
    saveData();
    return interaction.reply({ content: "Automatic Advent announcements have been disabled.", ephemeral: true });
  }
  const cfg = configs.guilds[guildId];
  if (sub === "status") {
    if (!cfg) return interaction.reply({ content: "Frost isn't configured yet. Use `/adventannounce setup`.", ephemeral: true });
    return interaction.reply({ content: `**Channel:** <#${cfg.channelId}>\n**Time:** ${cfg.time}\n**Timezone:** ${cfg.timezone}\n**Calendar:** ${cfg.calendarUrl}`, ephemeral: true });
  }
  if (sub === "test") {
    if (!cfg) return interaction.reply({ content: "Set Frost up first with `/adventannounce setup`.", ephemeral: true });
    await interaction.deferReply({ ephemeral: true });
    try {
      const p = getLocalParts(new Date(), cfg.timezone);
      const day = Number(p.month) === 12 && Number(p.day) >= 1 && Number(p.day) <= 24 ? Number(p.day) : 1;
      await announce(guildId, day, null);
      return interaction.editReply(`Test announcement sent for door ${day} in <#${cfg.channelId}>.`);
    } catch (error) {
      return interaction.editReply(`Couldn't send the test: ${error.message}`);
    }
  }
});

client.login(TOKEN);
