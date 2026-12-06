const {
  default: makeWASocket,
  useMultiFileAuthState,
  fetchLatestWaWebVersion,
  Browsers,
  DisconnectReason
} = require('@whiskeysockets/baileys');

const P = require('pino');
require('dotenv').config({ path: './config.env' });

const phoneNumber = process.env.OWNER_NUMBER;

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('./session');
  const { version, isLatest } = await fetchLatestWaWebVersion();
  console.log('WhatsApp Web version:', version.join('.'), '| isLatest:', isLatest);

  const sock = makeWASocket({
    version,
    auth: state,
    logger: P({ level: 'silent' }),
    browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false,
    markOnlineOnConnect: false
  });

  sock.ev.on('creds.update', saveCreds);

  let requested = false;

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect } = update;

    if (connection === 'connecting') {
      console.log('Connecting...');
    }

    if (!sock.authState.creds.registered && !requested) {
      requested = true;

      setTimeout(async () => {
        try {
          const code = await sock.requestPairingCode(phoneNumber);
          console.log('PAIRING CODE:', code);
        } catch (e) {
          console.log('Pairing error:', e.message);
        }
      }, 5000);
    }

    if (connection === 'open') {
      console.log('✅ Connected successfully');
      console.log('✅ Session saved in ./session');
      process.exit(0);
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('Connection closed:', code);

      if (code === 515) {
        console.log('Restart required. Reconnecting...');
        setTimeout(start, 3000);
        return;
      }

      if (code === 405 || code === 428) {
        console.log('Pairing failed/expired. Delete session and try again.');
        return;
      }

      if (code !== DisconnectReason.loggedOut) {
        setTimeout(start, 3000);
      }
    }
  });
}

start();


// rm -rf session
// rm -rf sessions
// rm -rf auth_info_baileys
// rm -rf creds.json
// rm -rf auth

// node -e "const fs=require('fs'); const creds=JSON.parse(fs.readFileSync('./session/creds.json','utf8')); console.log('SESSION_ID=' + Buffer.from(JSON.stringify(creds)).toString('base64'))"
