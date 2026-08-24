/*
 * Where the multiplayer server lives.
 *
 * SERVER_URL is used when the page is on the internet. If Render gives your
 * service a different name, paste the wss:// address here.
 *
 * Opening the page from localhost or a home network address instead talks to
 * a server on that same machine at LOCAL_PORT, so testing at home needs no
 * configuration. Either way, ?server=ws://host:port overrides everything.
 */

const NET_CONFIG = {
  SERVER_URL: 'wss://neon-slither-server.onrender.com',
  LOCAL_PORT: 8787,
  DEFAULT_ROOM: 'us',
};
