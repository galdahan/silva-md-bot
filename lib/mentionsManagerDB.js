'use strict';

const axios = require('axios');
const config = require('../config');

function sanitizeKey(key) {
    return key.replace(/[.$#[\]/]/g, '_');
}
const path = 'whatsapp_groups_manager/global_users_mentions'

/**
 * Filters out members that have been tagged within the cooldown period and saves newly tagged members.
 * @param {string[]} participantJids Array of participant JIDs
 * @param {number} cooldownDays Cooldown period in days (default: 14)
 * @returns {Promise<string[]>} List of participant JIDs that should be tagged
 */
async function filterAndRecordMentions(participantJids, cooldownDays = 14) {
    const firebaseDbUrl = config.FIREBASE_URL;
    if (!firebaseDbUrl) {
        console.warn('[FirebaseTagManager] FIREBASE_URL is not configured. Tagging all participants.');
        return participantJids;
    }

    const baseUrl = firebaseDbUrl.endsWith('/') ? firebaseDbUrl : `${firebaseDbUrl}/`;
    const dbPath = `${baseUrl}${path}.json`; // .json is part of fetching syntax and not saved to db

    const cooldownMs = cooldownDays * 24 * 60 * 60 * 1000;
    const now = Date.now();

    let tagHistory = {};
    try {
        const response = await axios.get(dbPath, { timeout: 5000 });
        if (response.data) {
            tagHistory = response.data;
        }
    } catch (err) {
        console.error(`[FirebaseTagManager] Error fetching tag history from Firebase: ${err.message}. Tagging everyone.`);
        return participantJids;
    }

    const toTag = [];
    const newUpdates = {};

    for (const participant of participantJids) {
        const sanitizedUser = sanitizeKey(participant);
        const lastTagged = tagHistory[sanitizedUser] || 0;

        if (now - lastTagged >= cooldownMs) {
            toTag.push(participant);
            newUpdates[sanitizedUser] = now;
        }
    }

    // Clean up expired entries (older than cooldown period) to keep database size tiny
    for (const [user, timestamp] of Object.entries(tagHistory)) {
        if (now - timestamp >= cooldownMs) {
            // Setting a key to null in a Firebase PATCH request deletes it from the database
            if (newUpdates[user] === undefined) {
                newUpdates[user] = null;
            }
        }
    }

    if (Object.keys(newUpdates).length > 0) {
        try {
            await axios.patch(dbPath, newUpdates, { timeout: 5000 });
        } catch (err) {
            console.error(`[FirebaseTagManager] Error updating tag history in Firebase: ${err.message}`);
        }
    }

    return toTag;
}

/**
 * Blocks a specific LID (or JID) by setting its cooldown timestamp to year 2100.
 * @param {string} lid The LID/JID to block
 * @returns {Promise<boolean>} True if successful, false otherwise
 */
async function blockLid(lid) {
    const firebaseDbUrl = config.FIREBASE_URL;
    if (!firebaseDbUrl) {
        console.warn('[FirebaseTagManager] FIREBASE_URL is not configured. Cannot block LID.');
        return false;
    }

    const baseUrl = firebaseDbUrl.endsWith('/') ? firebaseDbUrl : `${firebaseDbUrl}/`;
    const dbPath = `${baseUrl}${path}.json`;

    const blockTimestamp = 9999999999999;
    const sanitizedUser = sanitizeKey(lid);

    const update = {
        [sanitizedUser]: blockTimestamp
    };

    try {
        await axios.patch(dbPath, update, { timeout: 5000 });
        return true;
    } catch (err) {
        console.error(`[FirebaseTagManager] Error blocking LID in Firebase: ${err.message}`);
        throw err;
    }
}

module.exports = {
    filterAndRecordTags: filterAndRecordMentions,
    blockLid
};
