"use strict";

const {
  Client,
  GatewayIntentBits,
  ActivityType,
  SlashCommandBuilder,
  EmbedBuilder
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
        await syncInvoices();
        setInterval(syncInvoices, 15000);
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
    if (!interaction.isChatInputCommand() || interaction.commandName !== "ping") return;
    await interaction.reply({
      content: "🏋️ LA Fitness bot je online! Pong: " + client.ws.ping + " ms",
      ephemeral: true
    });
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
