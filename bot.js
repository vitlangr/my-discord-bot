import {
    Client,
    GatewayIntentBits,
    Partials,
    REST,
    Routes,
    SlashCommandBuilder,
    EmbedBuilder,
    ButtonBuilder,
    ActionRowBuilder,
    ButtonStyle,
    InteractionType,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
  } from "discord.js";
  import "dotenv/config";
  
  const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
  const CLIENT_ID = process.env.CLIENT_ID;
  const GUILD_ID = process.env.GUILD_ID;
  
  // ---- Slash commandy ----
  const commands = [
    new SlashCommandBuilder().setName("ahoj").setDescription("Pozdrav uživatele"),
    new SlashCommandBuilder().setName("zobraziteventy").setDescription("Zobrazí všechny nadcházející eventy"),
    new SlashCommandBuilder().setName("vytvoritevent").setDescription("Vytvoří nový event přes DM"),
  ].map(cmd => cmd.toJSON());
  
  async function registerCommands() {
    const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
    console.log("✅ Slash commandy registrovány");
  }
  
  // ---- Client ----
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages,
    ],
    partials: [Partials.Channel],
  });
  
  client.once("ready", async () => {
    console.log(`✅ Přihlášen jako ${client.user.tag}`);
    await registerCommands();
  });
  
  // ---- Data struktury ----
  const eventParticipants = new Map(); // messageId -> { accepted, declined, maybe, reserve }
  const reminders = new Map();         // userId -> { reminder: true/false }
  
  const yesWords = ["ano", "jo", "yes", "ok", "jasně", "yup", "yeah", "sure", "okay"];
  const noWords = ["ne", "no", "nechci", "nope", "nikdy", "ani náhodou"];
  
  // ---- DM listener pro připomínky ----
  client.on("messageCreate", async (message) => {
    if (message.author.bot) return;
    if (message.channel.type !== 1) return; // 1 = DM
  
    const content = message.content.toLowerCase().trim();
    if (yesWords.some(w => content.includes(w))) {
      reminders.set(message.author.id, { reminder: true });
      await message.reply("✅ Super, připomínku ti pošlu před začátkem eventu!");
    } else if (noWords.some(w => content.includes(w))) {
      reminders.set(message.author.id, { reminder: false });
      await message.reply("❌ Ok, připomínku ti posílat nebudu.");
    }
  });
  
  // ---- Slash commandy ----
  client.on("interactionCreate", async interaction => {
    if (!interaction.isChatInputCommand()) return;
  
    // Pozdrav
    if (interaction.commandName === "ahoj") {
      await interaction.reply({ content: "Běž do prdele ty šašku✌️", ephemeral: true });
    }
  
    // Zobrazení nadcházejících eventů
    if (interaction.commandName === "zobraziteventy") {
      const events = await interaction.guild.scheduledEvents.fetch();
      if (events.size === 0) {
        await interaction.reply("Žádné nadcházející eventy.");
      } else {
        const embed = new EmbedBuilder()
          .setTitle("📅 Nadcházející eventy")
          .setColor("Blue");
        events.forEach(ev => {
          embed.addFields({ name: ev.name, value: `<t:${Math.floor(ev.scheduledStartTimestamp / 1000)}:F>` });
        });
        await interaction.reply({ embeds: [embed] });
      }
    }
  
    // Vytvoření eventu (modal)
    if (interaction.commandName === "vytvoritevent") {
      const modal = new ModalBuilder()
        .setCustomId("create_event_modal")
        .setTitle("Vytvoření eventu");
  
      const nameInput = new TextInputBuilder()
        .setCustomId("event_name")
        .setLabel("Název eventu")
        .setStyle(TextInputStyle.Short)
        .setRequired(true);
  
      const descInput = new TextInputBuilder()
        .setCustomId("event_desc")
        .setLabel("Popis eventu")
        .setStyle(TextInputStyle.Paragraph);
  
      const timeInput = new TextInputBuilder()
        .setCustomId("event_time")
        .setLabel("Čas začátku (např. 2025-08-22 18:00)")
        .setStyle(TextInputStyle.Short)
        .setRequired(true);
  
      modal.addComponents(
        new ActionRowBuilder().addComponents(nameInput),
        new ActionRowBuilder().addComponents(descInput),
        new ActionRowBuilder().addComponents(timeInput)
      );
  
      await interaction.showModal(modal);
    }
  });
  
  // ---- Modal submit ----
  client.on("interactionCreate", async interaction => {
    if (interaction.type !== InteractionType.ModalSubmit) return;
    if (interaction.customId !== "create_event_modal") return;
  
    const name = interaction.fields.getTextInputValue("event_name");
    const desc = interaction.fields.getTextInputValue("event_desc");
    const time = interaction.fields.getTextInputValue("event_time");
  
    const timestamp = Math.floor(new Date(time).getTime() / 1000);
  
    const embed = new EmbedBuilder()
      .setTitle(`📅 ${name}`)
      .setDescription(desc || "Bez popisu")
      .addFields(
        { name: "⏰ Začátek", value: `<t:${timestamp}:F>` },
        { name: "✅ Přijal", value: " ", inline: true },
        { name: "❌ Zamítl", value: " ", inline: true },
        { name: "❓ Možná", value: " ", inline: true },
        { name: "➕ Rezerva", value: " ", inline: true }
      )
      .setColor("Blue")
      .setFooter({ text: `Vytvořil: ${interaction.user.tag}` });
  
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("join_event").setLabel("✅ Přidat se").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId("maybe_event").setLabel("❔ Možná").setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId("decline_event").setLabel("❌ Ne").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId("reserve_event").setLabel("➕ Rezerva").setStyle(ButtonStyle.Primary)
    );
  
    await interaction.reply({ content: "Event vytvořen!", ephemeral: true });
    const channel = await interaction.channel.fetch();
    const msg = await channel.send({ embeds: [embed], components: [row] });
  
    eventParticipants.set(msg.id, { accepted: [], declined: [], maybe: [], reserve: [] });
  
    // DM s připomínkou tvůrci
    try {
      await interaction.user.send("📌 Chceš připomínku před začátkem tohoto eventu? (napiš 'ano' nebo 'ne')");
    } catch {}
  });
  
  // ---- Button interactions ----
  client.on("interactionCreate", async interaction => {
    if (!interaction.isButton()) return;
  
    const user = interaction.user;
    const messageId = interaction.message.id;
    const participants = eventParticipants.get(messageId);
    if (!participants) return;
  
    ["accepted", "declined", "maybe", "reserve"].forEach(cat => {
      const idx = participants[cat].indexOf(user.id);
      if (idx !== -1) participants[cat].splice(idx, 1);
    });
  
    switch(interaction.customId) {
      case "join_event":
        participants.accepted.push(user.id);
        await user.send("✅ Přihlásil ses na event! Chceš připomínku před začátkem? (napiš 'ano' nebo 'ne')");
        break;
      case "maybe_event":
        participants.maybe.push(user.id);
        await user.send("❔ Označil ses jako možná. Chceš připomínku? (napiš 'ano' nebo 'ne')");
        break;
      case "decline_event":
        participants.declined.push(user.id);
        break;
      case "reserve_event":
        participants.reserve.push(user.id);
        break;
    }
  
    // Aktualizace embedu
    const embed = EmbedBuilder.from(interaction.message.embeds[0]);
    embed.spliceFields(1, 4,
      { name: "✅ Přijal", value: participants.accepted.map(id => `<@${id}>`).join("\n") || " ", inline: true },
      { name: "❌ Zamítl", value: participants.declined.map(id => `<@${id}>`).join("\n") || " ", inline: true },
      { name: "❓ Možná", value: participants.maybe.map(id => `<@${id}>`).join("\n") || " ", inline: true },
      { name: "➕ Rezerva", value: participants.reserve.map(id => `<@${id}>`).join("\n") || " ", inline: true }
    );
  
    await interaction.update({ embeds: [embed], components: interaction.message.components });
  });
  
  // ---- Přihlášení ----
  client.login(DISCORD_TOKEN);
  