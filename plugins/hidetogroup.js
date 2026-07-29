'use strict';

/**
 * Silva MD plugin
 *
 * Private commands:
 * .mygroups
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
        commands: ['blocklid'],
        description: 'Block a WhatsApp LID from being mentioned',
        permission: 'owner',
        group: false,
        private: true,

        run: async (sock, message, args, ctx) => {
            try {
                if (isDuplicateCommand(message, 'blocklid')) return;

                const lidInput = (args[0] || '').trim();

                if (!lidInput) {
                    return ctx.reply('Usage:\n.blocklid 1234567890@lid');
                }

                let lid = lidInput;
                if (/^\d+$/.test(lid)) {
                    lid = `${lid}@lid`;
                }

                if (!lid.endsWith('@lid')) {
                    return ctx.reply('Please provide a valid LID (e.g., 1234567890@lid).');
                }

                await blockLid(lid);

                console.log('[blocklid]', {
                    lid
                });

                return ctx.reply(
                    `Successfully blocked LID:\n${lid}\n\n` +
                    `Cooldown set to 9999999999999.`
                );

            } catch (err) {
                console.error('[blocklid]', err);
                return ctx.reply(`Failed to block LID: ${err.message}`);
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