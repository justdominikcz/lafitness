"use strict";

const {
  Client,
  GatewayIntentBits,
  ActivityType,
  ChannelType,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} = require("discord.js");
const { Pool } = require("pg");
const crypto = require("crypto");

const state = {
  configured: Boolean(process.env.DISCORD_BOT_TOKEN),
  connected: false,
  user: null,
  error: null
};
module.exports = state;

if (!state.configured) {
  console.error("[Discord] DISCORD_BOT_TOKEN is not configured; bot will not start.");
} else {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const channelId = "1582461306609471595";
  const databaseConfigured = Boolean(process.env.DATABASE_URL);
  const pool = databaseConfigured
    ? new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: process.env.DATABASE_URL.includes("render.com")
          ? { rejectUnauthorized: false }
          : undefined
      })
    : null;

  let invoiceSyncRunning = false;

  const membershipChannels = {
    expired: "1582817776542810192",
    active: "1582817871132626966",
    deactivated: "1582817950254112860"
  };
  let membershipSyncRunning = false;

  async function syncMembershipCards() {
    if (!pool || !client.isReady() || membershipSyncRunning) return;
    membershipSyncRunning = true;

    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS discord_membership_card_posts (
          user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          membership_id BIGINT REFERENCES memberships(id) ON DELETE SET NULL,
          status TEXT NOT NULL CHECK (status IN ('active', 'expired', 'deactivated')),
          channel_id TEXT NOT NULL,
          message_id TEXT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      const members = await pool.query(`
        SELECT
          u.id AS user_id,
          u.full_name,
          u.card_number,
          u.is_active,
          m.id AS membership_id,
          m.plan_name,
          m.starts_on,
          m.ends_on,
          m.status AS membership_status,
          CASE
            WHEN u.is_active = FALSE THEN 'deactivated'
            WHEN m.id IS NULL THEN NULL
            WHEN m.status = 'expired' OR m.ends_on < CURRENT_DATE THEN 'expired'
            WHEN m.status IN ('inactive', 'cancelled') THEN NULL
            WHEN m.status = 'active' AND m.starts_on <= CURRENT_DATE AND m.ends_on >= CURRENT_DATE THEN 'active'
            ELSE NULL
          END AS card_status
        FROM users u
        LEFT JOIN LATERAL (
          SELECT *
          FROM memberships
          WHERE user_id = u.id
          ORDER BY created_at DESC, id DESC
          LIMIT 1
        ) m ON TRUE
        WHERE u.role = 'member'
          AND (m.id IS NOT NULL OR u.is_active = FALSE)
        ORDER BY u.full_name ASC
      `);

      const knownUsers = new Set(members.rows.map(member => String(member.user_id)));
      const previous = await pool.query("SELECT user_id, status, channel_id, message_id FROM discord_membership_card_posts");

      for (const oldPost of previous.rows) {
        if (knownUsers.has(String(oldPost.user_id))) continue;
        try {
          const oldChannel = await client.channels.fetch(oldPost.channel_id);
          if (oldChannel && oldChannel.isTextBased()) {
            const oldMessage = await oldChannel.messages.fetch(oldPost.message_id).catch(error => {
              if (error.code !== 10008) throw error;
              return null;
            });
            if (oldMessage) await oldMessage.delete().catch(error => { if (error.code !== 10008) throw error; });
          }
        } catch (error) {
          console.error("[Discord] Could not remove stale membership card post:", error.message);
        }
        await pool.query("DELETE FROM discord_membership_card_posts WHERE user_id = $1", [oldPost.user_id]);
      }

      for (const member of members.rows) {
        const desiredStatus = member.card_status;
        const oldResult = await pool.query(
          "SELECT status, channel_id, message_id FROM discord_membership_card_posts WHERE user_id = $1",
          [member.user_id]
        );
        const oldPost = oldResult.rows[0] || null;

        if (!desiredStatus) {
          if (oldPost) {
            const oldChannel = await client.channels.fetch(oldPost.channel_id);
            const oldMessage = await oldChannel.messages.fetch(oldPost.message_id).catch(error => {
              if (error.code !== 10008) throw error;
              return null;
            });
            if (oldMessage) await oldMessage.delete().catch(error => { if (error.code !== 10008) throw error; });
            await pool.query("DELETE FROM discord_membership_card_posts WHERE user_id = $1", [member.user_id]);
          }
          continue;
        }

        const targetChannelId = membershipChannels[desiredStatus];
        if (oldPost && oldPost.status === desiredStatus && oldPost.channel_id === targetChannelId) continue;

        if (oldPost) {
          const oldChannel = await client.channels.fetch(oldPost.channel_id);
          const oldMessage = await oldChannel.messages.fetch(oldPost.message_id).catch(error => {
            if (error.code !== 10008) throw error;
            return null;
          });
          if (oldMessage) await oldMessage.delete().catch(error => { if (error.code !== 10008) throw error; });
        }

        const targetChannel = await client.channels.fetch(targetChannelId);
        if (!targetChannel || !targetChannel.isTextBased() || typeof targetChannel.send !== "function") {
          throw new Error("Kanál pro stav permice nebyl nalezen nebo do něj bot nemůže psát: " + targetChannelId);
        }

        const statusLabels = {
          active: { title: "LA Fitness | Aktivní permice", color: 0x2ECC71, description: "Členská karta s platným členstvím." },
          expired: { title: "LA Fitness | Propadlá permice", color: 0xE74C3C, description: "Platnost členství vypršela." },
          deactivated: { title: "LA Fitness | Deaktivovaná karta", color: 0x7F8C8D, description: "Členská karta nebo účet byly deaktivovány." }
        };
        const statusInfo = statusLabels[desiredStatus];
        const fields = [
          { name: "Člen", value: String(member.full_name || "Neznámý člen").slice(0, 256), inline: true },
          { name: "Číslo karty", value: "`" + String(member.card_number || "—") + "`", inline: true }
        ];
        if (member.plan_name) fields.push({ name: "Typ permice", value: String(member.plan_name).slice(0, 256), inline: true });
        if (member.starts_on) fields.push({ name: "Platnost od", value: new Date(member.starts_on).toLocaleDateString("cs-CZ", { timeZone: "UTC" }), inline: true });
        if (member.ends_on) fields.push({ name: "Platnost do", value: new Date(member.ends_on).toLocaleDateString("cs-CZ", { timeZone: "UTC" }), inline: true });

        const embed = new EmbedBuilder()
          .setColor(statusInfo.color)
          .setTitle(statusInfo.title)
          .setDescription(statusInfo.description)
          .addFields(fields)
          .setFooter({ text: "LA Fitness • Evidence členských karet" });

        const message = await targetChannel.send({ embeds: [embed] });
        await pool.query(`
          INSERT INTO discord_membership_card_posts(user_id, membership_id, status, channel_id, message_id, updated_at)
          VALUES ($1, $2, $3, $4, $5, NOW())
          ON CONFLICT (user_id)
          DO UPDATE SET membership_id = EXCLUDED.membership_id,
                        status = EXCLUDED.status,
                        channel_id = EXCLUDED.channel_id,
                        message_id = EXCLUDED.message_id,
                        updated_at = NOW()
        `, [member.user_id, member.membership_id, desiredStatus, targetChannelId, message.id]);

        console.log("[Discord] Membership card for user " + member.user_id + " synced as " + desiredStatus + ".");
      }
    } catch (error) {
      state.error = "Membership sync failed: " + error.message;
      console.error("[Discord] Membership sync failed:", error);
    } finally {
      membershipSyncRunning = false;
    }
  }


  function createTransactionNumber(createdAt) {
    const date = new Date(createdAt);
    const monthYear = String(date.getUTCMonth() + 1).padStart(2, "0") +
      String(date.getUTCFullYear()).slice(-2);
    return String(crypto.randomInt(100000000, 1000000000)) + "/" + monthYear;
  }

  async function syncInvoices() {
    if (!pool || !client.isReady() || invoiceSyncRunning) return;
    invoiceSyncRunning = true;

    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS discord_invoice_posts (
          transaction_id BIGINT PRIMARY KEY REFERENCES cashier_transactions(id) ON DELETE CASCADE,
          transaction_number TEXT NOT NULL UNIQUE,
          discord_message_id TEXT,
          posted_at TIMESTAMPTZ
        )
      `);

      const channel = await client.channels.fetch(channelId);
      if (!channel || !channel.isTextBased() || typeof channel.send !== "function") {
        throw new Error("Cílový Discord kanál nebyl nalezen nebo do něj bot nemůže psát.");
      }

      const result = await pool.query(`
        SELECT
          ct.id,
          ct.member_name,
          ct.description,
          ct.amount::numeric(12,2) AS amount,
          ct.created_at,
          COALESCE(staff.full_name, 'Neznámý zaměstnanec') AS created_by
        FROM cashier_transactions ct
        LEFT JOIN users staff ON staff.id = ct.staff_id
        WHERE ct.payment_method = 'invoice'
          AND NOT EXISTS (
            SELECT 1
            FROM discord_invoice_posts posted
            WHERE posted.transaction_id = ct.id
              AND posted.discord_message_id IS NOT NULL
          )
        ORDER BY ct.created_at ASC, ct.id ASC
        LIMIT 25
      `);

      for (const invoice of result.rows) {
        const transactionNumber = createTransactionNumber(invoice.created_at);
        await pool.query(`
          INSERT INTO discord_invoice_posts(transaction_id, transaction_number, discord_message_id, posted_at)
          VALUES ($1, $2, NULL, NULL)
          ON CONFLICT (transaction_id)
          DO UPDATE SET transaction_number = EXCLUDED.transaction_number,
                        discord_message_id = NULL,
                        posted_at = NULL
        `, [invoice.id, transactionNumber]);

        const amount = new Intl.NumberFormat("en-US", {
          style: "currency",
          currency: "USD"
        }).format(Number(invoice.amount));

        const embed = new EmbedBuilder()
          .setColor(0xD4AF37)
          .setTitle("LA Fitness | Vystavená faktura")
          .setDescription("Nová faktura byla zaevidována v pokladním systému.")
          .addFields(
            { name: "Číslo transakce", value: "`" + transactionNumber + "`", inline: false },
            { name: "Vystavil", value: String(invoice.created_by).slice(0, 256), inline: true },
            { name: "Částka", value: "**" + amount + "**", inline: true },
            { name: "Popis", value: String(invoice.description || "—").slice(0, 1024), inline: false },
            { name: "Zákazník", value: String(invoice.member_name || "Nezařazený prodej").slice(0, 256), inline: true }
          )
          .setFooter({ text: "LA Fitness • Pokladní systém" })
          .setTimestamp(new Date(invoice.created_at));

        try {
          const message = await channel.send({ embeds: [embed] });
          await pool.query(
            "UPDATE discord_invoice_posts SET discord_message_id = $1, posted_at = NOW() WHERE transaction_id = $2",
            [message.id, invoice.id]
          );
          console.log("[Discord] Invoice " + invoice.id + " posted as " + transactionNumber + ".");
        } catch (error) {
          await pool.query("DELETE FROM discord_invoice_posts WHERE transaction_id = $1 AND discord_message_id IS NULL", [invoice.id]);
          throw error;
        }
      }
    } catch (error) {
      state.error = "Invoice sync failed: " + error.message;
      console.error("[Discord] Invoice sync failed:", error);
    } finally {
      invoiceSyncRunning = false;
    }
  }

  state.createCareerApplication = async ({ discordUserId, fields }) => {
    if (!client.isReady()) throw new Error("Discord bot není momentálně online.");
    const channel = await client.channels.fetch("1582463805374464051");
    if (!channel || !channel.isTextBased() || typeof channel.threads?.create !== "function") throw new Error("Cílový kanál pro žádosti nebyl nalezen nebo nepodporuje vlákna.");
    const safeName = String(fields.name || "Nový uchazeč").replace(/[\\r\n]/g, " ").slice(0, 70);
    const thread = await channel.threads.create({ name: "Žádost – " + safeName, type: ChannelType.PrivateThread, invitable: false, autoArchiveDuration: 1440, reason: "Nová kariérní žádost LA Fitness" });
    try {
      await thread.members.add(discordUserId);
      const clip = (value, max = 1024) => String(value || "—").slice(0, max);
      const embed = new EmbedBuilder().setColor(0x1749AD).setTitle("LA Fitness | Nová žádost o práci").setDescription("Byla odeslána žádost o pracovní pozici.").addFields(
        { name: "Jméno a příjmení", value: clip(fields.name, 256) },
        { name: "Telefon", value: clip(fields.phone, 256), inline: true },
        { name: "E-mail", value: clip(fields.email, 256), inline: true },
        { name: "Motivační zpráva / Něco o sobě", value: clip(fields.message) },
        { name: "Vaše předchozí zkušenosti", value: clip(fields.experience) },
        { name: "Proč bychom měli vybrat právě vás?", value: clip(fields.whyYou) }
      ).setFooter({ text: "LA Fitness • Kariérní žádosti" }).setTimestamp();
      const interviewButton = new ButtonBuilder()
        .setCustomId("career_interview:" + discordUserId + ":" + thread.id + ":" + clip(fields.name, 40))
        .setLabel("Pozvat na pohovor")
        .setStyle(ButtonStyle.Primary);
      const actions = new ActionRowBuilder().addComponents(interviewButton);
      await thread.send({ content: "<@" + discordUserId + "> <@&1582461304264724545>", embeds: [embed], components: [actions], allowedMentions: { users: [discordUserId], roles: ["1582461304264724545"] } });
      return { threadId: thread.id };
    } catch (error) {
      await thread.delete().catch(() => {});
      throw error;
    }
  };

  client.once("ready", async () => {
    state.connected = true;
    state.user = client.user.tag;
    state.error = null;
    client.user.setPresence({
      activities: [{ name: "LA Fitness", type: ActivityType.Watching }],
      status: "online"
    });

    try {
      await client.application.commands.set([
        new SlashCommandBuilder()
          .setName("ping")
          .setDescription("Ověří dostupnost LA Fitness Discord bota.")
          .toJSON()
      ]);
      console.log("[Discord] Logged in as " + client.user.tag + "; /ping command registered.");

      if (!pool) {
        console.error("[Discord] DATABASE_URL is not configured; invoice sync is disabled.");
      } else {
        await Promise.all([syncInvoices(), syncMembershipCards()]);
        setInterval(syncInvoices, 15000);
        setInterval(syncMembershipCards, 15000);
      }
    } catch (error) {
      state.error = "Startup failed: " + error.message;
      console.error("[Discord] Startup failed:", error);
    }
  });

  client.on("shardDisconnect", () => { state.connected = false; });
  client.on("shardReconnecting", () => { state.connected = false; });
  client.on("shardReady", () => { state.connected = true; });
  client.on("interactionCreate", async interaction => {
    try {
      if (interaction.isChatInputCommand() && interaction.commandName === "ping") {
        await interaction.reply({
          content: "🏋️ LA Fitness bot je online! Pong: " + client.ws.ping + " ms",
          ephemeral: true
        });
        return;
      }

      if (interaction.isButton() && interaction.customId.startsWith("career_interview:")) {
        const parts = interaction.customId.split(":");
        const applicantId = parts[1];
        const threadId = parts[2];
        const applicantName = parts.slice(3).join(":") || "uchazeči";
        const modal = new ModalBuilder()
          .setCustomId("career_interview_modal:" + applicantId + ":" + threadId + ":" + applicantName)
          .setTitle("Pozvat na pohovor");
        const dateTime = new TextInputBuilder()
          .setCustomId("interview_datetime")
          .setLabel("Datum a čas pohovoru")
          .setPlaceholder("Např. 22.12.2026 / pondělí v 14:30 hod.")
          .setStyle(TextInputStyle.Short)
          .setRequired(true);
        modal.addComponents(
          new ActionRowBuilder().addComponents(dateTime)
        );
        await interaction.showModal(modal);
        return;
      }

      if (interaction.isModalSubmit() && interaction.customId.startsWith("career_interview_modal:")) {
        const parts = interaction.customId.split(":");
        const applicantId = parts[1];
        const threadId = parts[2];
        const applicantName = parts.slice(3).join(":") || "uchazeči";
        const rawDateTime = interaction.fields.getTextInputValue("interview_datetime").trim();
        const dateMatch = rawDateTime.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/);
        let dateTime = rawDateTime;
        if (dateMatch) {
          const day = Number(dateMatch[1]);
          const month = Number(dateMatch[2]);
          const year = Number(dateMatch[3]);
          const date = new Date(year, month - 1, day);
          if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day) {
            const weekday = new Intl.DateTimeFormat("cs-CZ", { weekday: "long" }).format(date);
            const timePart = rawDateTime.slice(dateMatch.index + dateMatch[0].length).replace(/^\s*\/\s*(pondělí|úterý|středa|čtvrtek|pátek|sobota|neděle)\s*/i, " ").trim();
            dateTime = weekday + " " + dateMatch[0] + (timePart ? " " + timePart : "");
          }
        }
        const inviterMember = interaction.guild
          ? await interaction.guild.members.fetch(interaction.user.id)
          : null;
        const inviter = inviterMember?.displayName || interaction.user.globalName || interaction.user.username;
        const inviterRole = inviterMember
          ? inviterMember.roles.cache
              .filter(role => role.id !== interaction.guild.id && !role.managed)
              .sort((a, b) => b.position - a.position)
              .first()?.name || "Tým LA Fitness"
          : "Tým LA Fitness";
        const message =
          "**RE: Dobrý den, " + applicantName + ",** <@" + applicantId + ">\n\n" +
          "především bychom Vám chtěli poděkovat za Váš zájem pracovat v LA Fitness. " +
          "Velice rádi bychom reagovali na Vaši žádost a pozvali Vás na osobní pohovor " +
          "**" + dateTime + "** v našem fitness centru.\n\n" +
          "V případě, že by Vám termín nevyhovoval, kontaktujte nás prosím s předstihem " +
          "a společně najdeme volný termín, který bude vyhovovat oběma stranám. " +
          "Ještě jednou děkujeme za Váš zájem a budeme se těšit brzy na viděnou na pohovoru.\n\n" +
          "S pozdravem,\n" +
          "**" + inviter + "**\n" +
          "*" + inviterRole + "*\n" +
          "LA Fitness Los Santos";
        const interviewThread = await client.channels.fetch(threadId);
        if (!interviewThread || !interviewThread.isThread()) throw new Error("Vlákno s žádostí nebylo nalezeno.");
        const logoResponse = await fetch("https://lafitness.onrender.com/assets/la-fitness-logo.svg");
        if (!logoResponse.ok) throw new Error("Logo LA Fitness se nepodařilo načíst.");
        const logoSvg = (await logoResponse.text()).replace(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 682">',
          '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="107" viewBox="0 0 2048 682">'
        );
        await interviewThread.send({
          content: message,
          files: [{ attachment: Buffer.from(logoSvg, "utf8"), name: "la-fitness-logo.svg" }],
          allowedMentions: { users: [applicantId] }
        });
        await interaction.reply({ content: "Pozvánka na pohovor byla odeslána do vlákna žádosti.", ephemeral: true });
        return;
      }
    } catch (error) {
      console.error("[Discord] Career interview interaction failed:", error);
      if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
        await interaction.reply({ content: "Akci se nepodařilo dokončit. Zkontroluj, zda má bot potřebná oprávnění a zda má uchazeč povolené soukromé zprávy.", ephemeral: true }).catch(() => {});
      }
    }
  });
  client.on("error", error => {
    state.error = error.message;
    console.error("[Discord] Client error:", error);
  });

  client.login(process.env.DISCORD_BOT_TOKEN).catch(error => {
    state.connected = false;
    state.error = error.message;
    console.error("[Discord] Login failed:", error);
  });
}
