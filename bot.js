"use strict";

const { Client, GatewayIntentBits, ActivityType, SlashCommandBuilder } = require("discord.js");

const state = { configured: Boolean(process.env.DISCORD_BOT_TOKEN), connected: false, user: null, error: null };
module.exports = state;

if (!state.configured) {
  console.error("[Discord] DISCORD_BOT_TOKEN is not configured; bot will not start.");
} else {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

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
    } catch (error) {
      state.error = "Command registration failed: " + error.message;
      console.error("[Discord] Command registration failed:", error);
    }
  });

  client.on("shardDisconnect", () => { state.connected = false; });
  client.on("shardReconnecting", () => { state.connected = false; });
  client.on("shardReady", () => { state.connected = true; });
  client.on("interactionCreate", async interaction => {
    if (!interaction.isChatInputCommand() || interaction.commandName !== "ping") return;
    await interaction.reply({ content: "🏋️ LA Fitness bot je online! Pong: " + client.ws.ping + " ms", ephemeral: true });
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
