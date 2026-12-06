'use strict';

/**
 * Silva MD plugin
 *
 * Private commands:
 * .mygroups
 * .groupjid group name
 * .hidetogroup group name | message
 * .hidetogroup 120363xxxx@g.us | message
 *
 * This sends ONE hidden-tag message to a selected group from private chat.
 */

const { filterAndRecordMentions, blockLid } = require('../lib/mentionsManagerDB');

async function getAllGroups(sock) {
    const groups = await sock.groupFetchAllParticipating();
    return Object.values(groups || {});
}

function cleanText(str) {
    return (str || '').toString().trim();
}

function normalize(str) {
    return cleanText(str).toLowerCase();
}

function getCommandId(message) {
    return message?.key?.id || null;
}

function isDuplicateCommand(message, label = 'hidetogroup') {
    global.__hidetogroupProcessed = global.__hidetogroupProcessed || new Set();

    const commandId = getCommandId(message);
    if (!commandId) return false;

    if (global.__hidetogroupProcessed.has(commandId)) {
        console.log(`[${label}] duplicate command ignored:`, commandId);
        return true;
    }

    global.__hidetogroupProcessed.add(commandId);

    setTimeout(() => {
        global.__hidetogroupProcessed.delete(commandId);
    }, 60 * 1000);

    return false;
}

function isDuplicateSend(targetGroupId, text, label = 'hidetogroup') {
    global.__hidetogroupRecentSends = global.__hidetogroupRecentSends || new Set();

    const key = `${targetGroupId}::${text}`.slice(0, 1000);

    if (global.__hidetogroupRecentSends.has(key)) {
        console.log(`[${label}] duplicate send blocked:`, key);
        return true;
    }

    global.__hidetogroupRecentSends.add(key);

    setTimeout(() => {
        global.__hidetogroupRecentSends.delete(key);
    }, 20 * 1000);

    return false;
}

module.exports = [
    {
        commands: ['getlid'],
        description: 'Get WhatsApp LID from phone number',
        permission: 'owner',
        group: false,
        private: true,

        run: async (sock, message, args, ctx) => {
            try {
                if (isDuplicateCommand(message, 'getlid')) return;

                const phone = (args[0] || '').replace(/\D/g, '');

                if (!phone) {
                    return ctx.reply('Usage:\n.getlid 972552883829');
                }

                const jid = `${phone}@s.whatsapp.net`;

                const [result] = await sock.onWhatsApp(jid);

                if (!result?.exists) {
                    return ctx.reply(`The number is not registered on WhatsApp:\n${phone}`);
                }

                const lid = await sock.signalRepository.lidMapping.getLIDForPN(jid);

                if (!lid) {
                    return ctx.reply(
                        `The number exists on WhatsApp, but no LID was found:\n${phone}`
                    );
                }

                console.log('[getlid]', {
                    phone,
                    jid,
                    lid
                });

                return ctx.reply(
                    `Phone:\n${phone}\n\n` +
                    `LID:\n${lid}`
                );

            } catch (err) {
                console.error('[getlid]', err);
                return ctx.reply(`Failed to get LID: ${err.message}`);
            }
        }
    },
    {
        commands: ['blockmention'],
        description: 'Block a WhatsApp phone number from being mentioned',
        permission: 'owner',
        group: false,
        private: true,

        run: async (sock, message, args, ctx) => {
            try {
                if (isDuplicateCommand(message, 'blockmention')) return;

                const phone = args.join('').replace(/\D/g, '');

                if (!phone) {
                    return ctx.reply('Usage:\n.blockmention +972 50-911-1012');
                }

                if (phone.length < 7 || phone.length > 15) {
                    return ctx.reply('Please provide a valid phone number, including its country code.');
                }

                const jid = `${phone}@s.whatsapp.net`;
                const [result] = await sock.onWhatsApp(jid);

                if (!result?.exists) {
                    return ctx.reply(`This number is not registered on WhatsApp:\n+${phone}`);
                }

                const lid = await sock.signalRepository.lidMapping.getLIDForPN(jid);
                if (!lid) {
                    return ctx.reply(`Could not find a LID for this WhatsApp number:\n+${phone}`);
                }

                const blocked = await blockLid(lid);
                if (!blocked) {
                    return ctx.reply('Could not block this number: FIREBASE_URL is not configured.');
                }

                console.log('[blockmention]', {
                    phone,
                    jid,
                    lid
                });

                return ctx.reply(
                    `Successfully blocked mentions for:\n+${phone}`
                );

            } catch (err) {
                console.error('[blockmention]', err);
                return ctx.reply(`Failed to block mentions: ${err.message}`);
            }
        }
    },
    {
        commands: ['groupjid', 'getgroupjid', 'findgroup'],
        description: 'Find a participating group JID by its name',
        permission: 'owner',
        group: false,
        private: true,

        run: async (sock, message, args, ctx) => {
            try {
                if (isDuplicateCommand(message, 'groupjid')) return;

                const query = cleanText(args.join(' '));
                if (!query) {
                    return ctx.reply('Usage:\n.groupjid group name');
                }

                const groups = await getAllGroups(sock);
                const normalizedQuery = normalize(query);
                const exactMatches = groups.filter(g => normalize(g.subject) === normalizedQuery);
                const matches = exactMatches.length
                    ? exactMatches
                    : groups.filter(g => normalize(g.subject).includes(normalizedQuery));

                if (matches.length === 1) {
                    return ctx.reply(`${matches[0].subject || 'No name'}\n${matches[0].id}`);
                }

                if (matches.length > 1) {
                    return ctx.reply(
                        'More than one group matched. Use a more specific name:\n\n' +
                        matches.slice(0, 20).map(g => `${g.subject || 'No name'}\n${g.id}`).join('\n\n')
                    );
                }

                return ctx.reply(
                    `No group matching "${query}" was found among the groups available to this bot.\n` +
                    'The bot can only look up groups it is currently a member of.'
                );
            } catch (err) {
                console.error('[groupjid]', err);
                return ctx.reply(`Failed to search groups: ${err.message}`);
            }
        }
    },
    {
        commands: ['mygroups', 'groupslist'],
        description: 'List groups available for private hidden tag sending',
        permission: 'owner',
        group: false,
        private: true,

        run: async (sock, message, args, ctx) => {
            try {
                if (isDuplicateCommand(message, 'mygroups')) return;

                const groups = await getAllGroups(sock);

                if (!groups.length) {
                    return ctx.reply('No groups found for this bot account.');
                }

                const text = groups
                    .map((g, i) => `${i + 1}. ${g.subject || 'No name'}\n${g.id}`)
                    .join('\n\n');

                return ctx.reply(`*Groups list:*\n\n${text}`);
            } catch (err) {
                console.error('[mygroups]', err);
                return ctx.reply(`Failed to load groups: ${err.message}`);
            }
        }
    },
    {
        commands: ['hidetogroup', 'htaggroup', 'silentgroup'],
        description: 'Send hidden mention message to a selected group from private chat',
        permission: 'owner',
        group: false,
        private: true,

        run: async (sock, message, args, ctx) => {
            try {
                if (isDuplicateCommand(message, 'hidetogroup')) return;

                console.log('[hidetogroup] running:', {
                    pid: process.pid,
                    commandId: getCommandId(message),
                    from: message?.key?.remoteJid
                });

                const input = args.join(' ').trim();

                if (!input || !input.includes('|')) {
                    return ctx.reply(
                        'Usage:\n\n' +
                        '.hidetogroup group name | your message\n\n' +
                        'Or:\n\n' +
                        '.hidetogroup 120363xxxx@g.us | your message\n\n' +
                        'Use .mygroups to see group names and IDs.'
                    );
                }

                const [targetRaw, ...messageParts] = input.split('|');
                const target = cleanText(targetRaw);
                const text = cleanText(messageParts.join('|'));

                if (!target) {
                    return ctx.reply('Please provide a group name or group JID.');
                }

                if (!text) {
                    return ctx.reply('Please provide the message text.');
                }

                const groups = await getAllGroups(sock);
                let targetGroup = null;

                if (target.endsWith('@g.us')) {
                    targetGroup = groups.find(g => g.id === target) || null;
                } else {
                    const q = normalize(target);

                    const exactMatches = groups.filter(g => normalize(g.subject) === q);

                    if (exactMatches.length === 1) {
                        targetGroup = exactMatches[0];
                    } else if (exactMatches.length > 1) {
                        return ctx.reply(
                            'More than one group has this exact name. Use group JID instead:\n\n' +
                            exactMatches.map(g => `${g.subject}\n${g.id}`).join('\n\n')
                        );
                    } else {
                        const partialMatches = groups.filter(g => normalize(g.subject).includes(q));

                        if (partialMatches.length === 1) {
                            targetGroup = partialMatches[0];
                        } else if (partialMatches.length > 1) {
                            return ctx.reply(
                                'I found multiple matching groups. Be more specific or use the group JID:\n\n' +
                                partialMatches.slice(0, 10).map(g => `${g.subject}\n${g.id}`).join('\n\n')
                            );
                        }
                    }
                }

                if (!targetGroup?.id) {
                    return ctx.reply(
                        `Group not found: ${target}\n\n` +
                        'Use .mygroups to get the exact group name or JID.'
                    );
                }

                const metadata = await sock.groupMetadata(targetGroup.id);

                if (!metadata?.participants?.length) {
                    return ctx.reply('Could not load group participants.');
                }

                const admins = metadata.participants.filter(p => !!p.admin);

                const targetParticipants = metadata.participants
                    .filter(p => !p.admin)
                    .map(p => p.id)
                    .filter(Boolean);

                const totalNonAdmins = targetParticipants.length;
                const COOLDOW_DAYS = 14;
                const MENTIONS_LIMIT = 400;
                const mentions = (await filterAndRecordMentions(targetParticipants, COOLDOW_DAYS)).slice(0, MENTIONS_LIMIT);

                console.log('[hidetogroup] admins excluded:', admins.length);

                const skipped = totalNonAdmins - mentions.length;

                if (!mentions.length) {
                    return ctx.reply(`No non-admin participants found to mention (All ${totalNonAdmins} were skipped due to ${COOLDOW_DAYS}-day cooldown).`);
                }

                // Important: block duplicate send before calling sock.sendMessage
                if (isDuplicateSend(targetGroup.id, text, 'hidetogroup')) {
                    return ctx.reply('Duplicate blocked. The same message was already sent recently.');
                }

                // This is the ONLY sendMessage to the target group in this file
                const sent = await sock.sendMessage(targetGroup.id, {
                    text,
                    mentions
                });

                console.log('[hidetogroup] sent message:', {
                    pid: process.pid,
                    to: targetGroup.id,
                    sentId: sent?.key?.id,
                    mentions: mentions.length
                });

                return ctx.reply(
                    `Sent hidden tag message to:\n\n` +
                    `*${metadata.subject || targetGroup.subject || targetGroup.id}*\n\n` +
                    `Mentioned: ${mentions.length} members\n` +
                    `Admins excluded: ${admins.length}\n` +
                    `Skipped (Cooldown): ${skipped} members`
                );

            } catch (err) {
                console.error('[hidetogroup]', err);
                return ctx.reply(`Failed to send hidden tag: ${err.message}`);
            }
        }
    }
];