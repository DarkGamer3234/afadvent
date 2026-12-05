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
const RUX_API_URL = String(process.env.RUX_API_URL || "").replace(/\/+$/, "");
const RUX_API_KEY = String(process.env.RUX_API_KEY || "");
async function ruxSnowflakeRequest(payload) {
  if (!RUX_API_URL || !RUX_API_KEY) throw new Error("Frost is not linked to Rux yet. Set RUX_API_URL and RUX_API_KEY in Frost's environment variables.");
  const response = await fetch(RUX_API_URL + "/api/internal/snowflakes", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-rux-api-key": RUX_API_KEY },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw new Error(data.error || "Rux could not process the Snowflake request.");
  return data;
}
async function importLegacyBalance(guildId, userId, guildConfig) {
  guildConfig.balances ||= {};
  guildConfig.ruxImported ||= {};
  if (guildConfig.ruxImported[userId]) return;
  const legacy = Math.max(0, Math.floor(Number(guildConfig.balances[userId]) || 0));
  if (legacy) {
    await ruxSnowflakeRequest({
      operation: "adjust", guildId, userId, amount: legacy,
      transactionId: "frost-legacy-import-" + guildId + "-" + userId,
      reason: "One-time migration of the old Frost Snowflake balance"
    });
    guildConfig.balances[userId] = 0;
  }
  guildConfig.ruxImported[userId] = true;
  saveData();
}
async function getSharedBalance(guildId, userId, guildConfig) {
  await importLegacyBalance(guildId, userId, guildConfig);
  const result = await ruxSnowflakeRequest({ operation: "balance", guildId, userId });
  return result.balance;
}
async function adjustSharedBalance(guildId, userId, amount, transactionId, reason, guildConfig) {
  await importLegacyBalance(guildId, userId, guildConfig);
  return ruxSnowflakeRequest({ operation: "adjust", guildId, userId, amount, transactionId, reason });
}
async function purchaseShopItem(interaction, guildConfig, item) {
  await interaction.deferReply({ ephemeral: true });
  let charged = false;
  try {
    const role = await interaction.guild.roles.fetch(item.roleId).catch(() => null);
    const botMember = interaction.guild.members.me || await interaction.guild.members.fetchMe();
    if (!role || role.managed || role.position >= botMember.roles.highest.position) return interaction.editReply("That role is unavailable. Please contact a server admin.");
    const member = await interaction.guild.members.fetch(interaction.user.id);
    if (member.roles.cache.has(role.id)) return interaction.editReply("You already have this role; you haven't been charged.");
    const purchaseId = "frost-shop-" + interaction.guildId + "-" + interaction.id;
    const result = await adjustSharedBalance(interaction.guildId, interaction.user.id, -item.cost, purchaseId, "Frost shop purchase: " + item.name, guildConfig);
    charged = true;
    try {
      await member.roles.add(role, "Frost shop purchase using Rux Snowflakes");
    } catch (roleError) {
      await adjustSharedBalance(interaction.guildId, interaction.user.id, item.cost, purchaseId + "-refund", "Refund: Frost role assignment failed", guildConfig);
      charged = false;
      throw roleError;
    }
    return interaction.editReply("Purchase complete! You received **" + role.name + "** for ❄️ " + item.cost + " Snowflakes. Your shared Rux balance is **" + result.balance + "**.");
  } catch (error) {
    return interaction.editReply((charged ? "Your Snowflakes were deducted, but the role could not be assigned. Please contact staff for a refund. " : "") + "Purchase failed: " + error.message);
  }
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
      .addStringOption(o => o.setName("calendar_url").setDescription("Link to your Advent Calendar").setRequired(true)))
    .addSubcommand(s => s.setName("test").setDescription("Send a preview announcement now"))
    .addSubcommand(s => s.setName("status").setDescription("Show the current announcement settings"))
    .addSubcommand(s => s.setName("disable").setDescription("Disable automatic announcements"))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .toJSON(),
  new SlashCommandBuilder().setName("snowflakes").setDescription("Frost snowflake rewards shop")
    .addSubcommand(s => s.setName("balance").setDescription("Check your balance"))
    .addSubcommand(s => s.setName("shop").setDescription("Browse role rewards"))
    .addSubcommand(s => s.setName("setupshop").setDescription("Create Frost's six standard shop roles"))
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
  if (interaction.isButton() && interaction.customId.startsWith("frost_shop_buy:")) {
    if (!interaction.guild) return interaction.reply({ content: "Use this shop in a server.", ephemeral: true });
    const g = configs.guilds[interaction.guildId];
    if (!g) return interaction.reply({ content: "This shop is no longer configured.", ephemeral: true });
    g.shopRoles ||= []; g.balances ||= {};
    const id = interaction.customId.slice("frost_shop_buy:".length);
    const item = g.shopRoles.find(x => x.id === id);
    if (!item) return interaction.reply({ content: "That reward is no longer available. Ask staff to post the shop again.", ephemeral: true });
    const balance = g.balances[interaction.user.id] || 0;
    if (balance < item.cost) return interaction.reply({ content: "You need " + (item.cost - balance) + " more snowflakes. Your balance is " + balance + ".", ephemeral: true });
    await interaction.deferReply({ ephemeral: true });
    try {
      const role = await interaction.guild.roles.fetch(item.roleId).catch(() => null);
      const botMember = interaction.guild.members.me || await interaction.guild.members.fetchMe();
      if (!role || role.managed || role.position >= botMember.roles.highest.position) return interaction.editReply("That role is unavailable. Please contact a server admin.");
      const member = await interaction.guild.members.fetch(interaction.user.id);
      if (member.roles.cache.has(role.id)) return interaction.editReply("You already have this role; you haven't been charged.");
      await member.roles.add(role, "Frost Snowflake Shop purchase");
      g.balances[interaction.user.id] = balance - item.cost;
      saveData();
      return interaction.editReply("Purchase complete! You received **" + role.name + "** for ❄️ " + item.cost + " snowflakes. Your new balance is **" + g.balances[interaction.user.id] + "**.");
    } catch (error) {
      return interaction.editReply("Purchase failed: " + error.message);
    }
  }
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName === "snowflakes") {
    if (!interaction.guild) return interaction.reply({ content: "Use this command in a server.", ephemeral: true });
    const g = configs.guilds[interaction.guildId] ||= {};
    g.shopRoles ||= []; g.balances ||= {};
    const sub = interaction.options.getSubcommand(), uid = interaction.user.id;
    g.balances[uid] ||= 0;
    if (sub === "balance") return interaction.reply({ content: "❄️ You have **" + g.balances[uid] + " snowflakes**.", ephemeral: true });
    if (sub === "shop") {
      const embed = new EmbedBuilder()
        .setColor(0xF28C28)
        .setTitle("❄️ Frost Snowflake Shop")
        .setDescription(g.shopRoles.length
          ? "Spend your snowflakes on exclusive server roles!\n\n" + g.shopRoles.slice(0, 25).map(x => "**" + x.name + "** — ❄️ " + x.cost + " snowflakes").join("\n")
          : "The shop is currently empty. Staff can add rewards with `/snowflakes addrole`.")
        .setFooter({ text: "Frost • Select a button below to purchase a role" })
        .setTimestamp();
      const rows = [];
      for (let i = 0; i < Math.min(g.shopRoles.length, 25); i += 5) {
        const row = new ActionRowBuilder();
        for (const item of g.shopRoles.slice(i, i + 5)) {
          row.addComponents(new ButtonBuilder()
            .setCustomId("frost_shop_buy:" + item.id)
            .setLabel((item.name + " · " + item.cost + "❄️").slice(0, 80))
            .setStyle(ButtonStyle.Secondary));
        }
        rows.push(row);
      }
      if (g.shopRoles.length > 25) embed.setFooter({ text: "Showing the first 25 rewards • Frost Shop" });
      return interaction.reply({ embeds: [embed], components: rows, ephemeral: false });
    }
    if (["setupshop", "addrole", "remove", "grant"].includes(sub) && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild))
      return interaction.reply({ content: "You need Manage Server to do that.", ephemeral: true });
    if (sub === "grant") {
      const member = interaction.options.getUser("member", true), amount = interaction.options.getInteger("amount", true);
      g.balances[member.id] = (g.balances[member.id] || 0) + amount; saveData();
      return interaction.reply({ content: "Added " + amount + " snowflakes to " + member + ".", ephemeral: true });
    }
    if (sub === "setupshop") {
      const rewards = [
        { name: "Snowflake", cost: 100, colour: 0xB9E5FF },
        { name: "Frostbite", cost: 250, colour: 0xC5D5E8 },
        { name: "Glacier", cost: 500, colour: 0xB8C7FF },
        { name: "Aurora", cost: 850, colour: 0xD9C8FF },
        { name: "Arctic Royalty", cost: 1500, colour: 0xFFE0A3 },
        { name: "Frost Legend", cost: 3000, colour: 0xF5C4D8 }
      ];
      await interaction.deferReply({ ephemeral: true });
      try {
        const botMember = interaction.guild.members.me || await interaction.guild.members.fetchMe();
        if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
          return interaction.editReply("Frost needs the Manage Roles permission before it can create shop roles.");
        }
        let created = 0, alreadyListed = 0;
        for (const reward of rewards) {
          let role = interaction.guild.roles.cache.find(r => r.name === reward.name && !r.managed);
          if (!role) role = await interaction.guild.roles.create({
            name: reward.name, color: reward.colour, reason: "Frost standard Snowflake Shop setup"
          });
          if (role.position >= botMember.roles.highest.position) {
            throw new Error("Move Frost's highest role above the " + reward.name + " role, then run /snowflakes setupshop again.");
          }
          if (g.shopRoles.some(item => item.roleId === role.id)) {
            alreadyListed++;
            continue;
          }
          g.shopRoles.push({ id: "role_" + role.id, roleId: role.id, name: reward.name, cost: reward.cost });
          created++;
        }
        saveData();
        return interaction.editReply("❄️ Frost shop setup complete! Added " + created + " roles to the shop" +
          (alreadyListed ? " (" + alreadyListed + " were already listed)" : "") +
          ". Run /snowflakes shop to post the public shop panel. Seasonal roles such as Christmas Spirit and Gingerbread can be added later with /snowflakes addrole.");
      } catch (error) {
        saveData();
        return interaction.editReply("Shop setup stopped: " + error.message + " You can fix the role hierarchy and run /snowflakes setupshop again.");
      }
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
    const calendarUrl = interaction.options.getString("calendar_url");
    try { new URL(calendarUrl); } catch {
      return interaction.reply({ content: "Please provide a valid calendar URL beginning with https://", ephemeral: true });
    }
    if (!channel.isTextBased() || !channel.send) {
      return interaction.reply({ content: "Choose a text channel I can send messages in.", ephemeral: true });
    }
    configs.guilds[guildId] = { ...(configs.guilds[guildId] || {}), channelId: channel.id, calendarUrl, shopRoles: configs.guilds[guildId]?.shopRoles || [], balances: configs.guilds[guildId]?.balances || {} };
    saveData();
    return interaction.reply({ content: `❄️ Frost is set up! I'll announce doors 1–24 in ${channel} every day at **00:00 GMT** from December 1 to 24.`, ephemeral: true });
  }
  if (sub === "disable") {
    delete configs.guilds[guildId];
    saveData();
    return interaction.reply({ content: "Automatic Advent announcements have been disabled.", ephemeral: true });
  }
  const cfg = configs.guilds[guildId];
  if (sub === "status") {
    if (!cfg) return interaction.reply({ content: "Frost isn't configured yet. Use `/adventannounce setup`.", ephemeral: true });
    return interaction.reply({ content: `**Channel:** <#${cfg.channelId}>\n**Unlock time:** 00:00 GMT (UTC), December 1–24\n**Calendar:** ${cfg.calendarUrl}`, ephemeral: true });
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
