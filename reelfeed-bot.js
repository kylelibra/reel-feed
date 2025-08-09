const { Client, GatewayIntentBits, SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const Parser = require('rss-parser');
const fs = require('fs').promises;
const path = require('path');

// Configuration
const CONFIG_FILE = 'bot-config.json';
const CHECK_INTERVAL = 10 * 60 * 1000; // Check every 10 minutes

class ReelFeedBot {
    constructor() {
        this.client = new Client({ 
            intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages] 
        });
        this.parser = new Parser();
        this.config = {
            guilds: {} // guildId: { users: [], channelId: '', lastChecked: {} }
        };
        
        this.setupEventHandlers();
        this.setupCommands();
    }

    async loadConfig() {
        try {
            const data = await fs.readFile(CONFIG_FILE, 'utf8');
            this.config = JSON.parse(data);
        } catch (error) {
            console.log('No existing config found, starting fresh');
            await this.saveConfig();
        }
    }

    async saveConfig() {
        await fs.writeFile(CONFIG_FILE, JSON.stringify(this.config, null, 2));
    }

    setupEventHandlers() {
        this.client.once('ready', async () => {
            console.log(`${this.client.user.tag} is online!`);
            await this.loadConfig();
            this.startMonitoring();
        });

        this.client.on('interactionCreate', async (interaction) => {
            if (!interaction.isChatInputCommand()) return;
            await this.handleCommand(interaction);
        });
    }

    setupCommands() {
        const commands = [
            new SlashCommandBuilder()
                .setName('reel-add')
                .setDescription('Add a Letterboxd user to follow')
                .addStringOption(option =>
                    option.setName('username')
                        .setDescription('Letterboxd username')
                        .setRequired(true))
                .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

            new SlashCommandBuilder()
                .setName('reel-remove')
                .setDescription('Remove a Letterboxd user from following')
                .addStringOption(option =>
                    option.setName('username')
                        .setDescription('Letterboxd username to remove')
                        .setRequired(true))
                .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

            new SlashCommandBuilder()
                .setName('reel-list')
                .setDescription('List all followed Letterboxd users')
                .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

            new SlashCommandBuilder()
                .setName('reel-channel')
                .setDescription('Set the channel for Letterboxd updates')
                .addChannelOption(option =>
                    option.setName('channel')
                        .setDescription('Channel to post updates')
                        .setRequired(true))
                .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

            new SlashCommandBuilder()
                .setName('reel-test')
                .setDescription('Test feed for a specific user')
                .addStringOption(option =>
                    option.setName('username')
                        .setDescription('Letterboxd username to test')
                        .setRequired(true))
                .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        ];

        this.client.on('ready', async () => {
            for (const command of commands) {
                await this.client.application.commands.create(command);
            }
            console.log('Commands registered!');
        });
    }

    async handleCommand(interaction) {
        const guildId = interaction.guild.id;
        
        // Initialize guild config if it doesn't exist
        if (!this.config.guilds[guildId]) {
            this.config.guilds[guildId] = {
                users: [],
                channelId: '',
                lastChecked: {}
            };
        }

        const guildConfig = this.config.guilds[guildId];

        switch (interaction.commandName) {
            case 'reel-add':
                await this.addUser(interaction, guildConfig);
                break;
            case 'reel-remove':
                await this.removeUser(interaction, guildConfig);
                break;
            case 'reel-list':
                await this.listUsers(interaction, guildConfig);
                break;
            case 'reel-channel':
                await this.setChannel(interaction, guildConfig);
                break;
            case 'reel-test':
                await this.testUser(interaction);
                break;
        }

        await this.saveConfig();
    }

    async addUser(interaction, guildConfig) {
        const username = interaction.options.getString('username').toLowerCase();
        
        if (guildConfig.users.includes(username)) {
            return interaction.reply({ content: `User ${username} is already being followed!`, ephemeral: true });
        }

        // Test if the RSS feed exists
        try {
            const feed = await this.parser.parseURL(`https://letterboxd.com/${username}/rss/`);
            guildConfig.users.push(username);
            guildConfig.lastChecked[username] = new Date().toISOString();
            
            await interaction.reply({ 
                content: `✅ Successfully added ${username} to the follow list! Latest entry: "${feed.items[0]?.title || 'No entries found'}"`,
                ephemeral: true 
            });
        } catch (error) {
            await interaction.reply({ 
                content: `❌ Could not find RSS feed for user "${username}". Please check the username is correct.`,
                ephemeral: true 
            });
        }
    }

    async removeUser(interaction, guildConfig) {
        const username = interaction.options.getString('username').toLowerCase();
        const index = guildConfig.users.indexOf(username);
        
        if (index === -1) {
            return interaction.reply({ content: `User ${username} is not being followed!`, ephemeral: true });
        }

        guildConfig.users.splice(index, 1);
        delete guildConfig.lastChecked[username];
        
        await interaction.reply({ content: `✅ Removed ${username} from the follow list!`, ephemeral: true });
    }

    async listUsers(interaction, guildConfig) {
        if (guildConfig.users.length === 0) {
            return interaction.reply({ content: 'No users are currently being followed!', ephemeral: true });
        }

        const userList = guildConfig.users.map(user => `• ${user}`).join('\n');
        const channelInfo = guildConfig.channelId ? `<#${guildConfig.channelId}>` : 'Not set';
        
        const embed = new EmbedBuilder()
            .setTitle('🎬 ReelFeed - Followed Letterboxd Users')
            .setDescription(userList)
            .addFields({ name: 'Updates Channel', value: channelInfo })
            .setColor('#00d15b')
            .setTimestamp();

        await interaction.reply({ embeds: [embed], ephemeral: true });
    }

    async setChannel(interaction, guildConfig) {
        const channel = interaction.options.getChannel('channel');
        guildConfig.channelId = channel.id;
        
        await interaction.reply({ 
            content: `✅ ReelFeed will now post Letterboxd updates to ${channel}!`,
            ephemeral: true 
        });
    }

    async testUser(interaction, username = null) {
        const user = username || interaction.options.getString('username').toLowerCase();
        
        try {
            const feed = await this.parser.parseURL(`https://letterboxd.com/${user}/rss/`);
            
            if (feed.items.length === 0) {
                return interaction.reply({ content: `No diary entries found for ${user}`, ephemeral: true });
            }

            const latest = feed.items[0];
            const embed = this.createLetterboxdEmbed(latest, user);
            
            await interaction.reply({ 
                content: `Latest entry from ${user}:`,
                embeds: [embed], 
                ephemeral: true 
            });
        } catch (error) {
            await interaction.reply({ 
                content: `❌ Could not fetch feed for ${user}: ${error.message}`,
                ephemeral: true 
            });
        }
    }

    createLetterboxdEmbed(item, username) {
        const embed = new EmbedBuilder()
            .setTitle(item.title)
            .setURL(item.link)
            .setAuthor({ 
                name: `${username} on Letterboxd`,
                url: `https://letterboxd.com/${username}/`,
                iconURL: 'https://letterboxd.com/static/img/letterboxd-logo-v-sm.png'
            })
            .setColor('#00d15b')
            .setTimestamp(new Date(item.pubDate));

        // Extract rating from description if available
        const description = item.contentSnippet || item.content || '';
        const ratingMatch = description.match(/★+/);
        if (ratingMatch) {
            embed.addFields({ name: 'Rating', value: ratingMatch[0], inline: true });
        }

        // Clean up description
        let cleanDescription = description
            .replace(/<[^>]*>/g, '') // Remove HTML tags
            .replace(/★+/g, '') // Remove stars (shown in rating field)
            .trim();

        if (cleanDescription.length > 300) {
            cleanDescription = cleanDescription.substring(0, 300) + '...';
        }

        if (cleanDescription) {
            embed.setDescription(cleanDescription);
        }

        return embed;
    }

    startMonitoring() {
        console.log('ReelFeed monitoring started - watching for new Letterboxd activity...');
        
        setInterval(async () => {
            await this.checkAllFeeds();
        }, CHECK_INTERVAL);

        // Initial check
        setTimeout(() => this.checkAllFeeds(), 5000);
    }

    async checkAllFeeds() {
        for (const [guildId, guildConfig] of Object.entries(this.config.guilds)) {
            if (!guildConfig.channelId || guildConfig.users.length === 0) continue;

            const channel = this.client.channels.cache.get(guildConfig.channelId);
            if (!channel) continue;

            for (const username of guildConfig.users) {
                try {
                    await this.checkUserFeed(username, guildConfig, channel);
                } catch (error) {
                    console.error(`Error checking feed for ${username}:`, error.message);
                }
            }
        }

        await this.saveConfig();
    }

    async checkUserFeed(username, guildConfig, channel) {
        const feed = await this.parser.parseURL(`https://letterboxd.com/${username}/rss/`);
        const lastChecked = new Date(guildConfig.lastChecked[username] || 0);
        
        const newEntries = feed.items.filter(item => 
            new Date(item.pubDate) > lastChecked
        ).reverse(); // Show oldest new entries first

        for (const entry of newEntries) {
            const embed = this.createLetterboxdEmbed(entry, username);
            await channel.send({ embeds: [embed] });
        }

        if (newEntries.length > 0) {
            guildConfig.lastChecked[username] = new Date().toISOString();
            console.log(`Posted ${newEntries.length} new entries for ${username}`);
        }
    }

    async start(token) {
        try {
            await this.client.login(token);
        } catch (error) {
            console.error('Failed to start bot:', error);
        }
    }
}

// Usage
const bot = new ReelFeedBot();

// Replace with your bot token
const BOT_TOKEN = 'YOUR_BOT_TOKEN_HERE';

bot.start(BOT_TOKEN);

module.exports = ReelFeedBot;
